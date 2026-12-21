# L4 Memory 架构规范

日期：2026-11-17  
状态：ACTIVE  
所有者：memory-server + memory plugins  
当前状态：[CURRENT-STATE.md](CURRENT-STATE.md)  
决策记录：[adr/](adr/)
相关：ADR-0015/0016/0017/0018/0019（2026-12-01，设计/迁移中）

## 1. 范围

本规范定义鲸鲸长期记忆的**边界、所有权、数据流和禁止事项**。

它回答：

```text
谁可以写记忆
什么数据属于哪一层
哪些内容能进 prompt
哪些只能作为证据
```

运行时的具体启用/未启用状态看 `CURRENT-STATE.md`，不要从本规范推断“已经生效”。

## 2. 分层

```text
L1 gateway    只负责入站、scope、路由、outbox
L2 context    决定模型看到什么
L3 execution  DSH agent / tools / model
L4 memory     episode / fact / digest / correction / self
```

依赖方向：

```text
L3 → L4 通过明确接口
L4 不直接改 DSH surface
L1 不生成长期记忆
L2 不直接写记忆文件
```

## 3. Whale 记忆与 Hermes 记忆

鲸鲸会话只能使用 whale memory：

```text
episode / fact / digest / corrections / self:whale
```

Hermes（`dsh-tool-memory`）：

```text
MEMORY.md / USER.md
memory_show / batch / remove / replace / refresh
```

只允许普通 agent 使用。  
鲸鲸 workspace 的 session 必须隐藏 Hermes 的工具和 prompt sections。  
隔离规则见 `adr` 与 audits，不以本规范替代运行验证。

## 4. 数据模型

### episode

```text
原始聊天轮次
只作为证据和抽取输入
不得直接注入 prompt
```

### fact

```text
长期事件/事实
带 importance、salience、about、evidence、state
唯一可被 recall 的长期事实层
ADR-0014：带 subject（关于谁）、audience（谁能看）；scope 只是来源/语境
Memory Contract v0 可选扩展：attribute / polarity / modality / speaker / sensitivity
  attribute 已从生产/工具移除（ADR-0024）；旧数据字段保留但忽略
  旧数据缺字段时按启发式 fallback；不改变 recall 契约
```

### identity

```text
owner / whale / relationship / group / other
模型只能提出 identity_merge_candidate
只有 master 审核 approved 后才合并
未批准前 fact 保持临时身份，不跨端
```

### digest

```text
每个 scope 的滚动摘要
只服务当前上下文连贯
不是长期事实的唯一来源
```

### deletion

```text
立即不可召回
7 天可恢复窗口（deletedAt/purgeAt）
到期硬删 text/vector/quote/msgIds/context
ledger 只留 textHash + deleted 状态
```

### correction

```text
明确纠正旧说法
旧事实标记作废
新事实进入 fact
```

### self

```text
self:whale 的全局生活/状态事实
跨群聊/私聊共享
不是用户画像，也不是 Hermes MEMORY.md
```

## 5. 写入所有权

| 数据 | 唯一写入者 | 方式 |
|---|---|---|
| `memory-episodes.jsonl` | memory-server `/observe` | memory-core 调用 |
| `memories.json` | memory-server / 受控迁移工具 | Belief/fact 物化缓存；ADR-0020 后不再是逻辑唯一真相源 |
| `memory-claims.jsonl` | contract-writer（dual-write） | append-only Claim 逻辑真相源；默认 recall，asOf/空库回退 fact |
| `fact-ledger.jsonl` | memory-server / src/fact-ledger | 审计/校验流，不是召回源（ADR-0023） |
| `memory-digest-state.json` | digest worker | digestCore |
| `memory-corrections.json` | memory-server `/correct` | correction |
| `memory-fact-state.json` | fact worker / migration | cursor |
| `narrative.json` | digest worker | narrative.append |
| `selfnotes.json` | selfnote worker | 反思摘要 |
| `preferences.json` | preference service | 受控写入 |

禁止：

```text
插件直接写 memories.json
context 直接写长期事实
adapter 生成摘要/fact
```

## 6. 召回契约

### 当前（ADR-0020、0022、0027）

```text
memory_recall
→ /recall
→ 默认 Claim recall（Claim 库非空）
→ asOf / 空 Claim 库回退 fact
```

派生 Claim 的生命周期与历史查询边界见 [ADR-0027](adr/0027-memory-recall-lifecycle.md)。先选最新版本，再核对 fact 状态。删除优先于时间区间，显式 asOf 走 fact。容量阈值只用于监测，写入时不淘汰旧记录。

