# Task 执行与人设隔离

## 2026-12-18 当前入口与权限

QQ 的 /task 只接受经过请求头令牌认证、发送者和私聊会话号都等于当前配置主人的明确私聊指令。群聊、转述式指令、空主人、缺消息 ID 和身份冲突拒绝。微信沿用微信主人权限。列表、按编号取消和批量取消均限制在原平台、会话和主人。旧队列缺平台字段时按微信处理。

任务会话按平台和会话复用，注册为 task 后才执行，不进入聊天长期记忆。工作进程串行取在线平台任务，启动和回传前核对主人，完成消息进入原平台 outbox。取消排队中的任务可阻止执行，运行中取消仅协作检查和抑制结果，不能撤销实际操作。状态 done 表示执行结束，不能证明回传成功。重启中断的任务不自动重跑。

以下早期方案和约束保留设计背景。


日期：2026-11-17  
状态：ACTIVE  
相关：[L1 审计](audits/2026-11-15-l1-gateway.md) · [CAPABILITY-MAP.md](CAPABILITY-MAP.md) · [STANDARDS.md](STANDARDS.md)

## 1. 问题

> 2026-11-17：第 1 节描述的是旧 headless task 链路，保留为问题背景。  
> 当前 task 已走 GUI task session，见 4.1。

用户观察到：后台任务执行会受到聊天人设/提示词影响。

这不是错觉，旧链路确实如此。

### 旧 task 链路（历史）

```text
adapter taskTimer
  → runHeadlessTurn
      profile: cfg.taskProfile || cfg.headlessProfile
      未配置时默认 whale-headless
      env.WHALE_SESSION_SCOPE = task scope
      输入 = "[后台任务] " + instruction
```

### 人设注入

`whale-persona` 的逻辑：

```text
if (WHALE_SESSION_SCOPE) {
  inject persona;
  return;
}
```

所以 task 只要带 `WHALE_SESSION_SCOPE`，就会注入同一份聊天 persona。

`whale-system-context` 在 headless profile 没有 target 时也会全量注入：

```text
prefs
selfnote
corrections
聊天规矩
```

因此 task 当前同时吃到：

```text
聊天人设
聊天规矩
主人偏好
自省块
```

### 现有 profile

```text
whale-headless
whale-headless-task
```

配置里没有指定 `taskProfile`，所以 task 默认用 `whale-headless`，而不是专门的 task profile。

## 2. “所有事情都由同一个 GUI agent 执行”的代价

### 2.1 如果共用主聊天 session

```text
chat + task 同一 session
```

代价最大：

```text
任务指令混进聊天历史
聊天历史占任务上下文
compaction 可能把任务摘要/聊天摘要混在一起
任务跑的时候堵住聊天
任务失败污染主会话
memory scope 可能写错
```

这是最不推荐的形态。

### 2.2 如果同 GUI agent、不同 task session

```text
同一个 GUI 进程 / 同一个 agent profile
不同 session
```

能避免历史污染和阻塞，但仍有代价：

```text
persona 是否注入取决于 session 分类
system-context 可能仍按 profile 全量注入
任务 session 的生命周期、状态、outbox 要单独管理
GUI 不可用时任务不可用
工具权限仍是聊天工具集
```

### 2.3 人设对任务的真实影响

```text
要求“像鲸鲸说话” → 任务输出偏聊天口吻
要求短句/不解释 → 任务步骤被压缩
聊天规矩 → 任务该用工具时可能先问人
自省/prefs → 与任务无关的上下文竞争 token
```

这不是模型能力问题，是上下文装配错误。

## 3. 方案

### A. 所有执行都走 GUI 主 session

```text
不推荐
```

只在“所有任务都必须共享同一段对话上下文”时成立。

### B. 同 GUI agent，独立 task session（推荐）

```text
chat session：persona + chat rules
task session：task prompt + tools + task scope
```

要求：

```text
1. session 增加 kind：chat | task | coding
2. persona/system-context 只对 chat 注入
3. task session 使用独立 system prompt
4. task 使用独立 memory scope
5. task 状态/outbox 与聊天分开
6. GUI 不可用时显式失败，不回退 headless
```

这是“同一个 agent、不同工作集”的形态。

### C. 保留显式 headless task worker

```text
headless profile：whale-headless-task
不注入 persona / chat rules
```

优点：

```text
不阻塞聊天
上下文干净
失败隔离
```

缺点：

```text
不是单 GUI backend
profile/工具可能与 GUI 漂移
```

## 4. 推荐

短期：

```text
1. 先把 taskProfile 指到 whale-headless-task
2. 修 persona/system-context：task scope 不注入聊天人设
3. task 使用独立 system prompt
```

中期：

```text
如果坚持“单 GUI backend”：
  → 在 GUI 内创建 task session
  → 复用 B 方案的 session kind / context policy
  → 默认一个 owner/scope 一个长期 task session
  → 不默认 per-task，避免 session 泛滥
  → 保留显式失败，不回退
```

## 4.1 B 已实现（2026-11-16）

taskTimer 现在走：

```text
taskTimer
  → runGuiTask(item)
      scope = task:wechat:{u|g}:{chatId} 或 task:qq:u:{ownerQQ}
      data/task-sessions.json 查/建 session
      session/create { workspaceId: whale }
      GUI broker prompt
```

第一条真实 task session：

```text
scope: task:wechat:u:...
sessionId: session-a1a3...
workspace: whale
```

行为：

```text
task session 不登记进 chat-sessions.json
不走 runtime.guiSessionId
不注入聊天 persona / system-context
不写长期 memory（scope 空）
GUI 失败 → task failed，不回退 headless
```

task prompt：

```text
[后台任务，不是聊天]
只执行任务，不扮演鲸鲸，不寒暄，不输出聊天口吻。
```

仍保留：

```text
一个来源 scope 一个长期 task session
轮换暂不做
```

## 5. 判断标准

任务输出应该满足：

```text
它在执行任务，不是在扮演聊天对象
它不需要维持鲸鲸的说话风格
它不应该被“短句/不解释”的聊天规则限制
它不应该看到无关的聊天历史
```

如果 task 仍然需要鲸鲸的人格，那应该是**任务语气**，不是把聊天人设整段塞进去。
