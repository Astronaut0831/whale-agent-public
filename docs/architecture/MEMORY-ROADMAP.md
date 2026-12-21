# 记忆路线图：目标 / 现状 / 待办

日期：2026-11-17  
状态：ACTIVE  
用途：回答“记忆模块现在到哪、离目标差什么、下一步做什么”。

## 2026-12-17 执行顺序

[历史记忆治理](audits/2026-12-17-memory-governance.md) 已在现网执行。历史孤立项全部终止。保留 9 条有后续版本的错侧引文供复核。等待用户自然使用积累真实问答，暂不调整排序或扩大删除范围。

1. [ADR-0028](adr/0028-memory-restore-and-correction.md) 已在隔离环境验证恢复预检、中断回滚、纠正回流和重放。已验证合成快照在空库恢复纠正关系。[ADR-0029](adr/0029-memory-snapshots-and-repair.md) 已验证 v2 日志恢复与缺失 Claim 精确补写。[ADR-0030](adr/0030-correction-transaction-and-merge.md) 已演练纠正跨文件失败和审批竞争。[ADR-0032](adr/0032-memory-evidence-and-writes.md) 已演练普通抽取与删除中断、失败游标和私聊证据判断。下一步评估冲突快照合并、同步写入开销和长期容量。保留策略确定前不自动清理或恢复。
2. 已有 34 道合成配对题和九组离线对照。event 保持留出正例命中，但尚有拒答误返。补本地提问时间、证据和真实拒答样本，采集回答后再评估语义。固定词面阈值有回退，维持默认排序。单独评估按需判断的误答、过度拒答和追问质量，不能用规则单测推断答案质量。
3. 根据存量差异和故障演练结果评估存储调整，暂不引入第二套事实写入路径。

## 2026-12-15 执行顺序（历史）

优先按 [ADR-0027](adr/0027-memory-recall-lifecycle.md) 处理生命周期分叉和删除。随后补时间、知识更新、拒答的留出题，再验证检索策略与纠正回流。下方旧数量与优先级仅作历史依据。暂不改默认排序、启用自动清理或迁移图数据库。

## 1. 目标

不是模拟人脑，而是做一个可解释、可验证的长期记忆系统：

```text
可靠编码
情境化语义记忆
按线索提取
离线巩固
再巩固
遗忘与干扰
显著性
自我叙事
元记忆
```

2026-12-03 修订：以 complete backlog（`docs/superpowers/specs/2026-12-01-complete-memory-backlog.md`）
为 active 路线；2026-12-03 的框架改动作为增量 ID 追加，不再另起架构重置。
canonical schema 草案见 [MEMORY-CANONICAL-V1](MEMORY-CANONICAL-V1.md)；
只读审计工具 `tools/memory-canonical-audit.js`，dry-run 候选 store 在 Phase 0 备份目录，未切换 live。

## 2. 理论对照

| 理论层 | 目标 | 当前实现 | 状态 |
|---|---|---|---|
| 工作记忆 | 当前任务维持 | DSH context + chat-budget | 有，受 token 限制 |
| 情景记忆 | 可靠记录经历 | `memory-episodes.jsonl` | 有，编码不可靠 |
| 语义记忆 | 稳定事实/概念 | `memories.json` + `memory-claims.jsonl` + digest | Claim 默认召回，fact 记录物化状态。双向覆盖见 claim-store-coverage |
| 实体/属性 | 主体/属性/谓词索引 | registry + shadow 标注 | 50 条抽样 40/10，噪声，不写 active |
| 在场/受众 | 谁在场/谁能看 | presence index + API + recall enrichment | 默认 enrich；withPresence:false 可关 |
| 模态/否定 | 主张的语气/条件 | active Claim + recall 元数据 | latest quoted139/conditions53；已透出 modality/polarity；未过滤 |
| 来源/版本 | 可信度/抽取器版本 | `tools/source-registry.js` + addMany + 回填 | 新 fact memories-v1；存量 1716 回填 legacy-pre-v1；Claim v0-shadow |
| 巩固 | 重放/稳定化 | digest/fact/consolidate worker | 有，离线近似 |
| 提取 | 线索触发 | `memory_recall`（默认 Claim）+ 自动召回 | Claim 默认；asOf/空库回退 fact |
| 再巩固 | 提取后更新 | `memory_correct` / supersede | 代码有，实际无 corrections 数据 |
| 遗忘 | 衰减/干扰 | importance/recency/forgetting | 有；2026-12-03 已 prune 59 条超期 superseded，策略仍未定时化 |
| 显著性 | 重要事件优先 | importance/replay | A5 编码 salience；旧数据仍浅 |
| 自我叙事 | 连续自我 | storyline + version/approve/rollback | v1 approved；未注入 |
| 元记忆 | 知道不确定性 | confidence | 静态字段，无校准 |

