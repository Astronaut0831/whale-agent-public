# 记忆源码差距清单（临时）

日期：2026-11-27  
状态：TEMP / WORKING  
删除条件：本文列出的目标全部完成并验收后，删除本文件。

> 本文只按源码与当前 `config.json` 运行时值整理，不引用架构文档结论。
>
> 已完成：E3 删除写 tombstone + 历史回填；D1 correction 保留 subject/audience；D3 强纠正自动 apply / 弱纠正 pending + tombstone + oldText + digest 过滤；live 已验证（2026-11-28）。其余项未完成。

## 0. 最应该先改的五项

### 1. D1 correction 真实链路

> 状态：已修（2026-11-27）。旧 fact superseded，新 fact 继承旧 subjectId/audience，corrections 落盘；memory-server 测试 9/9。

```text
源码现状：
  memories.correct() 只 supersede 当前 scope 中匹配 oldHint 的 active fact
  memory-server /correct 会写 memory-corrections.json
  memory_correct 工具已接 /correct

缺口：
  corrections 实际没有数据
  没有验证“旧 fact superseded → 新 fact 可召回”
  没有跨 scope 全局纠正

验收：
  构造旧 fact
  → memory_correct(old_hint)
  → 旧 fact state=superseded
  → 新 fact active 且可召回
  → memory-corrections.json 有记录
```

### 2. E3 + D3 删除/纠正后旧值不复活

> 状态：E3 已修（removeAt/removeByText 写 tombstone；历史 46 条 deleted fact 已回填 master tombstone）。D3 未完成。

```text
源码现状：
  removeAt() 只把 state 改成 deleted
  addMany() 只过滤 tombstones.filter()
  removeAt/removeByText 不会写 tombstone
  fact pass 重新处理 episode 时可能再次写入

缺口：
  删除不可靠；旧事实可被重新抽取
  纠正只对当前 scope，旧 surface 可能在别处继续存在

验收：
  删除一条 fact
  → tombstones 有对应记录
  → 同一 episode 重跑 fact pass 不再写回
  → 纠正后下一轮 prompt 不再出现旧值
```

### 3. G4 语义冲突判定

```text
源码现状：
  shouldSupersede() 只在“同 subject + 数字不同 + 关键词相似”时 supersede
  mergeVerdict() 遇到 negation/number 差异直接拒绝合并

缺口：
  “旧：在准备线代考试 / 新：已经考完线代”这类语义冲突
  不会自动 supersede，也不会进入待审
  新旧事实可以同时 active

验收：
  两条同 subject、不同阶段的事实
  → 新事实写入时判定 supersede / needs_review
  → 不出现两条同时被召回
```

### 4. E2 干扰抑制

```text
源码现状：
  nearDuplicate + recallPenalty/bumpPenalty
  只处理近重复

缺口：
  相似但不同的事实会一起顶到 topK
  没有竞争抑制/模式分离

验收：
  构造相似但不同的事实
  召回时只保留最相关一条，或显著降权另一条
```

### 5. B3 多轮 query

```text
源码现状：
  whale-system-context 的 lastUserRaw/cleanRecallQuery
  只取最后一条 user 消息

缺口：
  多轮指代、上下文省略时召回不到
  例如“那本书呢”没有把上文主题带进 query

验收：
  两轮对话
  → 第二轮省略主语
  → 自动召回仍能命中上轮主题
```

## 1. 编码与提取

| ID | 源码现状 | 缺口 | 验收 |
|---|---|---|---|
| A1 | `whale-memory-core` 用 `createEpisodeSpool`，落盘/重试/dead-letter | 缺真实断网/重启验证 | 注入超时，episode 不丢 |
| A2 | `/observe` 写 `episode-raw` 全文，索引 2000 字预览；`readEpisodes` hydrate | 索引仍预览 | 长消息全文可追溯 |
| A3 | `addMany` 有 provenance/evidence/quoteSpan/msgIds/sourceStatus | 旧 fact 缺来源 | 每条 fact 可回溯 |
| A4 | `factCore` 写 context，`contextOf` 软加分 | 非硬过滤 | chat_type/参与者可影响召回 |
| A5 | `encodeSalience` 写 salience.parts | 旧 fact 不重算 | 情绪/承诺/自我相关权重可测 |
| B1 | `fetchAutoRecall` 接 `/recall`，topK=3 注入 `whale:auto-facts` | 需 live 确认 | 真实 prompt 出现相关 fact |
| B2 | `scoreItem` 混合评分 | 权重经验值 | hit@3/误召回率 |
| B3 | 只取最后一条 user 消息 | 多轮指代 | 省略主语仍可召回 |
| B4 | `dueForReview`/`markReviewed` 只在 master recall 触发 | 无定时复习 | 间隔复现测试 |
| B5 | `nearDuplicate`/`recallPenalty` | 只压近重复 | 相似不同事实能区分 |

