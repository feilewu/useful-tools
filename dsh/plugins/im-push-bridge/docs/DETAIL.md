# IM 推送桥（IM push bridge）

在 DSH 现有的 WebServer 上注册两个本地 HTTP 路由，让其他进程把文本推到已接入 DSH-IM 的聊天（例如微信机器人 wechat-pf）。

## 依赖

- **强依赖 DSH IM 插件**（`@xmanrui/dsh-im`）：本插件声明 `inject: ['webServer', 'dshIm']`，由 IM 插件提供 Host 的 `dshIm` 投递服务（`listBots` / `listTargets` / `send`）。
- 本插件不负责连接 IM 平台，也不管理机器人凭据；这些由 IM 插件完成。
- IM 插件缺失或未启用时，本插件会等待 `dshIm` 服务而不会激活；若服务在运行中消失，两个接口返回 `503 im-unavailable`。

## 配置

在 Plugins 页（IM 推送桥 → `im-push-bridge` 行 → 配置）里配置 `secret` 和 `aliases`；表单由本包的客户端半侧提供。**发送时优先用 `alias` 指定目标**（不需要记 botId/targetId）。

| 配置项 | 位置 | 说明 |
|---|---|---|
| `secret` | Plugins 页表单 | 调用密钥，至少 16 个字符；为空时接口返回 `503 not-configured` |
| `aliases` | Plugins 页表单 | 别名列表（name/bot/target），自动从可用 target 生成行，别名可编辑；**发送时推荐用 `alias`** |
| `path` | 配置文件 | 路由前缀，默认 `/api/dsh-im-push` |
| `allowRemote` | 配置文件 | 是否允许非回环来源，默认 `false` |
| `maxBodyBytes` | 配置文件 | 请求体上限，默认 64 KiB |

## 接口

鉴权：`x-push-secret: <secret>` 或 `Authorization: Bearer <secret>`。

`secret`、`aliases` 是 `.volatile()` 字段：保存后立即生效，无需重启插件。`secret` 是只写字段，页面永远不会回显已保存的值；留空保存表示保留原值，点“清除密钥”才会删除。未配置（或不足 16 字符）时两个接口都返回 `503 not-configured`。`path`、`allowRemote`、`maxBodyBytes` 是普通字段，修改后需要重启插件。

### `POST /api/dsh-im-push/send`

**推荐：按别名发送**（别名在 Plugins 页配置，可读、稳定，不用记 id）：

```bash
curl -X POST http://127.0.0.1:3179/api/dsh-im-push/send \
  -H 'x-push-secret: <secret>' \
  -H 'Content-Type: application/json' \
  -d '{"text":"构建完成","alias":"wechat-pf"}'
```

请求体：

| 字段 | 必填 | 说明 |
|---|---|---|
| `text` | 是 | 纯文本，最长 4000 字符 |
| `alias` | 推荐 | Plugins 页配置的别名；不存在返回 `404 alias-not-found` |
| `target` | 否 | `targetId`，也可写成 `botId/targetId`；可覆盖别名里的 target |
| `bot` | 否 | botId，用于去歧义；可覆盖别名里的 bot |

解析规则：优先使用请求里的 `bot/target`，缺失部分从 `alias` 补齐；都不填时，只有恰好一个 target 才会自动使用，否则返回 `409 chat-ambiguous` 并在 `candidates` 里列出全部 `botId/targetId`。

返回 `{ "status": "confirmed", "sent": true, "botId": "...", "targetId": "..." }` 表示平台已接受。投递错误码会映射为 HTTP 状态：`bad-request` 400、`unknown-bot` / `unknown-target` 404、`target-conflict` 409、`invalid-target` / `target-rejected` 422、`bot-not-connected` 503、`delivery-failed` 502、`cancelled` 408。成功只代表发送接口接受请求，不代表对方已读。

### `GET /api/dsh-im-push/chats`

列出当前的 target 候选、机器人和已配置别名，用于确定 `alias` / `target` / `bot` 的值。返回 `bots`、`aliases`、`targets`（含 `botId`、`targetId`、`kind`、`route`）和每个 bot 的读取失败信息 `failures`。

## Docker 容器访问

`allowRemote=false` 时，接口只接受回环来源（`127.0.0.1`、`::1`、`::ffff:127.0.0.1`）。Docker 容器内的 `127.0.0.1` 是容器自己的 loopback，不是宿主机；直接使用 `127.0.0.1`、Docker 网桥网关或 `host.docker.internal` 访问宿主机上的 `127.0.0.1:3179` 都会失败。不要把 DSH 改为监听 `0.0.0.0` 或打开 `allowRemote` 作为默认方案，这会扩大整个 DSH Web 服务的暴露面。

推荐让 DSH 继续只监听 `127.0.0.1:3179` 并保持 `allowRemote=false`，在宿主机上增加一个仅监听指定 Docker 网桥网关的内部转发入口，由它回环转发到 DSH：

