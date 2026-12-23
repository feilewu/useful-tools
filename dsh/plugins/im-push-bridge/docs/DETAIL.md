# IM 推送桥（IM push bridge）

在 DSH 现有的 WebServer 上注册两个本地 HTTP 路由，让其他进程把文本推到已接入 DSH-IM 的聊天（例如微信机器人 wechat-pf）。

## 依赖

- **必须安装并启用 DSH IM 插件**（`@xmanrui/dsh-im`），它提供 Host 的 `im` 服务（`ctx.im.send` 等）。
- 本插件不负责连接 IM 平台，也不管理机器人凭据；这些由 IM 插件完成。
- IM 插件缺失或未启用时，插件仍可加载，但两个接口都会返回 `503 im-unavailable`。

## 配置

在 Plugins 页编辑本插件的行配置：

| 字段 | 说明 |
|---|---|
| `path` | 路由前缀，默认 `/api/dsh-im-push` |
| `secret` | 调用密钥，至少 16 个字符；为空时接口返回 `503 not-configured` |
| `chatKey` | 精确的 `ImChatKey`；留空时从当前 IM 会话绑定里解析 |
| `match` | 未设置 `chatKey` 时，用该子串筛选候选 chat |
| `allowRemote` | 是否允许非回环来源，默认 `false` |
| `maxBodyBytes` | 请求体上限，默认 64 KiB |

## 接口

鉴权：`x-push-secret: <secret>` 或 `Authorization: Bearer <secret>`。

`secret` 可在 Plugins 页的插件配置表单里填写；未配置时两个接口都返回 `503 not-configured`。

### `POST /api/dsh-im-push/send`

```bash
curl -X POST http://127.0.0.1:3179/api/dsh-im-push/send \
  -H 'x-push-secret: <secret>' \
  -H 'Content-Type: application/json' \
  -d '{"text":"构建完成"}'
```

返回 `{ "status": "confirmed", "sent": true }` 表示平台已接受；`uncertain` / `partial` / `failed` 分别对应 202 / 207 / 502。成功只代表发送接口接受请求，不代表对方已读。

### `GET /api/dsh-im-push/chats`

列出当前的 chat 候选、机器人与来源，用于填写 `chatKey` 或 `match`。

## 安全

- 路由挂在 DSH WebServer 上，而该服务可能被反向代理暴露到公网；密钥是唯一有效的门禁，请使用足够长的随机值。
- 默认拒绝非回环来源，但这不能替代密钥：反向代理的请求本身来自回环地址。
- 不要把 `secret` 写进公开的配置文件或提交到仓库。

## 限制

- 只发送纯文本，最长 4000 字符。
- 依赖运行中的 DSH Host、IM 插件与 IM 服务；任一停止时接口不可用。
- `ImChatKey` 的具体格式由运行时决定，建议通过 `/chats` 获取而不是手写。
