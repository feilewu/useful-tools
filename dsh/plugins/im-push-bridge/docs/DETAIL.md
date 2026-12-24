# IM 推送桥（IM push bridge）

在 DSH 现有的 WebServer 上注册两个本地 HTTP 路由，让其他进程把文本推到已接入 DSH-IM 的聊天（例如微信机器人 wechat-pf）。

## 依赖

- **强依赖 DSH IM 插件**（`@xmanrui/dsh-im`）：本插件声明 `inject: ['webServer', 'dshIm']`，由 IM 插件提供 Host 的 `dshIm` 投递服务（`listBots` / `listTargets` / `send`）。
- 本插件不负责连接 IM 平台，也不管理机器人凭据；这些由 IM 插件完成。
- IM 插件缺失或未启用时，本插件会等待 `dshIm` 服务而不会激活；若服务在运行中消失，两个接口返回 `503 im-unavailable`。

## 配置

在 Plugins 页（IM 推送桥 → `im-push-bridge` 行 → 配置）里配置 `secret` 和 `aliases`；表单由本包的客户端半侧提供。**发送时优先用 `alias` 指定目标**（不需要记 botId/targetId）。每行别名旁有“测试发送”按钮，会发送一条默认测试消息，用于验证目标可达。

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

## 安全

- 路由挂在 DSH WebServer 上，而该服务可能被反向代理暴露到公网；密钥是唯一有效的门禁，请使用足够长的随机值。
- 默认拒绝非回环来源，但这不能替代密钥：反向代理的请求本身来自回环地址。
- 不要把 `secret` 写进公开的配置文件或提交到仓库。

## 限制

- 只发送纯文本，最长 4000 字符。
- 依赖运行中的 DSH Host、IM 插件与 `dshIm` 投递服务；任一停止时接口不可用。
- `targetId` 的具体格式由 IM 插件决定，建议通过 `/chats` 获取而不是手写。