离线回放共享 Claim 评分和 fact 的纯排序函数。显式日期、相对日期约束事件时间，asOf 查询事实有效区间。回放的证据、主体、词面和时间过滤只用于实验。旧 v1 备份缺少 Claim、契约事件与账本，恢复可能使当前已拦截的派生 Claim 再次有效。正式恢复前必须重新检查事实、墓碑和各日志的版本差异。预检冲突拒绝覆盖。中断恢复、纠正目标选择、有效时间和日志边界见 [ADR-0028](adr/0028-memory-restore-and-correction.md)。

本地 v2 快照携带 Claim、契约事件、账本和纠正状态，普通导出继续走 v1。仅在事实仍有效且可独立验证缺失的派生行时允许补写。不得从孤立 Claim 重建事实。详见 [ADR-0029](adr/0029-memory-snapshots-and-repair.md)。

纠正与候选审批共享恢复日志。写入、去重和巩固使用相同的合并保护条件。详见 [ADR-0030](adr/0030-correction-transaction-and-merge.md)。普通新增、同文合并、删除、恢复和到期清除的提交范围见 [ADR-0032](adr/0032-memory-evidence-and-writes.md)。游标在事实成功后单独原子更新。手动与定时抽取互斥。巩固、手工编辑和归档仍需独立检查。

工具 memory_recall 可选 intent 进入只读判断。仅当前主人私聊或主 GUI 同域取证，不返回引文。证据冲突时追问，证据不足时拒答。普通召回排序不变。

Claim 为逻辑真相源；`memories.json` 为 Belief/fact 物化缓存。
回滚：memory-server env `MEMORY_RECALL_SOURCE=fact`，重启即可，不改数据。

### 自动召回

[聊天与 QQ 上下文核查](audits/2026-12-17-chat-context.md) 记录当前轮查询词与显式群历史的分工，以及查询来源和缓存诊断。

```text
当前对话
→ 相关 fact 检索
→ topK 3 进入 system-context
```

状态：代码已实现、单测通过；GUI 重启后在线验证。  
要求：

```text
fact 优先
episode 只做证据
自动召回必须有 scope 隔离
不把整库塞进 prompt
```

### 历史治理

[历史记忆治理](audits/2026-12-17-memory-governance.md) 使用鉴权预检、摘要确认、备份和同一恢复日志。仅显式维护时执行。对缺少事实的派生 Claim 追加撤回记录，来源错位的事实适用七天恢复窗口。健康接口 orphans 包含已终止项目，当前风险看 orphanUnresolved。

## 7. 离线能力

允许的离线能力：

```text
digest 摘要
fact pass
consolidation
forgetting
salient replay + reinforce
```

约束：

```text
离线结果必须写回可审计的数据
不能只存在于进程内存
不能让离线能力改变 prompt 契约
```

## 7.1 源码级约束（MUST）

以下是从源码审计中确认的硬约束：

```text
episode 观察必须有持久化/重试/队列
不能 fire-and-forget 后只打日志

fact 抽取 prompt 不得包含具体人名/事件样例
示例必须是抽象结构

写 fact 前必须先设定正确的 dataDir
不能先 listFacts 再 setDataDir

digest.writeFacts=false 时
digest 不得继续 mutate fact
dedupe/prune 归 consolidation
```

当前状态：

```text
fact prompt 抽象示例：已修
dataDir 顺序：已修
digest-only 不改 fact：已修
episode 可靠观察：spool 已实现并提交
  待 GUI 加载 + 真实断网/重启验证
```

具体运行状态见 [CURRENT-STATE.md](CURRENT-STATE.md) 第 6 节。

## 8. 禁止事项

```text
不得为单个验收样例写特判
不得把测试夹具写成能力
不得让 digest 和 fact pass 同时做事实入口
不得让 episode 直接进 prompt
不得让 Hermes 与 whale 在鲸鲸会话里同时提供记忆工具
不得把“代码已写”写成“已验证”
Claim 默认 recall 期间，edit 改 text/subjectId/audience 必须追加版本 Claim；latestByFact 选最新，旧 Claim 保留审计
```

## 9. 验收要求

任何 L4 变更至少验证：

```text
写入者唯一
scope 正确
新数据能被 recall
旧数据不被误删
prompt 无重复注入
运行时实际加载
```

具体矩阵见 [ACCEPTANCE.md](ACCEPTANCE.md)。  
历史证据见 [audits/](audits/)。
