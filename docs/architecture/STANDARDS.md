# 鲸鲸架构规范

日期：2026-11-17  
状态：ACTIVE  
配套：[CAPABILITY-MAP.md](CAPABILITY-MAP.md) · [INDEX.md](INDEX.md) · [PRODUCTION-STANDARDS.md](PRODUCTION-STANDARDS.md)（生产闸门）

## 0. 使用方式

规范不是原则合集，而是可检查的契约。  
每条规则尽量包含：

```text
规则（MUST / SHOULD）
为什么
检查方式
```

新增功能必须遵守；触碰旧代码时在改动范围内整改；未触碰的已知违规进入基线，按风险排期。

## 1. 分层与依赖

### S1.1 层定义（MUST）

```text
L0 transport        平台收发
L1 gateway          access / scope / 路由 / outbox
L2 context          决定模型看到什么
L3 execution        DSH agent loop / tools / model
L4 memory           数据生产、存储、巩固、召回
L5 control          启停、状态、配置
```

### S1.2 依赖方向（MUST）

允许：

```text
L0 → L1 → L2 → L3
L3 → L4（通过明确接口）
L5 → 各层（只做控制，不进入消息内容）
```

禁止：

```text
transport import persona/memory/prompt
adapter 生成摘要或长期事实
context 直接写 memory 文件
memory 直接改 DSH surface
control plane 读取/改写消息正文
```

检查：import 图、code review、关键模块 grep。

## 2. 能力所有权

### S2.1 一个能力一个所有者（MUST）

每个能力必须有且只有一个主所有者。  
同一能力出现第二实现时，必须二选一：

```text
合并到主所有者
或把旧实现标为 deprecated 并停止运行
```

检查：`CAPABILITY-MAP.md` 的“所有者”列。

### S2.2 一份数据一个写入者（MUST）

| 数据 | 唯一写入者 |
|---|---|
| `runtime.json` | 启动/运行状态管理 |
| `chat-sessions.json` | adapter session 映射 |
| `group-history.jsonl` | group history 观察 |
| `memory-episodes.jsonl` | memory-server observe |
| `memories.json` | memory-server / memories 模块 |
| `memory-digest-state.json` | digest worker |
| `memory-corrections.json` | memory-server `/correct` |
| `outbox.json` | adapter outbox |

其他组件只能读，或通过 API 写。  
检查：grep 写文件调用、测试并发写。

## 3. Prompt 组装

### S3.1 只有 L2 可以注入 systemPrompt（MUST）

除 context 层外，任何插件不得调用 `systemPrompt.section()`。  
工具结果、memory recall、transport 都不得直接改 system prompt。

### S3.2 section 必须声明 name + order（MUST）

当前约定：

```text
whale-persona    order 100
whale-context    order 110
```

同一 section name 只允许一个所有者。  
digest、corrections、prefs、selfnote 都应属于 `whale-context` 的内容，不新增同义 section。

检查：section 注册测试、grep。

### S3.3 同一信息不得重复注入（MUST）

同一个事实/摘要/群背景不能在 prompt 里出现两次：

```text
DSH session 已有历史 → adapter 不再全量回放
digest 已注入 → memory_recall 结果不应重复完整 digest
persona 已注入 → adapter 不再注入同名 persona
```

检查：context snapshot / token 审计。

### S3.4 记忆摘要必须来自既有所有者（MUST）

工作集、digest、corrections 只能复用：

```text
memory-digest-state.json
memory-corrections.json
memory_recall
```

不得在 compaction 插件里另写一套关键词显著性评分。  
检查：代码审查、能力清单。

### S3.5 人设只注入 chat session（MUST）

session 必须有明确的 kind：

```text
chat | task | coding
```

`whale-persona` 和聊天规矩只允许注入 chat session。  
task session 使用 task prompt + 自己的工具/scope，不得继承聊天人设和聊天短句规则。

检查：session kind 测试、context snapshot。

## 4. 记忆数据平面

### S4.1 长期记忆只由 memory-server 负责（MUST）

`memory-server` 拥有：

```text
episode
fact
digest
narrative
correction
```

其他组件不得直接改 `memories.json`，除非是受控迁移工具（必须备份 + dry-run + rollback）。

### S4.2 compaction summary 不得进入长期记忆（MUST）

DSH compaction 生成的 checkpoint 是 working memory，不是用户原话。  
`memory-core` 必须过滤 `source.kind = compact-checkpoint` 或等价标记。

检查：memory-core 单测 + 真实 session 回放。

### S4.3 再巩固必须同时影响两层（MUST）

`memory_correct` 至少要做到：

```text
更新长期事实
明确旧值作废
让下一轮工作集知道旧说法不能复用
```

当前通过 correction 注入实现；如果未来做 surface shadowing，必须保留来源与回滚。

