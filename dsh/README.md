# DSH 本地原生部署操作手册

本文档记录如何以普通用户在本机部署原生 DeepSeek Harness（DSH），不依赖 Docker，并通过 Caddy 提供 HTTPS 与 Basic Auth 保护。

> **脱敏说明**：以下域名、IP、用户名、密码哈希、API Key、Bot/账号 ID 等均为示例或占位符（如 `dsh.example.com`、`203.0.113.10`、`<provider-api-key>`）。请按实际环境替换；**不要把真实凭据、token、密码哈希或账号标识提交到 Git 仓库或聊天工具中**。本文示例中的 `dshuser` 为占位用户名。

## 1. 部署架构

```text
浏览器
  │ HTTPS + Basic Auth
  ▼
Caddy（公网 443，自动 TLS）
  │ 反代到本机回环地址
  ▼
127.0.0.1:3180  native helper
  │ 自动读取 launch token、交换会话 Cookie、剥离 Authorization、转发 HTTP/WebSocket
  ▼
127.0.0.1:3179  原生 DSH（仅监听回环地址）
```

关键设计：

- **原生 DSH 与 helper 都只监听 `127.0.0.1`**，公网只能经 Caddy 访问。
- Caddy 负责 TLS 与 Basic Auth；helper 负责自动完成 DSH launch token → 会话 Cookie 的交换，避免用户手动复制带 token 的 URL。
- 旧 Docker 部署可保留在独立域名和独立端口（例如 `0.0.0.0:3080`），通过另一个域名反代；不迁移、不停止、不修改旧容器和旧数据。
- 临时 sudo 授权只用于安装与 systemd 配置，完成后应按主机安全策略回收。

## 2. 目录、端口与变量

| 项目 | 示例值 | 说明 |
|---|---|---|
| 部署用户 | `dshuser` | 运行 DSH 与 helper 的普通用户 |
| 原生数据目录 | `/home/dshuser/.dsh-native` | `DSH_HOME`，保存 profile、插件、凭据引用、插件状态 |
| 原生工作目录 | `/home/dshuser/dsh-native-workspace` | systemd `WorkingDirectory` |
| helper 目录 | `/home/dshuser/dsh-native-helper` | 代理与自动授权脚本 |
| 状态目录 | `/home/dshuser/.local/state/dsh-native` | 日志与 launch token 临时文件（权限应为 `600`/`700`） |
| DSH 监听 | `127.0.0.1:3179` | 仅本机回环 |
| helper 监听 | `127.0.0.1:3180` | 仅本机回环，Caddy 上游 |
| 原生域名 | `dsh.example.com` | 指向服务器 IP 的 DNS 记录 |
| 旧 Docker 域名（可选） | `dsh-docker.example.com` | 指向旧代理端口 `127.0.0.1:3080` |
| 服务器 IP（示例） | `203.0.113.10` | 文档保留地址，实际替换为真实公网 IP |

## 3. 前置条件

- Linux 主机，已安装并运行 Caddy；DDNS/DNS 可管理。
- 已创建普通用户 `dshuser`，并准备好临时的 sudo/root 管理权限。
- Node.js 版本满足目标 DSH 的要求；已验证组合：`@deepseek-ai/dsh@0.3.0-rc.4`、Node `v26.15.1`、pnpm `12.30.1`。
- 本机 `3179`、`3180` 未被其他进程占用；如需保留旧 Docker，确认旧端口（如 `3080`）照常工作。
- 防火墙/安全组只开放 Caddy 的 `80/443`，**不要开放 `3179`、`3180`、`3080` 到公网**。
- 确认 `dsh.example.com`（以及可选的 `dsh-docker.example.com`）的 DNS A 记录指向服务器 IP；是否开启 CDN 代理按现有站点策略决定。

## 4. 安装 DSH

以 `dshuser` 身份安装到用户级 Node 环境（推荐 nvm 或独立 Node 目录）：

