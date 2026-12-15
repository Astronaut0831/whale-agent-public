# 协作与上下文交接规范

日期：2026-11-17  
状态：ACTIVE  
配套：[CAPABILITY-MAP.md](CAPABILITY-MAP.md) · [STANDARDS.md](STANDARDS.md) · [HANDOFF.md](HANDOFF.md)

## 1. 为什么需要它

这个项目的上下文很长，而模型上下文有限。  
更危险的不是“忘掉细节”，而是：

```text
把不同层混在一起
把已有能力当成没有
把代码写完当成已经生效
把修复建立在猜测上
```

所以协作规范不是礼貌条款，是防止严重错位的工程约束。

## 1.5 讨论模式与决策授权（最高优先级）

用户说“讨论”“先讨论”“不要改”“我不信任你的决策”时，进入讨论模式。

讨论模式下：

```text
只做分析、方案、权衡、风险
不写代码
不改文件
不先做再解释
不把“我建议”当成“已决定”
```

必须把决策点交回用户：

```text
选项 A / B / C
各自代价
推荐及理由
需要用户确认的关键问题
```

用户确认前，不得进入实现。  
用户重复强调同一协作要求，视为**长期规则**，不是一次性提醒。  
违反时按 S17 自我纠错并更新本文档。

## 2. 回答纪律

### C1. 先回答被问的问题（MUST）

用户问“为什么 X”时，先给直接回答，再展开。  
不要用长篇架构说明替代一个“是/不是/暂时不知道”。

### C2. 事实、推断、猜测必须分开（MUST）

- 事实：日志、源码、PID、测试结果、git 状态
- 推断：基于事实的解释
- 猜测：尚未验证的假设

猜测不能写成结论。  
不确定时先做只读验证，不要用“应该”推进。

### C3. 不要跨层归因（MUST）

典型错误：

```text
把 wechatauto 的 UIA 抢鼠标归因到 gui-broker
把 QQ 的 SnowLuma transport 当成 agent
把 DSH compaction 的 summary output 当成上下文预算
```

先问“这是哪一层”，再问“哪个组件”。

### C4. 不要先造新模块（MUST）

提出新实现前，先查：

```text
CAPABILITY-MAP
现有 plugin
现有 data 文件
现有测试
```

已有 `salienceBoost`、`digest`、`salientForReplay` 时，不得另写近似 scorer。

### C5. 代码写完 ≠ 已生效（MUST）

必须分开报告：

```text
已写
已测试
已提交
已加载到进程
端到端已验证
```

进程加载要看 PID/启动时间/profile mtime/日志，不靠“应该重启了”。

### C6. 失败先找根因（MUST）

按顺序：

```text
日志/错误 -> 复现 -> 最近变更 -> 边界证据 -> 修复 -> 验证
```

不在没有根因时连改多处。

### C7. 发现错位必须主动自我纠错（MUST）

不要求用户先指出。  
发现违反 STANDARDS、双所有者、运行时与文档不符、误报已生效时：

```text
立即 freeze
写 COLLABORATION 错位表
更新 HANDOFF
撤回 / 标 legacy / 补 ADR
重新做运行时验证
```

纠错期间禁止扩张新功能。  
完整流程见 [STANDARDS.md](STANDARDS.md) S17。

### C8. 开工前必须主动读文档入口（MUST）

任何新会话、上下文丢失、跨天继续、或开始记忆/架构相关任务前，agent 必须主动读：

```text
1. docs/architecture/INDEX.md
2. docs/architecture/CURRENT-STATE.md
3. docs/architecture/STANDARDS.md
4. docs/architecture/HANDOFF.md
```

要求：

```text
不需要用户提醒
不能只读聊天摘要
发现文档冲突先停下纠错
读完再提方案/改代码
```

跳过入口直接改代码，视为流程违规，按 S17 自我纠错。

### C9. 协作要求必须主动文档化（MUST）

用户提出以下内容时：

```text
协作方式
决策权归属
开发禁忌
文档要求
规范要求
验证要求
```

agent 必须**当场**判断并写入相应文档：

```text
COLLABORATION.md  协作/决策/纠错
STANDARDS.md      强制规则
HANDOFF.md        当前阶段约束
INDEX.md          开工入口
```

不能：

```text
只在聊天里答应
等用户指出“你没写进文档”
等重复强调后才补
```