```text
调用方容器
  → <docker-gateway>:<proxy-port>（宿主机上的内部反向代理，仅监听网桥网关）
  → 127.0.0.1:3179（DSH im-push-bridge）
```

代理必须运行在能访问宿主机回环地址的网络命名空间中（例如 Docker `network_mode: host` 或宿主机进程）；转发到 DSH 的来源地址为 `127.0.0.1`，因此无需开启 `allowRemote`。

步骤：

1. 确认 DSH 启动参数中的监听地址和端口；`--trusted-host` / `--public-url` 按实际公网访问配置。下面的内部转发使用回环 Host，不需要在代理请求头中填写外部域名。例如：

   ```bash
   dsh --profile web --host 127.0.0.1 --port 3179
   ```

2. 查询调用方容器所在 Docker 网络的子网和网关。以 Compose 网络为例：

   ```bash
   docker network inspect <network> \
     --format '{{range .IPAM.Config}}{{.Subnet}} -> {{.Gateway}}{{end}}'
   ```

   例如输出 `172.23.0.0/16 -> 172.23.0.1`。

3. 在宿主机网络模式的反向代理中添加内部入口，只绑定 Docker 网关地址，限制来源为对应 Docker 子网，并将 `Host` 改写为 DSH 接受的 Host。内部转发可直接使用回环 Host（`127.0.0.1:3179`），无需填写对外域名；如果 `Host` 保留内部入口地址（例如 `172.23.0.1:31790`），DSH 会返回 `403 forbidden`。以 Caddy 为例：

   ```caddyfile
   http://172.23.0.1:31790 {
       bind 172.23.0.1
       @denied not remote_ip 172.23.0.0/16
       respond @denied "forbidden" 403

       reverse_proxy 127.0.0.1:3179 {
           header_up Host 127.0.0.1:3179
           header_up X-Forwarded-Host 127.0.0.1:3179
           header_up X-Forwarded-Proto http
       }
   }
   ```

   `bind` 不能省略，否则站点地址中的 IP 不会自动限制监听地址；确保 `ss -ltnp | grep 31790` 只显示 `172.23.0.1:31790`，没有 `0.0.0.0:31790` 或 `[::]:31790`。修改配置后先校验再重启代理。

4. 调用方容器使用内部入口地址，并确保该地址在调用方的出站白名单中。例如 notify-hub 的渠道 URL 和 `.env` 分别配置为：

   ```text
   http://172.23.0.1:31790/api/dsh-im-push/send
   NOTIFY_WEBHOOK_ALLOWED_HOSTS=172.23.0.1
   ```

   请求仍需携带 `x-push-secret`（或 Bearer）密钥。`host.docker.internal` 只有在调用方配置了 `extra_hosts` 后才会解析；标准的 `host.docker.internal:host-gateway` 通常指向默认 Docker 网桥 `172.17.0.1`，与 `172.23.0.1` 不是同一地址，不能直接混用。

5. 验证：

   ```bash
   # Host 已被 DSH 接受时，未登录访问 / 应返回 401（而不是 403 forbidden）
   docker exec <caller-container> curl -sS -o /dev/null -w '%{http_code}\n' \
     http://172.23.0.1:31790/

   # 未携带密钥访问插件接口返回 403，说明已到达插件鉴权层（不是连接失败）
   docker exec <caller-container> curl -sS -o /dev/null -w '%{http_code}\n' \
     http://172.23.0.1:31790/api/dsh-im-push/chats
   ```

   预期分别为 `401` 和 `403`；如果插件未配置 `secret`，插件接口会返回 `503` 和 `not-configured`。携带正确密钥后，`/chats` 应返回 `200`；`/send` 仅在目标聊天唯一或请求中明确提供 `target`/`bot` 时成功，否则可能返回 `409 chat-ambiguous` 并在 `candidates` 中列出候选。

注意：

- 内部代理不得绑定到 `0.0.0.0`、公网接口或所有 Docker 网桥；只允许调用方容器所在网段访问。
- 不要把 `secret` 写进代理配置或公开仓库。
- 若把 `im-push-bridge` 改为容器部署，容器间访问的来源是容器 IP，不再是回环地址；此时需使用独立受控的 Docker 网络并按需配置 `allowRemote: true`，不要与上面的宿主机回环转发方案混用。

## 安全

- 路由挂在 DSH WebServer 上，而该服务可能被反向代理暴露到公网；密钥是唯一有效的门禁，请使用足够长的随机值。
- 默认拒绝非回环来源，但这不能替代密钥：反向代理的请求本身来自回环地址。
- 不要把 `secret` 写进公开的配置文件或提交到仓库。

## 限制

- 只发送纯文本，最长 4000 字符。
- 依赖运行中的 DSH Host、IM 插件与 `dshIm` 投递服务；任一停止时接口不可用。
- `targetId` 的具体格式由 IM 插件决定，建议通过 `/chats` 获取而不是手写。
