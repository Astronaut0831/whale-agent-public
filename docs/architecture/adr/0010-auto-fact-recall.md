# ADR-0010：自动 fact 召回注入

日期：2026-11-17  
状态：accepted，已实现并通过单测；待 GUI 重启在线验证  
影响：whale-system-context / memory-server / chat prompt

## 背景

当前事实只在模型主动调用 `memory_recall` 时可见。  
不调用时，长期 fact 等于不可见。

目标：

```text
当前用户消息
→ 按 scope 检索 topK fact
→ 作为 contextual memory 注入当前 system prompt
```

## 决策

在 `whale-system-context` 的 `system-prompt/assemble` 阶段自动召回。

不采用：

```text
每轮全量塞 facts
把 episode 直接注入
让 task/coding session 召回聊天记忆
```

## 约束

```text
只对 chat session
topK = 3
最多 500 字
超时 800ms
按 scope 隔离
主会话 isMaster=true，群/私聊 false
失败静默，不影响正常回答
同 query 缓存，避免重复请求
```

## 注入位置

`assembly.contexts`，名称：

```text
whale:auto-facts
```

内容：

```text
【相关长期记忆】（自动召回，仅作参考；不要逐条复述）
- fact 1
- fact 2
```

不写回 `memories.json`，不改变 fact 状态。

## 验收

```text
chat session 的 prompt 出现相关 fact
task/coding 不出现
普通 agent 不出现
memory-server down 时正常回答
重复 turn 命中缓存
全量测试通过
```

## 回滚

`autoRecall: false` 或移除 `system-prompt/assemble` 监听。