### S4.4 遗忘必须是策略（SHOULD）

长期记忆按重要性/使用度/时近衰减；  
working memory 按预算和相关性保留；  
不得只按文件行数无限堆。

### S4.5 生产 prompt 不得包含验收样例（MUST）

任何生产 prompt（抽取、摘要、分类）不得写入具体人名、事件、聊天记录作为示例。

允许：

```text
抽象结构、字段说明、格式示例
```

禁止：

```text
"AliasA请鲸鲸吃 KFC" 这类真实事件样例
```

验收样例只能存在测试代码/文档中。

检查：grep `EXTRACT_SYSTEM`、prompt 文件、测试夹具是否进入生产路径。

### S4.6 数据目录必须先固定（MUST）

任何读写 `memories.json` 的流程，必须先设定正确的 `dataDir`，再访问数据。

禁止：

```text
先 listFacts()
后 setDataDir()
```

检查：临时 dataDir 单测；迁移工具 dry-run。

### S4.7 digest-only 不得修改 fact（MUST）

当 `digest.writeFacts=false` 时，digest 只允许更新摘要，不得执行：

```text
addMany
dedupeSession
pruneSuperseded
```

事实卫生统一归 consolidation。

检查：digest 单测断言 memories 不变。

### S4.8 episode 采集必须可靠（MUST）

episode 观察不得只是：

```text
fire-and-forget
3 秒超时
失败只打日志
```

必须具备至少一种：

```text
持久化队列
本地 spool + 重试
请求成功确认
```

检查：断网/超时注入测试；episode 条数对账。

### S4.9 测试/临时 scope 不得持久化（MUST）

memory-server 的写端点必须拒绝测试/临时 scope：

```text
accept:compact
test:
synthetic:
```

至少覆盖：

```text
/add
/observe
/correct
/correct-auto
/facts remove/restore
```

测试 scope 只能在临时 dataDir 中运行。  
检查：memory-server 单测 + 线上 400 响应。

## 5. Scope

### S5.1 只有一个 scope resolver（MUST）

session/chat → scope 的转换集中在一个共享模块。  
各层不得各自写 `wechat:u:` / `wechat:g:` / `gui:whale` 的拼接逻辑。

检查：grep scope 拼接、单测覆盖：

```text
主 session
群 session
非主人私聊
QQ 主人私聊
未映射 session
```

### S5.2 主 session 是特殊路径（MUST）

主人主 session 不等于普通群 session：

```text
不轮换
scope 由 canonical 规则决定
不能按 chatId 猜
```

## 6. Transport 与输出

### S6.1 transport 只做收发（MUST）

微信 bridge / QQ transport 不得：

```text
读 persona
决定记忆 scope
生成摘要
改 prompt
```

### S6.2 outbox 必须带 platform（MUST）

所有回复显式写 `platform`，禁止默认写死 wechat。  
微信/QQ 的 bridge 只消费自己 platform 的条目。

### S6.3 用户活跃时不抢键鼠（MUST）

当前策略：

```text
活跃 → 排队
空闲 → 后台 UIA
失败 → 副屏 fallback
发完 → 恢复原窗口状态
失败 → 重新排队
```

bridge 自己产生的输入不得被算作用户活跃。  
检查：发送日志、GetLastInputInfo 测试。

### S6.4 投递策略必须有作用域（MUST）

策略分为：

```text
L0-core   全平台契约：outbox/ack/retry/dedupe
L0-policy 全平台策略：限速、静默、intrusive gating
L0-wechat 微信私有：窗口/UIA/前台/副屏
L0-qq     QQ 私有：OneBot/重连
```

“用户活跃时等待”是全局策略，但只对声明 `intrusiveDelivery=true` 的平台生效。  
不能把微信窗口策略写成所有 transport 的默认行为。

### S6.5 健康状态必须分层（MUST）

`running` 不等于可用。必须区分：

```text
process alive
upstream connected
authenticated
ready
last error
```

控制台不得只显示 `running=true` 就认为 QQ/微信可用。

`online` 必须由新鲜 heartbeat + upstream connected 推导：

```text
missing file → false
stale heartbeat → false
no TTL → 违规
```

不得用一个永久布尔值表示在线。

### S6.6 外部 transport 必须锁 transport-only（MUST）

QQ transport 只允许运行：

```text
src/adapter-transport.js
```

不得启动 qq-bridge 的旧 agent/presets 入口，形成第二套执行体。  
升级/拉取外部仓库时必须检查当前分支和 start script。

## 7. 失败与降级

### S7.1 不静默回退到另一条执行路径（MUST）

GUI broker 失败时不能自动切到 headless，造成上下文/记忆分叉。  
必须显式失败、记录原因、按配置决定是否重试。

### S7.2 发送失败必须可重试（MUST）

微信 UIA/outbox 失败不能直接丢消息。  
至少：

