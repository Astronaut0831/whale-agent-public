# ADR-0013：主对话 follow-up turn 的 session watcher

日期：2026-11-25  
状态：proposed  
影响：platform-adapter / GUI broker / outbox / acceptance

## 背景

一次 GUI prompt 不只产生一个 turn。主 turn 结束后，subagent/tool 完成会向同一 session 自动注入新的 turn：

```text
turn 315  assistant seq 3697  “我翻翻 bridge 里那个命令”
turn/end 315
turn 316  assistant seq 3706  “查到了 …”
turn/end 316
```

`gui-broker.doPrompt` 只轮询到第一个 `turn/end`，因此 turn 316 不会进入 `outbox`。  
现场表现为：主回复已发到微信，子任务结果只出现在 GUI。

## 决定

adapter 在任一聊天回复入 outbox 后，启动一个**有界的 session watcher**：

```text
session/page（不是 turnOutline.response）
→ 找 completed turn
→ turn > 已发送 turn
→ 取该 turn 最后一条可见 assistant/message
→ 按原 chatId enqueue
```

约束：

```text
watcher 属于 adapter/L1，不进入 transport
覆盖所有 deliver 的私聊和群聊
新 prompt 开始前取消同 session 的旧 watcher
只读 assistant/message；跳过 [SKIP]、空文本、工具结果
按 turn 去重，不重复发送主回复
TTL 15 分钟，poll 1.5 秒
```

## 不采用

```text
延长 doPrompt 的轮询到子任务结束
→ 延迟第一条回复，违背流式体验

bridge 自己读 session
→ 违反 S6.1 transport 只收发

读 turnOutline.response
→ 违反 S7.4，预览不是正文
```

## 后果

好处：

```text
子任务结果不再丢
主回复不需要等子任务
不改变 bridge 协议
```

风险：

```text
subagent 超过 TTL 仍可能漏
同一 session 的后续自动 turn 需要去重
新 prompt 与 watcher 有并发取消窗口
```

## 验证

已做：

```text
session-watch 纯函数单测
turn 315 / turn 316 场景
完整 npm test
2026-11-25 19:26 live：session-watch-forward turn 323
```

live 现场：

```text
19:25:42 收到“用 subagent 查一下当前目录…”
19:26:24 session-watch-forward turn 323
bridge-hold.json 得到 5 条 state=hold
19:29 手动 flush 后聊天记录 5 条全部到达
```

因此 watcher 自身通过；剩余问题是 bridge 的 user_active hold，
不是 watcher 没有抓到消息。

未做：

```text
user_active 下的自动投递策略验收
新 prompt 取消竞态验收
```

## 投递策略补充（2026-11-25 19:32）

用户确认：**仅主人私聊**允许在用户活跃时立刻发送。

```text
send_text
→ 如果 chat_username 在 MASTER_WXIDS 且不是 @chatroom
→ force=True
→ 跳过 user_active / game / fullscreen hold
```

群聊和非主人私聊保持原策略：

```text
活跃 → hold
空闲 → 补发
```

代价：主人私聊发送可能抢一次微信前台；这是用户明确选择的例外。

## 回滚

```text
删除 adapter 的 startSessionWatcher/stopSessionWatcher 调用
保留 session-watch.js 不影响运行
```
