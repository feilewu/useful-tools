# IM 推送桥（im-push-bridge）

把其他进程的消息推进已接入 DSH-IM 的聊天（例如微信 wechat-pf）的本地 HTTP 桥。

- **强依赖**：`@xmanrui/dsh-im`（提供 Host 的 `dshIm` 投递服务）
- **接口**：`POST /api/dsh-im-push/send`、`GET /api/dsh-im-push/chats`
- **鉴权**：`x-push-secret: <secret>` 或 `Authorization: Bearer <secret>`
- **推荐用法**：在 Plugins 页给目标配置别名，发送时用 `{"text":"...","alias":"wechat-pf"}`

```bash
curl -X POST http://127.0.0.1:3179/api/dsh-im-push/send \
  -H 'x-push-secret: <secret>' \
  -H 'Content-Type: application/json' \
  -d '{"text":"构建完成","alias":"wechat-pf"}'
```

配置项、别名管理、Docker 容器访问、安全边界与限制见 [docs/DETAIL.md](docs/DETAIL.md)。