```text
保留原文
有限次数重试
记录失败原因
```

### S7.3 降级必须有边界（MUST）

例如 foreground fallback：

```text
只在用户空闲时
只临时移动窗口
发完恢复
```

不允许无限重试或永久改窗口状态。

### S7.4 不得把界面预览当正文（MUST）

GUI broker 的 `turnOutline.response` 是 120 字预览。  
读不到完整 assistant 正文时必须报错/重试/丢弃并记录，不能把带省略号的预览发给用户。

### S7.5 入站路径必须唯一（MUST）

同一平台消息只能走一条主路径：

```text
webhook → L1 → GUI broker / 明确的 headless 入口
```

legacy/headless 回落必须显式配置，不得在 GUI 失败时隐式切走，造成 scope 和 prompt 语义分叉。

### S7.6 幂等表必须晚于处理结果（MUST）

不能先 `seen.add` 再调用 GUI broker。  
处理失败且可重试时，必须释放幂等键，否则用户重试会被当成 duplicate。

推荐状态：

```text
received → processing → accepted
failure → release / retryable
offline → explicit terminal
```

## 8. 可观测性

### S8.1 关键状态必须有落盘记录（MUST）

至少包括：

```text
working memory 触发/前后 token
memory correction
outbox 失败/重试
bridge UIA 失败
compaction 失败
```

日志只记诊断字段，不记完整隐私内容。

### S8.2 失败日志必须可定位（MUST）

记录：

```text
时间
组件
session/scope（脱敏）
动作
错误类型
是否是重试
```

## 9. 测试

### S9.1 新能力必须有单测（MUST）

至少覆盖：

```text
正常路径
边界/空输入
失败行为
scope 隔离
```

### S9.2 跨层行为必须有集成测试或可重复脚本（MUST）

例如：

```text
batch → adapter → GUI broker → outbox
compaction → marker → memory-core 不写入
correction → 下一轮 context
```

不能只测纯函数就宣称端到端完成。

## 10. 变更流程

### S10.1 变更前必须查能力清单（MUST）

回答：

```text
已有能力吗？
属于哪一层？
唯一所有者是谁？
写哪些数据？
是否注入 prompt？
失败行为？
```

答不出来先补审计，不写代码。

### S10.2 跨层变更必须写 ADR（MUST）

触发条件：

```text
新增 prompt 注入
新增数据文件
改 scope 规则
改执行路径
改 transport fallback
插件间 monkey patch
```

### S10.3 新代码立即合规，旧代码棘轮收敛（MUST）

```text
新改动：MUST 合规
碰到的旧代码：在改动范围内整改
未触碰：进入 baseline，按风险排期
基线只能缩小，不能新增
```

## 11. 命名约定

推荐：

```text
whale-transport-*
whale-context-*
whale-memory-*
whale-policy-*
whale-control-*
```

名称必须能看出层级或职责。  
不强制立刻重命名旧插件，但新插件必须遵守。

## 12. 变更前 checklist

```text
[ ] 已查 CAPABILITY-MAP
[ ] 已确定层级
[ ] 已确定唯一所有者
[ ] 已列出读取/写入的数据文件
[ ] 已确认不新增 prompt 重复注入
[ ] 已确认 scope 解析走共享 resolver
[ ] 已设计失败/重试/回滚
[ ] 已写单测
[ ] 需要时写了集成测试
[ ] 已更新 CAPABILITY-MAP
[ ] 跨层变更已写 ADR
[ ] 用户要求总结时已更新 HANDOFF
[ ] 严重错位已记入 COLLABORATION
```

## 13. ADR 模板

```text
# ADR-XXXX：标题

日期：
状态：proposed / accepted / superseded

## 背景

## 决定

## 替代方案

## 后果

## 回滚方式
```

## 14. 当前基线

本规范通过评审后，先按以下方式执行：

```text
P0 违规：单独立项，带 characterization tests
P1/P2 违规：进入整改队列
新改动：立即执行
旧代码：触碰时整改
```

不允许用“历史原因”给新违规开例外。

## 15. 协作、总结与上下文交接

配套：[COLLABORATION.md](COLLABORATION.md)

### S15.1 用户要求“总结”也是功能需求（MUST）

不能只在聊天里回一段总结。必须：

```text
1. 区分已完成/未完成
2. 区分已写/已测试/已生效
3. 列出决定、开放问题、下一步唯一动作
4. 写入 docs/architecture/HANDOFF.md
5. 在回复里给文件链接
```

### S15.2 什么时候必须写交接（MUST）

```text
用户说总结/记住/明天再做/继续之前的事
长阶段结束
上下文接近上限
跨层改动完成
发生严重错位
```

### S15.3 上下文丢失后的读取顺序（MUST）

```text
HANDOFF.md
CAPABILITY-MAP.md
STANDARDS.md
COLLABORATION.md
git status / git log
当前服务 PID / 日志
```

