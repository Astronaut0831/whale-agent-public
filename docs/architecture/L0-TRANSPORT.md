# L0 Transport 现状与契约

日期：2026-11-17  
最后更新：2026-12-13（桥接 HTTP 路由抽离）
状态：ACTIVE  
上层：[CAPABILITY-MAP.md](CAPABILITY-MAP.md) · [STANDARDS.md](STANDARDS.md)

## 1. 组件

| 组件 | 类型 | 位置 |
|---|---|---|
| 微信 bridge | 自建桌面 transport | `examples/wechatauto_bridge.py` |
| QQ transport | 外部 transport-only | 默认 `research/qq-bridge`，可用 `QQ_BRIDGE_ROOT` 指定 |
| SnowLuma | 外部 OneBot v11 网关 | 安装在工作区之外，默认端口 3000/3001/5099 |
| platform-adapter | L1 网关 | `plugins/platform-adapter`，默认端口 8788 |

注意：

```text
running != connected != authenticated != ready
```

控制台 `running=true` 只表示进程被监管，不代表 QQ/微信已经可用。

## 2. 逻辑分层

```text
L0-core
  平台无关投递契约：outbox、ack、去重、重试、健康

L0-policy
  平台无关投递策略：限速、静默时段、intrusive delivery

L0-wechat
  微信 DB 读取 + UIA 发送 + 窗口/前台/副屏策略

L0-qq
  QQ OneBot WS/HTTP + 重连
```

策略可以全局，能力必须按平台声明：

```text
intrusiveDelivery
  微信 = true  → 用户活跃时排队
  QQ   = false → 不因键鼠活跃阻塞
```

## 3. 入站契约

```text
transport → POST /webhook/{platform}
```

当前只支持：

```text
/webhook/wechat
/webhook/qq
```

payload 至少：

```text
chat_id
msg_id
text（或 content / message）
```

要求：

```text
msg_id 可去重
发送者/群 ID 不混淆
同一消息不能因重试被当成新消息
token 鉴权
```

完整字段见 [GATEWAY.md](../GATEWAY.md)。

## 4. 出站契约

bridge HTTP 端点由 [bridge-routes.js](../../plugins/platform-adapter/lib/bridge-routes.js) 注册到 adapter 的请求处理链。outbox 存储与 cycle ACK 各自持有状态与推进规则。

重置按平台处理进行中条目。缺省平台兼容旧微信 bridge。活跃项和死信写入同一个 outbox 文件，文件损坏、写盘失败或队列满时拒绝操作。兼容及降级规则见 [ADR-0025](adr/0025-outbox-recovery-and-persistence.md)。

```text
adapter outbox
  → transport GET /api/bridge/outbox?platform=...&limit=1
  → transport 发送一条
  → POST /api/bridge/outbox/ack
```

outbox 只由 adapter 写；bridge 不得直接改 `outbox.json`。

cycle 模式下每条 item 增加：

```text
cycleId
cycleVersion
chatKey
bubbleIndex
```

非 cycle 消息（命令、提醒等）这些字段为空或 `-1`，旧条目仍可读。

取件与 ack：

```text
bridge 一次只取 1 条（limit=1），发送后逐条 ack
不得一次取 10 条：拿在手里的旧气泡无法被 cancelUnsent 拦截
ack ok=true 只把「当前 cycleId + chatKey」完全匹配的气泡计入 delivered
旧 cycle 的迟到 ack 必须忽略，不能关闭新 cycle
未 ack 的 sending 不算 delivered
```

取消：

```text
cancelUnsent(chatKey, cycleId)
  只删除 status=pending 的该 cycle 气泡
  sending 已交给 bridge，不强行撤回
  已发送到微信/QQ 的消息不自动撤回
```

失败：

```text
ack ok=false 重排
旧 cycle 的失败气泡重新 cancelUnsent，避免稍后补发陈旧内容
连续 3 次失败移入死信，通过 /api/bridge/outbox/dead 查询
最终失败或重置后停止追踪的气泡可以结束 cycle，但不增加已送达计数
微信本地补发仍沿用布尔 ack，接管状态待单独建模
```

## 5. 状态模型

```text
process   进程存在
connected 与平台/网关建立连接
ready     可收发
```

adapter 的 `readOnline`：

```text
missing / stale(>120s) → false
heartbeat / outbox 只刷新 atByPlatform
手动 offline 不会被 heartbeat 覆盖
```

`/api/platforms/online` 与 `qqTransport.connected` 不是同一状态，必须分开显示。

## 6. 微信 bridge 现状

```text
DB 只读
UIA 发送
活跃时 pending_replies
空闲后台 UIA
失败 foreground fallback
优先副屏
发完恢复原位置/最小化
自产 Enter 不计 user_active
发送失败重新排队
```

已知边界：

```text
它同时承担 transport 和 delivery policy
```

暂不拆进程，但文档必须分开命名和审计。

## 7. QQ / SnowLuma 现状

```text
QQ ↔ SnowLuma (OneBot v11)
      ↔ qq-bridge/src/adapter-transport.js
      ↔ /webhook/qq
      ↔ platform-adapter
```

transport-only 行为：

```text
不创建 DSH session
不使用 qq-bridge presets
只转发 OneBot 事件和 outbox

QQ 合并转发（2026-12-02）：inbound `forward` segment 由 bridge 调 `get_forward_msg` 展开为 `[合并转发] 昵称：内容 ...`，最多 30 条/每条 500 字；失败保留 `[合并转发（内容不可读取）]`。待真实转发 live 验证。
```

启动：

```text
1. 启动 QQ 客户端并登录机器人账号
2. 双击 D:\SnowLuma\launcher.bat
3. WebUI http://127.0.0.1:5099
4. 确认 OneBot HTTP 3000 / WS 3001
5. qq transport 重连；没有则：
   cd <workspace>\research\qq-bridge
   npm start
6. 验证 3000/3001/5099 和控制台 connected/ready
```

不要：

```text
在 qq-bridge 里运行旧 agent/presets
SnowLuma 换号后不重启 transport
```

## 8. 微信双开/窗口守卫

```text
双开时配置 wechat.windowHwnd 钉死机器人窗口
accountGuard 保持 true
换微信登录/重启后 hwnd 可能变化
认不出时宁可拒绝发送，不能猜
```

pin 必须验证：

```text
能读到会话列表
能对上机器人账号的最近会话
发送后出现“发送成功”
```

pin 失效时宁可不发。

## 9. L0 待补

```text
[x] outbox cycle 字段 / limit=1 / cancelUnsent / ack cycle 映射（2026-11-26）
[x] 入站去重键 platform:chatId:messageId（2026-11-26）
[ ] 最大重试/死信策略（当前 3 次进 dead，未统一）
[ ] process/connected/ready 三态
[ ] transport-only 启动保护
[ ] WeChat delivery policy 文档化
[ ] QQ 启动脚本/健康检查
```

历史窗口/账号排查记录见 `audits/`，不再堆在本文。