```bash
sudo -u dshuser -H bash -lc '
  set -e
  node -v
  npm -v
  npm install -g pnpm@12.30.1
  npm install -g @deepseek-ai/dsh@0.3.0-rc.4
  command -v dsh
  dsh --version
'
```

记下 `node` 和 `dsh` 的绝对路径，后面写入 systemd 环境变量：

```bash
sudo -u dshuser -H bash -lc 'command -v node; command -v dsh'
```

> 若 DSH 版本升级，请同时核对 Node 版本要求与插件兼容性；生产环境建议固定版本，不要直接使用浮动 `latest`。

## 5. 创建目录并部署 helper

将本仓库的 `dsh/native-helper/` 复制到服务器并安装依赖：

```bash
sudo install -d -m 700 -o dshuser -g dshuser \
  /home/dshuser/.dsh-native \
  /home/dshuser/.dsh-native/im \
  /home/dshuser/dsh-native-workspace \
  /home/dshuser/.local/state/dsh-native

sudo -u dshuser -H bash -lc '
  set -e
  cp -a /path/to/useful-tools/dsh/native-helper /home/dshuser/dsh-native-helper
  cd /home/dshuser/dsh-native-helper
  npm ci --omit=dev
  chmod 700 run.sh
  ls -la
'
```

helper 各文件职责：

| 文件 | 作用 |
|---|---|
| `run.sh` | 启动 DSH 与 helper，截断旧日志、清理旧 token 文件并负责子进程清理 |
| `index.js` | HTTP/WebSocket 反向代理；校验 Basic Auth（可选）；剥离 `Authorization`；对齐 `Origin`；注入前端兼容补丁 |
| `upstream-token.js` | 从启动日志捕获 launch token；根路径 401 时带 token 重试以换取会话 Cookie；HTTPS 下补充 `Secure` Cookie |
| `compression.js` | 解压/重压响应体，确保 HTML/JS 改写兼容 gzip、deflate、br |
| `package.json`、`package-lock.json` | 固定 `http-proxy` 依赖 |

`run.sh` 支持的环境变量（通常只需在 systemd unit 中设置域名和 Node/DSH 路径）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `HOME` | 当前用户家目录 | 由 systemd 设置 |
| `DSH_HOME` | `$HOME/.dsh-native` | DSH 数据目录 |
| `DSH_STATE_DIR` | `$HOME/.local/state/dsh-native` | 日志/token 文件目录 |
| `DSH_WORK_DIR` | `$HOME/dsh-native-workspace` | DSH 工作目录 |
| `DSH_HELPER_DIR` | `$HOME/dsh-native-helper` | helper 目录 |
| `DSH_PROFILE` | `web` | DSH profile 名称 |
| `DSH_HOST` / `DSH_PORT` | `127.0.0.1` / `3179` | DSH 内部监听地址 |
| `PROXY_HOST` / `PROXY_PORT` | `127.0.0.1` / `3180` | helper 监听地址 |
| `DSH_PUBLIC_URL` | `https://dsh.example.com` | 公网访问 URL，必须与真实域名一致 |
| `DSH_TRUSTED_HOST` | `dsh.example.com` | DSH 受信 Host，必须与公网域名一致 |
| `NODE_BIN` | `command -v node` | **systemd 下建议显式指定绝对路径** |
| `DSH_BIN` | `command -v dsh` | **systemd 下建议显式指定绝对路径** |
| `DSH_VERSION` | `0.3.0-rc.4` | 版本诊断信息 |
| `PROXY_USERNAME` / `PROXY_PASSWORD` | 空 | helper 自带 Basic Auth；默认关闭，由 Caddy 统一认证。若启用，必须同时设置 |

`run.sh` 首次启动时会清空 `$DSH_STATE_DIR/dsh-web.log` 并删除旧 `launch-token`。日志文件会保存 DSH 启动输出（可能包含 launch token），权限为 `600`，**不要公开或提交原始日志**。

## 6. 配置 systemd 服务

复制模板并按实际环境修改用户名、路径、域名和 Node 版本：