不得只依赖聊天摘要继续开发。

### S15.4 回答纪律（MUST）

```text
先回答被问的问题
事实/推断/猜测分开
先标层级再归因
先查已有能力再提议新模块
代码写完 ≠ 已生效
```

### S15.5 错位必须留痕（MUST）

严重错位写入 `COLLABORATION.md` 的错位表，至少包含：

```text
错位
教训
今后约束
```

不得下次再犯同类错误却无记录。

## 16. Session 组织

### S16.1 GUI workspace 用英文标题（MUST）

当前约定：

```text
whale       鲸鲸聊天/群/task
whale-dev   鲸鲸开发/审计/编码
qq-legacy   旧 QQ transport 会话
```

不得使用中文或临时 `untitled` 作为鲸鲸主 workspace。

### S16.2 不移动运行中的 session 文件（MUST）

DSH 的 session 路径与 workspace 绑定。  
分类使用：

```text
workspace/rename
workspace/archiveSession
```

不得手工移动 `.dsh/sessions` 目录来“整理”。

### S16.3 归档前必须确认不活跃（MUST）

```text
不是 runtime.guiSessionId
不在 chat-sessions.json 映射
没有 running
不是 pinned/当前使用
```

归档是隐藏，不是删除；需要时可 `workspace/unarchiveSession`。

### S16.4 task session 不 per-task（SHOULD）

默认一个 owner/scope 一个长期 task session，  
只有上下文污染或预算超限时才轮换。

### S16.5 新主会话必须挂 workspace（MUST）

创建鲸鲸主会话时使用 `workspaceId`，不要只给 `cwd`：  
否则 session 可能出现在 GUI 的“未分组”，而不是 `whale`。

创建后必须验证：

```text
sessionId 在 workspace.sessionIds 中
runtime.guiSessionId 已切换
旧主会话已归档
```

### S16.6 技术 scope 不直接当显示标题（MUST）

session 标题必须是人类可读的：

```text
good: 任务 · 主人私聊
good: 任务 · 群 441722
bad:  task:wechat:u:wxid_...
```

技术 scope 继续保存在 `task-sessions.json` / `chat-sessions.json`，不直接当 title。

## 17. 自我纠错

### S17.1 纠错是 agent 的职责，不是用户的职责（MUST）

agent 发现以下任一情况时，必须**主动**发起纠错，不得等用户指出：

```text
违反 STANDARDS
能力所有者重复
运行时事实与文档不一致
把代码写完误报为已生效
把测试样例/夹具写成架构能力
文档与 CAPABILITY-MAP 冲突
```

### S17.2 发现错位后的第一动作（MUST）

```text
1. 停止同类代码改动
2. 标记当前阶段为 freeze / conformance audit
3. 不继续加新功能
4. 先记录事实，再解释原因
```

禁止用“继续修下一个功能”掩盖上一个错误。

### S17.3 纠错必须留痕（MUST）

写入既有协作记录，不新建碎片文档：

```text
COLLABORATION.md：错位、教训、今后约束
HANDOFF.md：当前真实状态、已写/已测/已加载/已验证
```

涉及跨层变更的，补 ADR；不得只写在聊天里。

### S17.4 纠错必须分类（MUST）

每次纠错至少标记一种类型：

```text
spec_violation       违反规范
runtime_mismatch     源码/文档与运行时不符
wrong_owner          能力或数据有第二个所有者
false_capability     测试夹具被写成能力
stale_process        代码未加载却声称生效
doc_drift            文档与能力清单不同步
test_gap             单测通过但没有集成验证
```

### S17.5 纠错完成的判据（MUST）

纠错不是“解释清楚”就算完成。必须同时满足：

```text
错误已记录
受影响代码已撤回/标 legacy/补 ADR
运行时状态已重新验证
HANDOFF 已更新
后续约束已写入规范
```

缺一项都不能宣布纠错完成。

### S17.6 纠错期间禁止扩张（MUST）

```text
不新增记忆能力
不新增数据文件
不新增 prompt section
不新增跨层依赖
```

除非该改动本身就是纠错所需，且有明确回滚。

### S17.7 不得把纠错做成新的补丁（MUST）

纠错必须处理根因和所有权，不得针对单个样例加特判。  
验收样例只能验证通用能力，不能成为能力本身。

### S17.8 纠错记录保留（MUST）

错误记录不得删除；可以在错误关闭后标记：

```text
open / mitigated / closed
```

历史保留，便于下次不再犯同类错误。

### S17.9 启动、配置与初始化顺序验证（MUST）

以下任一项未验证，不得说“已加载/已生效”：

