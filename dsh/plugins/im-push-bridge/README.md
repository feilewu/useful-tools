# IM 推送桥（im-push-bridge）

把其他进程的消息推进已接入 DSH-IM 的聊天（例如微信 wechat-pf）的本地 HTTP 桥。

- **强依赖**：`@xmanrui/dsh-im`（提供 Host 的 `dshIm` 投递服务）
- **接口**：`POST /api/dsh-im-push/send`、`GET /api/dsh-im-push/chats`
- **鉴权**：`x-push-secret: <secret>` 或 `Authorization: Bearer <secret>`

配置项、调用示例、Docker 容器访问、安全边界与限制见 [docs/DETAIL.md](docs/DETAIL.md)。