发现自己的承诺只停留在聊天里，本身就是 S17 错位，必须立即补文档并记录。

### C10. 错误必须自发现、自改正、防复发（MUST）

不等用户指出。每次改动后主动检查：

```text
测试是否暴露问题
日志是否显示失败
在线目标 session 是否正确
文档是否同步
同样的错误是否出现过
```

发现错误后：

```text
停止
记录根因
修复
加回归测试/规范
在线验证
```

同一类错误第二次出现时，必须停下做系统审计，不能继续打补丁。  
已知残余不能静默保留：要么修，要么明确记录并接受。

### C11. 先留痕，再结束回复（MUST）

任何准备包含以下词的回复前：

```text
完成
修复
清理完
已验证
已生效
```

必须先过闸门：

```text
1. 这次是否发生错位/失败/用户纠正？
2. 是否已写入 COLLABORATION？
3. 是否已更新 HANDOFF/CURRENT？
4. 是否有证据（测试/清单/在线 header）？
```

任一为否：

```text
不得发送“完成”结论
先写文档，再回复
```

聊天里的“我错了/我记住了”不算纠错，也不算留痕。  
只在聊天里承认、文档没更新，视为未纠错。

### C12. 长期完整方案优先于最小改动（MUST）

用户明确要求：默认目标不是“最小可行/MVP”，而是**最完善、可长期运行、可在重启后恢复**的方案。

允许为了让正确架构生效而停止、重启或迁移现有服务；不得用“先最小改一版”替代完整设计。

```text
“最小可验证改动”只能当提交/回滚单元，不是最终交付目标
禁止只接生产者不接消费者、留下半接线/占位开关/临时旁路
必须写清：终态契约、数据迁移、回滚路径、可观测性、重启恢复、测试与文档
可以分期，但每期必须有明确终态，不得把“先能用”当默认
停服/切换前必须备份，并在 HANDOFF 写恢复点
```

设计和 review 的检查问题：

```text
这个方案的长期运行终态是什么
重启/断网/迁移后是否自恢复
旧数据/旧行为如何兼容或迁移
失败时如何回滚，不需要人工猜
有没有只写了一半的链路
```

违反本条按 S17 自我纠错；不能把“范围小”当成跳过迁移和恢复验证的理由。

## 3. 已发生的严重错位