```text
1. 配置来源
   必须确认运行时实际读取哪个文件/哪个字段；
   不得假设根 config.json 会传给 profile，也不得往 profile 硬塞未支持字段。
2. 初始化顺序
   依赖必须先初始化再使用；禁止 TDZ（careLlm/log/store 等）被测试或重启掩盖。
3. 进程替换
   重启后必须确认端口 owner PID 已变化；旧进程还在 = 新代码未加载。
4. 启动 marker
   关键服务启动必须写一条可检索的 ready 日志（如 slang-ingest-ready）；
   只有 marker 出现才算加载。
5. 全量测试
   改 persona/prompt/插件初始化后，必须跑 npm test，不能只跑定向。
6. 连续失败
   同一问题连续两次修复失败，停止猜改，先查完整链路/配置/日志。
```

检查证据必须写进 HANDOFF；没有证据的“应该可以”按 S17.5 视为未完成。

### S17.10 新增纠错分类

```text
startup_order       初始化顺序/TDZ 导致模块未加载
config_source       运行时配置来源判断错误
stale_process       重启失败但旧进程仍在服务
```

### S17.11 开工闸门（MUST）

涉及鲸鲸记忆、架构、adapter、bridge、人格、验收的任务：

```text
1. 必须先读 INDEX / CURRENT-STATE / STANDARDS / HANDOFF。
2. 记忆任务必须加读 L4-MEMORY 与相关 ADR。
3. 未读完不得给方案、结论或改代码。
4. 回答第一段必须写出本次读到的当前约束；写不出视为没读。
5. 方案必须指明它落在哪一层（episode / fact / digest / scope / audience），
   不得把长期事实入口放到聊天回合或 memory_add。
6. 违反时立即停止当前方案，撤回不符合契约的改动，写 HANDOFF。
```

这不是“背景提醒”；未执行按重大失误处理，不按普通建议处理。

## 18. 当前状态文档

### S18.1 唯一当前状态入口（MUST）

`docs/architecture/CURRENT-STATE.md` 是当前系统与记忆状态的唯一入口。

```text
开始工作前先读它
审计/设计/ADR 只能作为支撑材料
不得再新建第二份“当前架构”文档
```

### S18.2 必须持续更新（MUST）

发生以下变化后，必须更新 `CURRENT-STATE.md`：

```text
新增/删除 memory 插件
新增/删除数据文件
改 prompt 注入
改 scope / session kind
改 worker / cursor
改 Hermes 开关
重启 GUI/服务并改变实际加载状态
完成历史回填
```

### S18.3 状态必须分级（MUST）

更新时不能只写“完成”：

```text
已写
已测试
已提交
已加载
已验证
```

缺哪一级就明确写缺哪一级。

### S18.4 文档漂移也是违规（MUST）

如果 `CURRENT-STATE.md` 与源码/运行时不一致，必须：

```text
先修文档
再继续功能
```

不得在过期文档上继续做架构判断。

## 19. 开工与纠错流程

### S19.1 开工必须先读入口（MUST）

任何新会话、上下文丢失、跨天继续、或开始记忆/架构任务前：

```text
1. INDEX.md
2. CURRENT-STATE.md
3. STANDARDS.md
4. HANDOFF.md
```

不要求用户提醒。  
只读聊天摘要就继续，视为流程违规。

### S19.2 发现错位必须主动纠错（MUST）

按 S17：

```text
freeze
记录
更新 HANDOFF
撤回/legacy/ADR
重新验证
```

纠错不是用户职责，也不是额外任务，是开发流程的一部分。

### S19.3 开发前必须过规范 checklist（MUST）

任何跨层改动开始前，至少回答：

```text
对应哪个能力
唯一所有者是谁
写哪个数据
prompt 是否受影响
scope/session kind
失败/回滚
集成验证
```

答不出来，不许开始改代码。

## 20. 讨论模式与决策授权

### S20.1 用户说“讨论”就只讨论（MUST）

以下任一表述：

```text
讨论一下
先讨论
不要改
先别动手
我不信任你的决策
```

进入讨论模式。

讨论模式允许：

```text
分析
方案对比
风险
推荐
问题澄清
```

禁止：

```text
写代码
改文件
先做再解释
把推荐当成已批准
```

### S20.2 决策权归用户（MUST）

agent 可以推荐，但不能替用户做产品/架构决策。  
必须给出：

```text
选项
代价
推荐
需要用户确认的问题
```

用户明确确认前，不得进入实现。

### S20.3 禁止许愿式开发（MUST）

禁止：

```text
“我觉得这样更好” → 直接实现
“先做出来再看” → 制造不可逆改动
“顺手加一个” → 扩大范围
```

每个功能必须能回答：

```text
解决什么问题
用户是否需要
终态契约是什么
失败如何回滚
```

“最小可验证改动”只能作为提交/回滚单元，不能作为设计目标或最终交付标准。  
不得用“先最小改一版”跳过终态、迁移、恢复和观测设计。

