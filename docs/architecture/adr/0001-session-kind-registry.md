# ADR-0001：显式 Session Kind Registry

日期：2026-11-16  
状态：accepted  
影响：adapter / persona / system-context / memory / chat-budget

## 背景

当前 chat / task / coding 的区分依赖隐含约定：

```text
runtime.guiSessionId        → chat
chat-sessions.json 映射     → chat
task-sessions.json 映射     → task
其余                        → 未知
```

这导致：

```text
新 session 忘了写映射 → 行为不确定
task 不写 memory 靠 scope 为空
persona 是否注入靠“不在映射里”
排查时需要同时看三个文件
```

## 决定

引入显式 session kind registry：

```text
data/session-kinds.json

bySession:
  sessionId:
    kind: chat | task | coding
    scope: gui:whale / wechat:g:... / task:...
    title: 人类可读标题
    source: adapter / migration / gui
    createdAt / updatedAt
```

规则：

```text
chat   → persona + system-context + memory + budget
task   → task prompt + tools，不注入聊天 persona，不写长期记忆
coding → 不注入鲸鲸 persona，不写记忆
unknown / 未登记 → fail closed，不注入、不写记忆
```

写入者：

```text
adapter 创建/维护 main、群、非主人私聊、task session 时写入
migration tool 补历史 session
```

读取者：

```text
whale-persona
whale-system-context
whale-memory-core
whale-memory-tools
whale-chat-budget
```

## 替代方案

1. 继续靠映射表推断：不可发现，已证明会导致边界错误。
2. 把 kind 写进 session header：DSH 不提供该扩展，维护成本高。
3. 用 scope 非空代替 kind：task/未知无法区分。

## 后果

好处：

```text
session 类型可查询
task 隔离不再靠副作用
persona/memory 只对 chat 生效
新 session 忘登记时 fail closed
```

代价：

```text
多一个数据文件
adapter 与 GUI 插件需要共享读取契约
需要迁移现有 session
```

## 回滚方式

```text
删除 data/session-kinds.json
reader 恢复为旧的 target/chatSessions/taskSessions 推断
```

回滚只影响行为判断，不移动 session 文件。