```bash
sudo cp /path/to/useful-tools/dsh/systemd/dsh-native.service.example \
  /etc/systemd/system/dsh-native.service
sudo editor /etc/systemd/system/dsh-native.service
```

关键字段检查：

- `User` / `Group`：`dshuser`
- `WorkingDirectory`：`/home/dshuser/dsh-native-workspace`
- `Environment=HOME=...`、`Environment=DSH_HOME=...`
- `Environment=DSH_PUBLIC_URL=https://dsh.example.com`
- `Environment=DSH_TRUSTED_HOST=dsh.example.com`
- `Environment=NODE_BIN=...`、`Environment=DSH_BIN=...` 必须为实际绝对路径
- `ExecStart=/home/dshuser/dsh-native-helper/run.sh`

启动并设为开机自启：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now dsh-native.service
systemctl status dsh-native.service --no-pager
journalctl -u dsh-native.service -n 100 --no-pager
```

## 7. 配置 Caddy、DNS 与 HTTPS

### 7.1 DNS

在 DNS/Cloudflare 控制台添加记录（示例）：

| 类型 | 名称 | 内容 | 说明 |
|---|---|---|---|
| A | `dsh` | `203.0.113.10` | 原生实例；按需开启代理 |
| A | `dsh-docker` | `203.0.113.10` | 可选，旧 Docker 独立入口 |

等待解析生效后确认：

```bash
dig +short dsh.example.com
```

### 7.2 Caddyfile

参考 `caddy/Caddyfile.example`，将占位符替换为真实域名、Basic Auth 用户名与 bcrypt 哈希：

```bash
caddy hash-password
```

将配置合并到本机 Caddyfile（不要覆盖站点已有的公共 snippet、认证或路由配置）：

```caddyfile
dsh.example.com {
	basic_auth {
		<basic-auth-user> <bcrypt-hash>
	}
	reverse_proxy 127.0.0.1:3180
	import common
}
```

- `<basic-auth-user>` 与 `<bcrypt-hash>` 必须替换成真实值；不要把明文密码写进配置文件。
- `import common` 是示例站点公共片段；如果本机 Caddy 没有该 snippet，删除该行或替换为实际安全头/日志指令。
- 某些旧版 Caddy 指令名为 `basicauth` 而非 `basic_auth`；按本机版本调整。
- 旧 Docker 入口（可选）反代到 `127.0.0.1:3080`，其认证沿用旧部署自身配置，不要把新旧域名混在同一个认证块中。

校验并重载 Caddy：

```bash
caddy validate --config /path/to/Caddyfile
sudo systemctl reload caddy
# 或按本机实际部署方式重启 Caddy
```

验证未认证访问返回 `401`：

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://dsh.example.com/
```

## 8. 启动验证清单

1. **服务与端口**

   ```bash
   systemctl is-active dsh-native.service
   ss -ltnp | grep -E '3179|3180'
   ```

   确认两个端口只绑定在 `127.0.0.1`。

2. **helper 自动登录**

   ```bash
   curl -sS -D - -o /dev/null http://127.0.0.1:3180/
   ```

   预期返回 `303` 并在响应头中下发会话 Cookie（已存在有效 Cookie 时可能返回 `200`）。如果返回 `502`，通常是 DSH 尚未启动或启动失败。

3. **公网入口与认证**

   - 浏览器访问 `https://dsh.example.com/`，未输入 Basic Auth 时应返回 `401`；
   - 输入 Basic Auth 后应自动进入 DSH，无需手动粘贴带 launch token 的 URL；
   - 打开浏览器开发者工具 Network 面板，确认 WebSocket `/api/remote.mux` 已建立（状态 `101 Switching Protocols`）。

4. **服务重启**

   ```bash
   sudo systemctl restart dsh-native.service
   systemctl is-active dsh-native.service
   curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3180/
   ```

   重启后应重新自动交换 token，页面可正常打开。