### S20.4 重复强调升级为长期规则（MUST）

用户重复强调同一协作要求时，不得当成一次性提醒。

必须：

```text
写进 COLLABORATION / STANDARDS
更新 HANDOFF
后续按规则执行
```

只在聊天里答应，不算执行。

### S20.5 讨论输出必须可决策（MUST）

讨论回复至少包含：

```text
现状/事实
可选方案
方案代价
推荐及理由
待用户确认项
```

不能只给一个“我觉得可以”的结论。

### S20.6 重大选择先 ADR（MUST）

涉及以下变化，先写 ADR，用户确认后再实现：

```text
profile 拆分
工具集/权限模型
数据所有权
prompt 注入边界
跨进程/跨服务架构
```

没有 ADR 和用户确认，不得动手。

### S20.7 协作要求必须主动文档化（MUST）

用户提出协作方式、决策权、开发禁忌、文档要求时：

```text
当场判断应写入哪个文档
写入 COLLABORATION / STANDARDS / HANDOFF / INDEX
更新当前交接
```

禁止：

```text
只在聊天里答应
等用户指出“你没写进文档”
等重复强调后才补
```

“主动文档化”不是用户提醒后的补救，是 agent 的职责。  
违反按 S17 记录并纠错。

### S20.8 长期完整方案优先（MUST）

默认选择**最完善、可长期运行、重启可恢复**的方案，而不是最小可行/MVP。  
为了正确实施，允许停止/重启/迁移现有服务；但必须先备份并记录恢复点。

必须同时具备：

```text
终态契约（输入/输出/状态/所有权）
数据迁移/兼容（旧数据、旧配置、旧行为）
回滚路径（不需要人工猜）
可观测性（日志/健康检查/失败计数）
重启/断网/迁移后的自恢复
测试与文档同步
```

可以分期实现，但每一期都必须有明确的终态和可验证里程碑；  
禁止只接生产者不接消费者、半接线占位、临时旁路长期化。

检查：设计/计划必须写出上述六项；review 遇到“只完成最小链路”的方案退回。  
违反按 S17 自我纠错。

## 21. 工具注册与限制

### S21.1 每个工具必须有 output（MUST）

通过 `tools.register()` 注册的工具必须声明：

```text
output.schema
output.render
```

缺任一字段会直接抛错，并且会中断后续工具注册。  
测试必须断言所有注册工具的 output。

### S21.2 allowlist 只能写 global tools（MUST）

`tools.restrict({ allow })` 的名字必须全部是 global tool。

```text
scoped tool 不能写进 global allowlist
否则 restrict 整体抛错，等于没有限制
```

scoped tools（如 memory_*、bili_watch）会自动保留，不需要写进 allowlist。

### S21.3 工具限制必须有集成测试（MUST）

至少验证：

```text
chat session 被限制
普通 agent 不被限制
Hermes global tools 消失
scoped memory tools 保留
restrict 失败有日志
```

### S21.4 测试不得写生产数据（MUST）

测试中的日志、缓存、状态必须使用临时目录或注入路径。  
禁止测试直接写：

```text
data/whale-guard.log
data/memories.json
data/session-kinds.json
```

### S21.5 在线验证必须查目标 session（MUST）

验证 chat 工具限制时，必须确认：

```text
session id
cwd/kind
最新 request/header
```

不能用普通 agent session 的结果推断鲸鲸 session。

### S21.6 故障复盘必须主动写（MUST）

出现以下任一情况，必须主动写复盘：

```text
在线验证失败
修复引入新错误
测试通过但线上不生效
用户指出流程问题
```

复盘至少包含：

```text
现象
根因
过程错误
修复
验证
预防规则
```

## 22. 自发现与不复发

### S22.1 错误必须自发现（MUST）

每次改动后 agent 必须主动检查：

```text
测试
日志
在线目标 session
文档同步
同类错误历史
```

不得等用户指出。

### S22.2 错误必须自改正（MUST）

发现错误后：

```text
停止扩散
记录根因
修复
加回归测试/规范
在线验证
更新 CURRENT/HANDOFF
```

### S22.3 每个修复必须有防复发措施（MUST）

至少一种：

```text
回归测试
allowlist/denylist 校验
启动时断言
规范条款
在线验收脚本
```

只改代码、不加防复发措施，不算修完。

### S22.4 同类错误第二次出现必须停下（MUST）

同一类错误重复出现时：

```text
停止继续打补丁
做系统审计
找共同根因
补规范/测试
```

不得用第三次补丁掩盖。

### S22.5 已知残余不得静默保留（MUST）

不能立即修的残余必须：

```text
写进 CURRENT/HANDOFF
说明影响
说明何时修
```

要么修，要么明确接受，不能假装没有。

### S22.6 用户提醒不是发现渠道（MUST）