| 错位 | 教训 | 今后约束 |
|---|---|---|
| 未完整读 HANDOFF / L4-MEMORY / 相关 ADR 就继续改代码 | S17.11 开工闸门是硬门禁，不是背景提醒 | 每次记忆/架构任务先读完五份+记忆两份；未读完只做只读调查，不写代码 |
| 全量测试出现 43 fail、复跑又全绿 | 测试子进程继承了 live `WHALE_WECHAT_INBOUND_TOKEN`，adapter 测试用生产 token 认证 401 | test runner 必须剥离 live secrets；已修复并连跑验证 |
| 把 `gui-broker` 和微信 UIA 混为一谈 | transport 与 execution 是两层 | 先标层级再归因 |
| 提出新的显著性评分，忘记已有 `salienceBoost`/`digest` | 能力不可发现会重复造轮子 | 先查 CAPABILITY-MAP |
| 把 `compaction.maxTokens` 当上下文预算 | DSH 参数语义必须查源码 | 参数先验证再给配置 |
| 静态 summary 返回字符串，导致 surface 出现字符数组 | 契约测试必须覆盖真实消费方 | 新 summary 必须跑集成测试 |
| 认为“QQ 是 SnowLuma 的 agent 实现” | SnowLuma 只是 transport | 区分协议网关和执行体 |
| 微信没回复先怀疑记忆 | 实际是 UIA/bridge 入口失败 | 先查 ingress → adapter → GUI |
| 关闭 foregroundFallback 后仍期待自动回退 | 用户意图和配置必须同步 | 降级策略显式记录 |
| 手动恢复微信窗口后没再最小化，却判断插件没恢复 | 观察前先确认前置状态 | 状态判断要记录 before/after |
| 等用户提醒才读 INDEX / CURRENT-STATE | 文档入口必须自己走 | 每次开工先读入口，违反按 S17 纠错 |
| 反复问“要不要继续”，没有直接回答/推进 | 目标轮次不等于用户对话 | 用户问什么就先答什么 |
| 目标 paused 却继续假装有自动轮次 | 工具状态必须如实报告 | 区分“任务继续”和“goal active” |
| 换主会话后只确认 GUI 回复，没验证 outbox/bridge | GUI 生成不等于微信收到 | 按 SESSION-ORGANIZATION 的 7 步验证 |
| 没盘点运行时插件，漏掉 Hermes 与 whale 两套 memory | 同名工具不等于同一存储 | 改动前先列实际 tools + prompt sections |
| 把 KFC 验收样例写成“定向回填能力” | 测试夹具不是架构能力 | 能力清单只写通用能力，验收样例单独写 |
| 架构规范已存在，却先改代码再补审计 | 规范不是交付物，是门禁 | 变更前逐条回答 STANDARDS checklist |
| 旧 GUI 未重启就继续叠加 fact/self/Hermes 改动 | 代码写完 ≠ 已加载 ≠ 已验证 | 每次跨层改动后先验证进程和实际 tools |
| 文档越写越碎，CAPABILITY-MAP 失去唯一入口 | 审计、设计、迁移记录混在一起 | 新文档必须挂到 CAPABILITY-MAP；禁止碎片化 |
| 生产抽取 prompt 里直接写 KFC 具体样例 | 验收样例会污染生产行为 | prompt 只能放抽象结构，禁止具体人名/事件 |
| `factCore` 先 listFacts 后 setDataDir | 数据目录顺序错误会在迁移/测试中读错库 | 访问数据前先设定 dataDir，并用临时目录测试 |
| `digest.writeFacts=false` 后仍做 dedupe/prune | 关闭写入不等于停止修改 | digest-only 模式不得 mutate fact；卫生逻辑归 consolidation |
| episode 观察 fire-and-forget + 截断 | “有代码”不等于“有可靠数据” | 采集必须有持久化/重试/队列，失败不能只打日志 |
| 文档说 digest 未注入 / scope 分散，源码已变 | 文档不核验就会过期 | 改文档前先对源码，CURRENT-STATE 以核验为准 |
| 用普通 agent session 验证鲸鲸 guard | 普通 agent 本来就应该有 Hermes | 验证前先确认 session 的 cwd/kind，只对目标 scope 下结论 |
| 用户多次要求“讨论”，agent 只在聊天里答应，没写进规范 | 口头承诺不是约束 | 用户层面的协作要求必须写进 COLLABORATION/STANDARDS |
| 在“讨论”语境下继续给实现方案/准备动手 | 讨论不是开发的开始 | 讨论模式只给选项/权衡，等用户确认 |
| 用户指出“你没写进文档”后才补协作规则 | 主动文档化本身就是职责 | 用户提出协作要求时当场写入，不等提醒 |
| `memory_add_self` 缺 output 导致注册中断 | 工具注册不是纯声明，缺字段会抛错 | 新工具必须有 output schema/render，注册顺序要测 |
| guard 用 `agent.session.cwd` 判断 chat session | cwd 是 metadata，不是可靠分类器 | 用 isChatSession/session-kind，不用 cwd 猜 |
| global allowlist 写了 scoped tool `bili_watch` | restrict 名字必须全部是 global，否则整条限制失效 | 先确认 tool 是 global/scoped，再写 allowlist |
| guard 单测写生产 `data/whale-guard.log` | 测试读代码路径不等于可以写生产 data | 测试日志必须走临时目录或注入路径（已修：config.guardLogFile） |
| memory 工具单测只记录 register 调用，没验证 output | mock 不模拟真实注册契约 | register 后必须断言 output/schema/render |
| 声称清理了 `whale_gril`，实际只清父目录和少量备份 | 父目录清理 ≠ 仓库清理 | 清理声明必须列出 moved/kept/skipped |
| 没核对残留就宣布“清理完成” | 口头完成不是证据 | 完成声明必须有清单/测试/在线证据 |

## 3.1 2026-11-17 鲸鲸 chat 工具注入事件复盘

状态：closed（在线验证通过，subagent 经用户确认保留）

### 现象

```text
鲸鲸 chat 每轮 49 个工具 / 58,560 字符 schema
单轮 input 23,878，成本约 2.5 分
Hermes 与 whale 两套 memory 同时出现
memory_add_self / memory_correct 缺失
```

