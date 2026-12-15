# ADR-0012：Bridge 待发队列的有界恢复

日期：2026-11-18  
状态：accepted（v1 已实现）  
影响：`examples/wechatauto_bridge.py` 的 `pending_replies` / send watchdog

## 背景

2026-11-18 03:03，三条回复因 `user_active` 进入：

```python
pending_replies = []   # 纯内存
```

03:04:37，`send_watchdog` 因发送超过 40 秒执行 `os._exit(7)`，`run-bridge.bat`
重启进程，队列直接丢失。`outbox.json` 为空，说明它们没有进入持久化 outbox。

当前还有两个不同性质的问题被混在一起：

```text
1. 用户在用电脑 → 回复 hold 到空闲
2. 单条发送卡住 → 40 秒后杀进程
```

`QUEUED_MAX_AGE = 300` 又把第 1 类也当成 5 分钟过期，用户工作超过 5 分钟
就会丢消息。

## 决定

### 1. 分两类队列

```text
hold_queue    用户活跃/游戏/全屏时主动延后，等空闲再发
retry_queue   发送失败/超时后的重试
```

两者不复用 40 秒/300 秒参数。

### 2. hold 不按短 TTL 过期

```text
hold maxAge = 12h（可配置）
发送重试超时 = 90s（可配置）
```

用户工作 1 小时，回复仍然保留；空闲后按顺序补发。

### 3. 有界

```text
每会话最多 20 条
全局最多 50 条
快照文件最多 1 MB
超过上限：丢最旧，记录 dropped 计数
```

不允许 append-only，不允许无上限历史。

### 4. 单文件快照

唯一写入者：bridge。

```text
data/bridge-hold.json
```

启动时读取；每次队列变化后原子覆盖：

```text
写 .tmp
flush + fsync
os.replace 到正式文件
```

崩溃时最多丢失最后一次未完成写入，不会产生无限增长。

### 5. send watchdog 不再杀整个进程

发送超时：

```text
1. 标记当前发送失败
2. 放回 retry_queue
3. 重置 SEND_STATE
4. 记录 attempts / lastError
5. 3 次失败后进有界 dead-letter
```

只有 UIA/COM 真正不可恢复时，才允许重启；重启前必须先落盘 hold/retry 快照。

`os._exit(7)` 不再作为普通超时路径。

### 6. 空闲补发

```text
用户空闲
→ 按原顺序取 hold
→ 最多每会话 20 条
→ 成功一条删一条
→ 失败进入 retry
```

v1 不自动改写/摘要消息，避免改变鲸鲸语气。  
上限负责防止“工作完突然收到 200 条”。

### 7. 失败与重复

```text
at-least-once
发送成功后才从快照删除
若删除前崩溃，重启后可能重复发送
```

v1 接受重复风险，用 `id` 记录同一项；不承诺 exactly-once。

## 替代方案

### A. 不持久化（现状）

```text
零堆积
但 bridge 重启/长 hold 必丢
```

不满足“工作结束还能看到回复”。

### B. append-only 日志

```text
简单
但会越堆越多，且恢复要重放
```

拒绝。

### C. 复用 adapter outbox

```text
已有持久化
但 outbox 属于 adapter，bridge 再写会变成第二写入者
```

需要跨层契约，v1 不选。

## 后果

```text
+ 用户长时间工作后仍能收到排队回复
+ bridge 重启不丢 hold
+ 有硬上限，不会无限增长
- 多一次写盘
- 上限内仍可能丢最旧消息
- 崩溃窗口可能重复发送
```

## 回滚

```text
1. 删除 data/bridge-hold.json
2. 关闭 wechat.holdQueue
3. 恢复 pending_replies 纯内存路径
```

## 验收

```text
1. user_active 1 小时，队列不因 300 秒过期
2. bridge 重启后 hold 恢复
3. 每会话 20 / 全局 50 上限生效
4. 快照不超过 1MB
5. 发送卡住不杀进程，进入 retry
6. 3 次失败进有界 dead-letter
7. 空闲后按顺序补发，成功即删
8. 1000 条入队压力测试文件不增长
```

## v1 实现偏差

```text
发送线程仍可能在 90 秒后被重启；v1 不是线程隔离
但重启前会先原子保存 hold/retry 快照
当前消息可能重复发送（at-least-once）
```

## 未决

```text
hold maxAge 12h 是否合适
超过每会话 20 条时丢最旧还是合并
dead-letter 保留数量/天数
是否需要把 hold 状态暴露给 console
```

## 文件

```text
examples/wechatauto_bridge.py
data/bridge-hold.json（新增，运行时）
```