## 2. 巩固与再巩固

| ID | 源码现状 | 缺口 | 验收 |
|---|---|---|---|
| C1 | `memoryConsolidate` 调 `salientForReplay` + `reinforce` | 只 top 5 | 高显著优先可测 |
| C2 | 5/30 分钟 timer，`lastDay` 状态，3 点后跑 | 无持久 job/补跑 | 重启/失败后可补 |
| C3 | `digestCore` 在 `writeFacts=false` 时只写摘要；当前 config 为 false | 仍有可写 fact 分支 | 回归锁死 |
| C4 | legacy fact 大量存在，fact-pass 只处理新 episode | 未系统去重/回填 | 抽样质量评估 |
| C5 | raw sidecar + 索引预览 | 摘要/原文可追溯基础 | 二者可互相定位 |
| D1 | `memories.correct`、`/correct`、`memory_correct` 已接 | corrections 无实际数据 | 见 P0 |
| D2 | 召回只 `markUsed`/`touchUsed` | 无再激活窗口 | 召回→纠正→再稳定 |
| D3 | correction 注入 `recentCorrections`；旧 fact 写 tombstone；corrections 带 oldText；digestBlock 支持 exclude | GUI 已重启加载（23:25:48），live 纠正待验 | 下一轮 prompt 不含 oldText |
| D4 | 无确认机制 | 高影响纠正无确认 | 可确认后生效 |

## 3. 遗忘、干扰、自我、元记忆

| ID | 源码现状 | 缺口 | 验收 |
|---|---|---|---|
| E1 | `applyForgetting` 在 nightly consolidate 调用 | 阈值严，可能 pruned=0 | 低价值事实可淘汰 |
| E2 | `recallPenalty`/`bumpPenalty` | 无一般竞争抑制 | 相似事实竞争测试 |
| E3 | `tombstones.filter` 只在 addMany；remove 不写 tombstone | 已修：removeAt/removeByText 写 tombstone，`setDataDir` 同步 tombstone；删除后同文本回写被拦 | 删除后 fact pass 重跑不写回 |
| E4 | 无保留率指标 | 无纵向评估 | 30/60 天保留率 |
| F1 | salience 写入；importance 参与排序 | 未校准 | 权重可测 |
| F2 | `memory_add_self` 写 `self:whale`；system-context 读 self facts | 需真实数据/调用 | 跨会话一致 |
| F3 | digest 写 narrative；system-context 不读 narrative | narrative 不进 prompt | 明确是否注入 |
| F4 | `about=relation` 只是分类 | 无额外权重 | 关系事实优先保留 |
| G1 | confidence 写入并轻微排序 | 静态 | 低置信表达不确定 |
| G2 | `autoRecallBlock` 加来源/日期/低置信标签 | 手动 recall 展示有限 | 来源/证据可查 |
| G3 | 无虚假记忆评估 | 缺失 | 冲突语料错误率 |
| G4 | 规则筛同 subject + 数字/否定/状态；glm-5.3-flash 二裁；输出 pending conflict | 真实模型 live 未验；控制台待审 | 确认后旧 fact superseded |

## 4. 建议顺序

```text
P0-A  D1 correction 真实链路
P0-B  E3 tombstone + D3 防复活
P0-C  G4 语义冲突判定
P0-D  E2 干扰抑制
P0-E  B3 多轮 query
```

A1/A2/B1/B2/A3/A4/A5 已有源码实现，先做 live 验收，不重写。