### 根因

```text
1. 鲸鲸 chat 与普通 agent 共用 web profile，默认拿全工具
2. guard 用 agent.session.cwd 分类，cwd 不可靠
3. memory_add_self 缺 output，tools.register 抛错，correct 被中断
4. global allowlist 误写 scoped tool bili_watch，restrict 整体抛错
5. 测试没有覆盖真实 register 契约和 restrict 名字域
```

### 过程错误

```text
先改代码再补规范
先看普通 agent session 误判 guard 失败
测试写生产 data/whale-guard.log（已修：临时路径）
allowlist 没先确认 global/scoped
```

### 修复

```text
memory_add_self 补 output
guard 改用 isChatSession
global allowlist 只留 web_search/web_fetch/present/read_image
scoped memory_* / bili_watch 保留
subagent 保留（方案 A）
```

### 验证

```text
鲸鲸 tools 49/51 → 10
Hermes memory tools 消失
system prompt MEMORY/USER PROFILE 消失
普通 agent 仍 48 个工具
tool schema 58,560 → 5,114 字符
全量测试 135/135（当时；当前 141/141）
```

### 预防

见 S21：工具注册/限制必须验证 output、global/scoped、测试隔离和在线目标 session。

## 3.2 2026-11-17 清理误报事件复盘

状态：已纠正，过程错误留档

### 现象

```text
第一次清理后宣布“工作区清理完成”
用户查看 whale_gril 发现：
  3 个 config.json.bak-*
  8 个 data .bak/.before
  11/2–11/9 旧日志
  仓库内 archive/
  仓库内 wechatauto_logs/
  data/bridge-hang.log 约 147 MB
```

### 根因

```text
把父目录清理当成仓库清理
只移动了少量最明显的备份，没有逐类核对
没有生成 moved/kept/skipped 清单就宣布完成
```

### 过程错误

```text
声明超出实际完成范围
用户指出后才补第二轮
第一次没有记录锁定项
误报后的第一次复盘只在聊天里，用户再次指出才写文档
```

### 修复

```text
第二轮：归档 28 项 / 4.7 MB
第三轮：归档 6 个 24h 旧日志
config/data 快照/archive/旧日志全部归档
锁定项记录为 SKIPPED-LOCKED
```

### 验证

```text
npm test 135/135（当时；当前 141/141）
启动路径/关键数据未移动
锁定项写入 MANIFEST/HANDOFF
```

### 预防

```text
S23.7 完成声明必须附 moved/kept/skipped
S22.7 完成声明必须可验证
清理后必须重新列一次目标目录
```

## 4. 什么时候必须写交接

触发条件：

```text
用户说“总结一下”
用户说“记住”“明天再做”“继续之前的事”
准备结束一个长阶段
上下文明显接近上限
完成一次跨层改动
发生一次严重错位
```

“用户要求总结”本身也是任务，不是随口回答。  
必须把总结写入仓库文件，而不是只留在聊天里。

## 5. 交接必须包含什么

写入 `docs/architecture/HANDOFF.md`，固定结构：

```text
日期/时间
当前目标/阶段
已完成且已验证
已写但未生效
已测试但未端到端
关键决定及理由
未解决问题
当前进程/服务状态
相关文件
下一步唯一动作
本次错位/风险
```

要求：

```text
区分事实与推断
不写账号、token、完整隐私内容
不把“代码已写”写成“已完成”
不把“测试通过”写成“功能已验证”
```

## 6. 新会话/上下文丢失后的读取顺序

```text
1. HANDOFF.md
2. CAPABILITY-MAP.md
3. STANDARDS.md
4. git status / git log
5. 当前服务 PID / 日志
6. 才允许提方案或改代码
```

不能只读聊天摘要就继续，因为摘要可能已经过期。

## 7. 交接更新规则

```text
不是追加日记，而是覆盖当前快照
历史决定放 ADR 或 git commit
下一次交接只保留仍然有效的状态
过期信息明确标 stale 或删除
```

## 8. 对“总结”的硬要求

当用户要求总结时，必须：

```text
1. 先列当前事实
2. 再列已完成/未完成
3. 再列决定和未决问题
4. 再列下一步唯一动作
5. 写入 HANDOFF.md
6. 在回复里给文件链接
```

不能只给一段聊天总结就结束。
