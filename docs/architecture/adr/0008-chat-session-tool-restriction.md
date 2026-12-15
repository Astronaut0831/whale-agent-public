# ADR-0008：鲸鲸 chat session 工具限制

日期：2026-11-17  
状态：completed；在线验证通过；subagent 经用户确认保留  
影响：whale chat session / 普通 agent / tool schema 成本

## 背景

鲸鲸 chat 和普通 agent 共用 `web` profile，当前每轮注入 49 个工具：

```text
tool schema 总字符 58,560
约 14,600 tokens
```

鲸鲸 chat 不需要：

```text
bsk_* 浏览器
see_now
pwsh
workflow
schedule_*
subagent_*
skill_*
jobs
todo/goal
```

## 决策

采用 **per-session tool allowlist**，不拆 profile。

```text
普通 agent：保持当前全部工具
鲸鲸 chat：只暴露聊天所需工具
```

不采用 profile 拆分，因为那会引入第二个 GUI/进程、端口、adapter 分流、session 迁移和额外启停/监控成本；当前问题用 session 级限制即可解决。

## 目标工具集

鲸鲸 chat 保留：

```text
memory_recall
memory_add
memory_correct
memory_add_self

web_search
web_fetch

bili_watch
present
read_image
```

其中 memory 工具是 agent-scoped 注册，不进入 global allowlist；global allowlist 只列：

```text
web_search
web_fetch
present
read_image
```

`memory_*` 和 `bili_watch` 都是 scoped tool，restrict 后仍可见。  
把 scoped tool 写进 global allowlist 会让 `tools.restrict()` 抛 unknown global tool，整条限制失效。

Hermes 的 global `memory_*` 会被 allowlist 隐藏。

## Session 识别

禁止使用 cwd。

使用现有：

```text
plugins/whale-chat-budget/lib/is-chat.js
```

判定来源：

```text
session-kinds.json 的 kind=chat
runtime.guiSessionId
chat-sessions.json 映射
```

普通开发端 session 不在这些来源里，不限制。

## 实现约束

```text
在 agent 创建/resume 时对 chat session 调用 tools.restrict
每个 agent 只限制一次
allowlist 只能列 global tools
scoped memory tools 保持可见
限制失败必须记录，不得静默
```

## 前置问题

必须先定位：

```text
1. 现有 Hermes guard 为什么没生效
2. memory_add_self 为什么没有注册
```

未定位前不进入实现。

## 验收

```text
普通 agent：仍 49 个工具
鲸鲸主 session：只有目标工具
鲸鲸群 session：只有目标工具
Hermes memory_show/batch/remove/replace/refresh 不可见
memory_recall/add/correct/add_self 可见
tool schema 明显下降
真实 turn 后重新测 token
```

## 实现状态

```text
2026-11-17 01:45
  memory_add_self 补 output（修复注册中断）
  guard 改用 isChatSession
  chat session 使用 global allowlist
  guard 单测 3/3
  memory-tools 回归 3/3
  全量 135/135

2026-11-17 01:51
  在线验证发现 restrict failed: unknown global tool "bili_watch"
  bili_watch 是 scoped，不是 global
  已从 global allowlist 移除

2026-11-17 01:53
  GUI 重启 + 鲸鲸新 turn
  restrict ok
  鲸鲸 tools 从 49/51 降到 10
  Hermes memory tools 消失
  system prompt MEMORY / USER PROFILE 消失
  普通 agent 仍 48 个工具
  tool schema 58,560 → 5,114 字符
```

剩余偏差：

```text
subagent 仍在
它是 scoped tool，global allowlist 无法隐藏
```

用户决定（2026-11-17 02:00）：

```text
方案 A：接受 subagent 保留
不再为它引入 profile/插件级改造
```

## 操作总结

### 起因

鲸鲸 chat 每轮注入 49 个工具，tool schema 58,560 字符，约 14,600 tokens。  
真实一轮出现 23,878 未缓存输入，成本约 2.5 分。

### 根因

```text
1. 鲸鲸 chat 和普通 agent 共用 web profile，拿到全工具
2. guard 用 agent.session.cwd 判断，分类不可靠
3. memory_add_self 缺 output，注册抛错，correct 也中断
4. global allowlist 误写 scoped tool bili_watch，restrict 整体失败
```

### 改动

```text
memory_add_self 补 output schema/render
guard 改用 isChatSession
chat session 使用 global allowlist：
  web_search / web_fetch / present / read_image
scoped memory_* 和 bili_watch 保持可见
保留 scoped subagent（用户确认）
```

### 验证

```text
鲸鲸 tools：49/51 → 10
Hermes memory tools：消失
system prompt MEMORY / USER PROFILE：消失
普通 agent：48 个工具，Hermes 保持
tool schema：58,560 → 5,114 字符（约 -91%）
全量测试：135/135
```

真实 token：

```text
改造前 turn 16：input 23,878 / cacheRead 12,544 / output 281 ≈ 2.5 分
改造后 turn 18：input 4,925 / cacheRead 27,136 / output 159 ≈ 0.61 分
改造后 turn 19：input 261 / cacheRead 32,000 / output 130 ≈ 0.14 分
改造后 turn 20：input 10,657 / cacheRead 0 / output 153 ≈ 1.13 分
```

缓存命中时成本显著下降；冷缓存轮仍按未缓存输入计费。

## 相关

- [STANDARDS.md](../STANDARDS.md) S20
- [CURRENT-STATE.md](../CURRENT-STATE.md)
- [COLLABORATION.md](../COLLABORATION.md)