## 3. 历史证据

```text
memory-episodes.jsonl    13376 条
memories.json            active scopes 14，active facts 1485
memory-claims.jsonl      1485（active 1458 / shadow 27），默认 recall
gui:whale                216 active
群 4417                  557 active
群 7442                  329 active（QQ 同名群 178）
self:whale               1
selfnotes                2
narrative                1 个 key，只写/API
memory-corrections.json  当前无 pending
consolidate state        lastDay 2026-11-16，replayed 35
fact-pass                14
legacy-digest            477
```

## 4. 已接通

```text
episode spool 落盘 + 后台投递（A1，代码已提交，待 GUI 加载）
fact/digest 存储
夜间 consolidate/replay
selfnotes 注入
memory_recall 工具
来源元数据：quote/msgIds/quoteSpan/sourceStatus
混合检索：semantic/context/frequency/emotion/recency/importance
测试 scope 写入拦截
自动召回代码（A3 已加载；A4 待加载）
```

## 5. 代码在但未真正使用

```text
memory_correct / 再巩固
  corrections 文件不存在

self:whale
  0 条

narrative
  只写 + API，不进 prompt

applyForgetting
  pruned 长期为 0

salientForReplay
  只在离线巩固里影响 importance
```

## 6. 历史待办优先级

### P0 审核质量（2026-12-03 框架改动后新增）

```text
1. 冲突候选必须有 judge verdict
   已修：judge 不可用时不再创建 `judge unavailable; rule only`；
   旧 41 条 rejected 数据保留，不做静默删除。

2. 身份候选要能看懂
   已改新候选：带昵称 + 最近消息摘录；控制台显示 label。
   旧 4 条 pending 已回填最近原话（@数字ID 已掩码）；不自动批准。

3. 纠正候选去噪
   已在 correction-store 加门：至少一侧、限长、拒绝多人 transcript/系统块；
   旧 15 条 rejected 数据保留；new-only 弱纠正仍允许。

4. 群可见历史不能污染 fact
   已改：adapter 在 judge 前按每条消息 msgId 写独立 episode（judge skip 也写）；
   memory-core 只处理私聊 turn，不再写群 turn。单测覆盖，重启后 live 验证。

5. 审核卡片
   已显示昵称、scope 人类标签（不显示 chat ID）、动作效果；
   纠正/冲突卡显示“确认后会发生什么”；继续收旧候选和边界情况。
```

### P1

```text
1. 自动 fact 召回
   代码已实现，GUI 重启后验证

2. episode 可靠编码
   A1 spool 已实现并提交：落盘/稳定 id/重试/dead-letter
   仍待 GUI 加载 + 真实断网/重启验证
   A2 raw sidecar 已实现：索引预览 + episode-raw 全文
   fact/digest 读取默认 hydrate raw
   raw 30 天归档 / archive 180 天删除
   待 GUI 加载

3. legacy-digest 477 vs fact-pass 14
   系统去重、质量评估、全历史回填策略

4. A3 来源元数据
   新 fact 带 quoteSpan/sourceStatus/episodeId
   active：complete 312 / partial 29 / legacy-missing 62
   sourceFactor/legacy 降权已接

5. hybrid 检索
   评分器已接入，同义词硬编码已删
   embed 回填工具已写
   261 条已回填；eval embed hit@3 7/9
   熬夜/学校类语义仍待实体扩展

6. A4 情境编码
   episode 前缀解析 platform/chatType/sender
   fact.context + auto recall context
   软加分、不硬过滤
   已加载

7. A5 编码显著性
   salience = .50 model + .20 affect + .15 novelty + .15 structural
   不用词表 boost
   新 fact 生效；旧 fact 回退
```

### P2

```text
4. 再巩固闭环
   提取 → 旧记忆不稳定 → 修正 → 重新稳定
   当前只有显式 correct

5. 遗忘/干扰
   pruned=0 说明遗忘策略几乎没有实际作用

6. 显著性
   把 importance 从“模型打分”变成可验证的事件权重

7. 元记忆
   confidence 校准；不知道就说不知道

8. 自我叙事
   narrative 是否进 prompt；self:whale 如何真正使用

9. DORMANT scope 映射
10. 群 session guard 在线验证
```

## 7. 非目标

```text
不在当前阶段重写整个记忆系统
不追求运行路径零 src/ import
不为了“像论文”增加无人使用的字段
```

## 8. 验收方式

每项必须写清：

```text
数据证据
调用链
测试
在线验证
失败回滚
```

文档入口见 [INDEX.md](INDEX.md) 与 [CURRENT-STATE.md](CURRENT-STATE.md)。