用户指出问题只是最后兜底。  
agent 的职责是在用户指出之前发现、修复、记录、防复发。

### S22.7 完成声明必须可验证（MUST）

任何“完成/清理完成/修复完成”的声明必须附带证据：

```text
测试结果
moved/kept/skipped 清单
在线目标 session header
文件/目录现状
```

禁止只凭“我已经做了”就宣布完成。  
用户查看后仍发现原范围未完成，视为完成声明失实，按 S17 纠错。

### S22.8 文档留痕是完成条件（MUST）

发生错位、失败、用户纠正后：

```text
写 COLLABORATION
更新 HANDOFF/CURRENT
```

是任务的**完成条件**，不是可选的收尾。  
只发聊天回复、只口头认错，不算纠错完成。

禁止顺序：

```text
先回复“我错了/我记住了”
然后等用户再提醒才写文档
```

正确顺序：

```text
发现错位
→ 写文档
→ 再回复
```

## 23. 目录与生成物卫生

### S23.1 仓库不是垃圾场（MUST）

以下内容不得长期留在仓库根目录：

```text
*.bak-*
*.before-*
*-current.*.json
临时探针脚本
一次性 patch JSON
旧评测目录
旧截图/日志
空目录
__pycache__
```

生成物必须进入：

```text
data/           运行数据（gitignored）
_archive/       历史归档（仓库外或明确 gitignore）
tests/fixtures  测试夹具
```

### S23.2 清理先归档（MUST）

不确定是否还需要的东西：

```text
先移动到 _archive/YYYY-MM-DD/
不直接删除
生成 MANIFEST，记录原路径/大小/原因
```

只有以下可以直删：

```text
空目录
__pycache__
确认无引用的旧日志
确认无引用的缓存
```

### S23.3 备份保留窗口（SHOULD）

```text
backups/：保留最近 7 天
更早：按天保留最后 1 份
config.json.bak-*：保留最近 3 份
生成的 *.json 报告：保留最近 1 份
```

超出窗口的移到 `_archive/`，不直接删。

### S23.4 清理必须可验证（MUST）

清理后必须：

```text
跑测试
检查启动脚本/关键路径未被移动
生成 MANIFEST
更新 HANDOFF
```

不得在清理后不验证就结束。

### S23.5 定期清理（SHOULD）

每次大功能完成或目录明显变乱时：

```text
盘点顶层目录
找旧备份/生成物/空目录
按 S23.2 归档
更新文档
```

不要等用户指出“太乱”。

### S23.6 活跃文件被占用不得强杀（MUST）

运行中的 bridge/adapter 可能占用日志或目录。  
清理时：

```text
尝试移动
失败则记录 SKIPPED-LOCKED
不杀进程、不强制截断
在 MANIFEST/HANDOFF 说明
下次重启后再清
```

“已清理”必须区分：

```text
已归档
已删除
锁定未清
```

### S23.7 清理完成声明必须带清单（MUST）

清理完成报告至少包含：

```text
moved：数量/大小/归档目标
kept：保留策略
skipped：锁定/失败项
清理后目标目录列表
测试/启动路径验证
```

不能只报父目录，也不能把“移动了几个明显文件”写成“仓库已清理”。  
清理范围包含 `whale_gril` 时，必须单独报告 `whale_gril` 的结果。

### S23.8 归档目录必须统一（MUST）

所有归档统一放在：

```text
_archive/YYYY-MM-DD/
  MANIFEST.md          最终清单
  MANIFEST-raw.md      原始移动日志（可选）
  chat/                父目录归档
    loose/
    backups/
    seeeval/
    archify/
    purge-backup/
    wechatauto-logs/
  whale_gril/          仓库归档
    src-dead/
    config-backups/
    data-snapshots/
    logs/
    docs-generated/
    legacy-dirs/
    tools/
```

禁止再出现：

```text
parent/
repo-cleanup/
config-backups 和 repo-cleanup/config-backups 两份
data-backups 和 data-snapshots 两份
```

同类归档必须合并到同一目录。



## 24. 文档生命周期

### S24.1 一份事实只放一处（MUST）

当前事实只放：

```text
CURRENT-STATE.md
MEMORY-ROADMAP.md
CAPABILITY-MAP.md
HANDOFF.md
STANDARDS.md / L*.md
```

历史、失败时间线、一次性调查只进 `audits/`。  
不得把历史过程追加进 CURRENT。

### S24.2 新增文档必须有替代关系（MUST）

新建文档前先回答：

```text
它替代哪份文档？
还是现有文档的哪一节？
不新建会缺什么？
```

不能替代现有文档、也不是 ADR/audit 的，不新建。  
同类信息不得同时出现在两份 ACTIVE 文档。

### S24.3 过期文档必须归档（MUST）

文档满足任一条件即归档：