5. **日志与权限**

   ```bash
   ls -la /home/dshuser/.local/state/dsh-native
   stat -c '%a %U:%G %n' /home/dshuser/.dsh-native /home/dshuser/.dsh-native/.credentials.yaml 2>/dev/null || true
   ```

   凭据文件应为 `600`，数据/状态目录应为 `700`；日志中如出现 `token=...`，不要复制到公开位置。

6. **Caddy 与证书**

   ```bash
   journalctl -u caddy -n 100 --no-pager
   ```

   确认没有 ACME 证书错误、反代错误或上游连接失败。

## 9. 可选：模型与凭据配置

模型配置保存在 `DSH_HOME/profiles/web/cordis.patch.yml`（profile 名称可能不同），凭据引用保存在 `DSH_HOME/.credentials.yaml`。建议：

1. 先备份 `DSH_HOME` 中的配置；
2. 通过 DSH Web UI 或编辑 profile 配置设置模型 provider、默认模型、reasoning effort 等，不要凭猜测填写 provider 字段；
3. 在 `.credentials.yaml` 中只保留所需的凭据引用，并限制权限：

   ```bash
   chmod 600 /home/dshuser/.dsh-native/.credentials.yaml
   ```

4. 只在受控环境中保存真实 API Key；不要将 `.credentials.yaml`、模型密钥、浏览器会话 Cookie 或登录态文件提交到 Git；
5. 若从旧环境同步配置，只迁移明确需要的模型/凭据引用，不复制旧会话、旧工作区或无关插件数据。

参考结构（**仅示意，字段按实际插件 schema 填写**）：

```yaml
# 具体键名以目标 DSH 版本与插件文档为准
# OPENCODE_GO_API_KEY: "<provider-api-key>"
# DEEPSEEK_API_KEY: "<provider-api-key>"
```

## 10. 可选：IM / 微信连接迁移流程

若需要把某个 IM/微信 Bot 连接从旧 Docker 部署迁移到原生 DSH，建议遵循以下边界，避免两个实例同时连接同一 Bot 造成消息重复或争抢：

1. **先备份**旧实例与原生实例的插件配置、凭据引用和状态文件；备份目录权限设为 `700`，文件设为 `600`，且仅 root 可读。
2. **安装目标插件**（示例：`@xmanrui/dsh-im`）并确认 profile 已加载对应 bundle；不要在旧容器中卸载插件或停止旧实例。
3. **只迁移指定连接**：
   - 账号配置（如 `integrations/dsh-weixin/config.json`）只保留指定 Bot 的条目；
   - 工作区/投递目标/访问策略（如 `workspaces.json`）适配容器内路径到原生目录（例如 `/root/.dsh/im` → `$DSH_HOME/im`）；
   - 原生 `.credentials.yaml` 只添加该 Bot 的 token 引用（如 `DSH_WEIXIN_BOT_TOKEN_<BOT_ID_UPPER>`），不复制其他 Bot 的 token；
   - 创建 `$DSH_HOME/im` 目录为部署用户所有，权限 `700`。
4. **清理状态绑定**：
   - `state.json` 中保留长轮询游标、已见消息 ID 与上下文投递能力；
   - 清空旧 session/ring 绑定，不复制旧会话内容或旧的出站消息文本。
5. **移除旧实例中的同名连接**：通过旧实例的插件管理 RPC（如 `bot.delete`）或管理页面删除旧 Bot 配置，确认旧实例只剩预期连接；不要在旧实例仍连接同一 Bot 时启动原生连接。
6. **重启并验证**：
   - 原生服务重启后检查插件状态为 `connected`，配置数与连接数符合预期；
   - 旧实例检查仍只保留其应负责的连接；
   - 两个域名未认证访问均返回 `401`，Caddy 上游端口正确。
7. **回滚注意**：如需回滚，必须先停止原生端连接并移除原生 Bot 配置或 token 引用，再恢复旧实例配置，避免双活抢消息。

## 11. 备份、升级与回滚

### 备份

升级或改配置前备份：

