# ADR-0004：后台任务使用独立 GUI task session

日期：2026-11-16  
状态：accepted  
影响：platform-adapter / task runner / persona / memory

## 背景

旧 task 走 headless，且带 `WHALE_SESSION_SCOPE`，导致：

```text
聊天 persona 注入 task
聊天 system-context 注入 task
任务输出被短句/聊天规则影响
```

同时 GUI 主聊天 session 不能用来跑后台任务，否则会阻塞聊天、污染上下文。

## 决定

后台任务使用独立 GUI task session：

```text
taskTimer
  → task:wechat:{u|g}:{chatId}
  → data/task-sessions.json 复用/创建
  → session/create { workspaceId: whale }
  → GUI broker prompt
```

task session：

```text
kind=task
不注入聊天 persona
不注入 system-context
不写长期 memory
显式 task prompt
GUI 失败 → failed，不回退 headless
```

task session 不登记到 `chat-sessions.json`，也不改 `runtime.guiSessionId`。

## 替代方案

1. 复用主聊天 session：阻塞聊天、污染历史。
2. 保留 headless task：两套 backend，profile 易漂移。
3. per-task session：session 数量失控，已否决。

## 后果

好处：

```text
聊天不阻塞
任务不继承聊天人设
任务上下文独立
```

风险：

```text
GUI 不可用时任务失败
task session 也需要纳入 kind registry
```

## 回滚

```text
taskTimer 恢复 runHeadlessTurn
删除 data/task-sessions.json
task kind 不再使用
```

回滚不删除已创建的 task session，只停止复用。