```text
标题含“当前”但内容落后于 CURRENT
计划已执行完
审计结论已被后续验证取代
生成物已过期
入口已移除
```

归档目标：

```text
_archive/YYYY-MM-DD/docs/
```

同时：

```text
从 INDEX 权威表移除
更新引用链接
MANIFEST 记录原路径/原因
不直接删除，保留 git 历史
```

### S24.4 文档清理也是完成条件（MUST）

每次大改后检查：

```text
CURRENT 是否仍有历史段落
是否有两份文档讲同一件事
是否有 SUPERSEDED 文档仍被链接
是否有生成物/大 HTML 留在 docs
```

不清理就结束，按 S18/S22.8 视为未完成。

### S24.5 audits 不可改写（MUST）

`audits/` 是证据：

```text
不改旧结论
只能追加新审计
被取代时在 README 标 SUPERSEDED
```


### S24.6 低风险高确定性修正可一次完成（SHOULD）

当一批文档问题同时满足：

```text
不改变运行代码/数据
事实可当场核验
不依赖其他未完成改动
有统一检查命令
```

不要拆成“先 A 后 B”的顺序任务。  
一次修完，统一跑链接/关键词/测试检查，再一起提交。

适用：

```text
过期端口、状态、session id
错误锚点、断链
旧文档归档
两份文档的重复状态
```

不适用：

```text
涉及运行行为变化
需要真实账号/进程验证
依赖用户决策
```

## 25. 主体与身份绑定

### S25.1 鲸鲸是一个统一主体（MUST）

鲸鲸是跨微信、QQ、GUI、headless 的**同一个主体**。

```text
persona   一份
长期记忆  共享同一主体
关系      跨平台连续
平台账号  只是不同通道
```

禁止把不同平台实现成互不相干的人格或记忆孤岛。

### S25.2 稳定 ID 与显示名分离（MUST）

身份的主键是：

```text
platform + platform_user_id
```

昵称、群名片、备注名只是**可变显示名**，不能作为主键。

```text
wxid / openid / QQ 号 / 用户 ID  = 稳定
Astronaut. / 主人 / 昵称         = 可变
```

昵称改变不得导致主人或群友“失忆”。

### S25.3 禁止在 prompt/代码里写死名字（MUST）

禁止：

```text
在 prompt 里硬编码“Astronaut. 是主人”
在代码里 if nickname == 'Astronaut.'
用显示名判断 owner / 权限
```

必须：

```text
按稳定 ID 解析 personId
按 personId 解析关系（owner / friend / group member）
把关系作为 L2 上下文注入
显示名只用于展示
```

### S25.4 身份注册表必须可配置（MUST）

身份绑定放在配置/数据中，而不是代码中：

```json
{
  "identity": {
    "subject": "whale",
    "owner": {
      "personId": "person_master",
      "bindings": [
        {
          "platform": "wechat",
          "userId": "wxid_xxx",
          "aliases": ["Astronaut.", "主人"]
        },
        {
          "platform": "qq",
          "userId": "123456",
          "aliases": ["主人"]
        }
      ]
    }
  }
}
```

要求：

```text
同一个 personId 可以有多个平台 binding
同一个 binding 可以有多个 alias
改昵称 = 改 alias，不改 personId
未知 ID 不得猜成 owner
旧配置 persona.master.names/wxids 视为 binding 的兼容输入
```

### S25.5 跨平台身份映射（MUST）

同一个人跨平台时必须能映射到同一个 `personId`。

```text
微信 wxid_xxx ─┐
               ├─ personId=person_master
QQ 123456 ─────┘
```

映射失败时：

```text
按平台匿名用户处理
不得因为同名就认定同一个人
不得因为同一个人就自动跨 platform 授权
```

权限仍按平台配置单独授予。

### S25.6 记忆按 personId 关联（SHOULD）

fact 应同时保存：

```text
personId        稳定主体
displayName     当时显示名（快照）
platform        来源平台
scope           隐私/会话边界
```

昵称变化时：

```text
按 personId 找到旧事实
更新 displayName 快照或保留 alias
不复制一份“新用户”记忆
```

### S25.7 验收（MUST）

任何身份相关实现必须验证：

```text
1. 改昵称后仍认得同一个人
2. 微信/QQ 同 personId 可关联
3. 群聊里 owner 能按稳定 ID 被识别
4. 未知昵称不会被误判成 owner
5. prompt 里没有写死用户名
6. 删除 alias 不会删除 personId
```

### S25.8 与群聊上下文的关系

群聊中的“谁在说话、谁是主人、@ 的是谁”属于 **L2 身份解析**，不属于 L4 记忆召回。

```text
L4 只提供事实
L2 负责把 personId → 关系 → prompt
```

禁止要求模型从群昵称猜主人。  
群聊 prompt 必须由身份注册表解析后注入关系，而不是硬编码某个昵称。

