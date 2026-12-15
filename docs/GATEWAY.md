# Adapter Webhook 协议（当前）

日期：2026-11-17  
状态：ACTIVE  
实现：`plugins/platform-adapter/index.js`

## 1. 端点

```text
POST http://127.0.0.1:8788/webhook/wechat
POST http://127.0.0.1:8788/webhook/qq
```

平台由路径决定，payload 里的 `platform` 会被覆盖。

`8787` 是旧 bot，已停用；`legacyEnabled=false` 时不代理。  
当前没有 `/webhook/douyin`。

## 2. 鉴权

`config.json`：

```json
{
  "gateway": {
    "wechat": { "inboundToken": "..." },
    "qq": { "inboundToken": "..." }
  }
}
```

支持：

```text
x-bot-token: <token>
?token=<token>
```

Token 不匹配返回 `401`。

## 3. 入站字段

至少需要：

```text
chat_id
msg_id
```

文本字段：

```text
text / content / message
```

其它字段：

| 字段 | 别名 | 说明 |
|---|---|---|
| `chat_id` | `chatId` `room_id` `roomId` `conversation_id` | 群/私聊 id |
| `chat_type` | `chatType` | `group` / `private`；缺省按 `is_group` |
| `sender_id` | `senderId` `user_id` `userId` | 发送者 |
| `nickname` | `senderName` `sender_name` `name` | 昵称 |
| `msg_id` | `msgId` `message_id` `id` | 去重键 |
| `at_me` | `atMe` | 是否 @ |
| `reply_to_bot` | `replyToBot` | 是否回复机器人 |
| `chat_title` | `chatTitle` `group_name` | 群名 |
| `image_base64` | `image` `imageBase64` | 图片 |
| `timestamp` | `ts` `create_time` | 秒或毫秒 |

示例：

```json
{
  "chat_id": "12345678901@chatroom",
  "chat_type": "group",
  "sender_id": "wxid_xxx",
  "nickname": "群友",
  "text": "@鲸鲸 在吗",
  "msg_id": "msg-1",
  "at_me": true
}
```

## 4. 入站行为

```text
access 不允许       → 200 { ignored:true, reason:'access' }
平台 offline        → 200 { ignored:true, reason:'offline' }
重复 msg_id         → 200 { duplicate:true }
GUI broker 不可用   → 503，不回落 legacy/headless
正常                → 交给 GUI broker，回复走 outbox
```

`msg_id` 去重是持久化的，重试不会重复回复。

## 5. 出站

Bridge/transport 轮询：

```text
GET  /api/bridge/outbox?platform=wechat
GET  /api/bridge/outbox?platform=qq
POST /api/bridge/outbox/ack   { ids:[...], ok:true }
```

取走但未 ack 的条目可能重发；启动时可用：

```text
POST /api/bridge/outbox/reset
```

## 6. 配置示例

```json
{
  "gateway": {
    "wechat": { "enabled": true, "inboundToken": "wechat-token" },
    "qq": { "enabled": true, "inboundToken": "qq-token" }
  }
}
```

不要把 `inboundToken` 写进仓库。

## 7. 联调

```powershell
curl -X POST "http://127.0.0.1:8788/webhook/wechat?token=wechat-token" `
  -H "Content-Type: application/json" `
  -d "{\"chat_id\":\"test\",\"chat_type\":\"private\",\"sender_id\":\"u1\",\"text\":\"在吗\",\"msg_id\":\"m1\"}"
```

检查：

```text
GET /api/status
→ gateway 状态、online、adapter 端口
```

`/api/status` 在 8788；控制台在 3100。