```bash
BACKUP_DIR="/var/backups/dsh-native/$(date +%Y%m%d-%H%M%S)"
sudo install -d -m 700 "$BACKUP_DIR"
sudo tar -C /home/dshuser -czf "$BACKUP_DIR/dsh-native.tar.gz" \
  .dsh-native dsh-native-helper dsh-native-workspace
sudo cp /etc/systemd/system/dsh-native.service "$BACKUP_DIR/"
sudo cp /path/to/Caddyfile "$BACKUP_DIR/Caddyfile.bak"
sudo chmod 600 "$BACKUP_DIR"/*
```

备份中可能包含凭据与 token，务必保持仅管理员可读，禁止上传到公开仓库。

### 升级

1. 先备份；
2. 固定安装新版本 `npm install -g @deepseek-ai/dsh@<version>`；
3. 核对 `run.sh` 中 `DSH_VERSION` 及 Node 版本要求；
4. 重启 `dsh-native.service`，按第 8 节验证；
5. 若新版本异常，回退全局包版本并恢复备份后重启。

### 回滚 / 下线原生部署

```bash
sudo systemctl disable --now dsh-native.service
# 确认停掉后，再按需恢复 Caddy 配置并 reload
# 如需彻底清理，先备份，再删除 /etc/systemd/system/dsh-native.service、
# /home/dshuser/dsh-native-helper 与 /home/dshuser/.dsh-native
```

**旧 Docker 部署保持原样**：回滚不应删除旧容器、旧 compose、旧数据或修改旧端口。

## 12. 常见问题排查

| 现象 | 排查方向 |
|---|---|
| 公网访问始终 `401` | 检查 Caddy `basic_auth` 用户名/哈希是否正确、是否 reload；确认请求命中正确域名。 |
| 浏览器 `502 Bad Gateway` | `dsh-native.service` 未启动或 DSH 启动失败；查看 `journalctl -u dsh-native.service` 与 `$DSH_STATE_DIR/dsh-web.log`。 |
| 页面能打开但设置/插件卡片缺失 | helper 的 HTML/JS 补丁未生效；确认访问入口经过 helper，并检查 `compression.js` 对压缩响应的处理与日志报错。 |
| WebSocket 握手失败或 `403` | `DSH_PUBLIC_URL`/`DSH_TRUSTED_HOST` 与实际域名不一致；检查 helper 是否正确对齐 `Host`/`Origin`；确认浏览器使用 `https://dsh.example.com` 访问。 |
| 无法自动登录/反复跳转 | DSH 启动日志中没有可识别的 launch token；确认日志权限可读、`run.sh` 指向正确日志文件，并重启服务重新生成。 |
| 页面脚本报错/空白 | 检查响应是否被压缩后未正确解压改写；确认 helper 依赖安装完整（`npm ci --omit=dev`）且 `compression.js` 存在。 |
| 端口占用 | `ss -ltnp` 检查 `3179/3180`；关闭冲突进程，必要时通过环境变量调整端口并同步修改 Caddy 上游与 helper 配置。 |
| 权限拒绝 | 确认 `DSH_HOME`、`DSH_STATE_DIR`、工作目录归属 `dshuser`，目录 `700`、凭据/日志 `600`；不要用 root 启动 DSH 产生 root 属主文件。 |
| 原生与旧实例消息重复 | 同一 Bot 不能同时被两个实例长轮询；检查是否已从旧实例删除同名连接，停掉其中一端后再观察。 |

## 13. 安全注意事项

- 不要修改或泄露 Caddy 中已有的 Basic Auth 配置；新增域名路由时只追加独立站点块。
- 不要把 `DSH_HOME/.credentials.yaml`、`state.json`、日志、备份目录、Bot token、API Key、Basic Auth 哈希或真实域名/IP/账号标识提交到仓库。
- 保持 `3179/3180` 仅监听 `127.0.0.1`；不要在防火墙或公网反代中直接暴露它们。
- systemd unit 不存放 API Key 等敏感值；敏感配置通过受限权限的文件或环境注入。
- 安装完成后回收临时 sudo 授权，遵循最小权限原则。
