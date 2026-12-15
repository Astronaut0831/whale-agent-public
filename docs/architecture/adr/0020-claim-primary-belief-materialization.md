# ADR-0020：Claim-primary 逻辑存储与 Belief 物化

日期：2026-12-04  
状态：accepted（逻辑切换；物理 memories.json 保留为物化缓存）  
影响：L4 memory、recall、contract-writer、memory-server  
关联：supersedes ADR-0015 的“切换前”阶段约束；不删除/不改写 ADR-0005/0015

## 背景

ADR-0015 已确定：

```text
逻辑真相源：Claim + ledger
物理存储：当前 JSON
memories.json：Belief/fact 的物化缓存
```

但此前实现停在 shadow/dual-write，Claim 不接 recall，`memories.json` 仍是唯一召回层。  
F01 要求完成存储切换。直接采用 canonical build 会隔离 525 条（227 非 active、436 无 episode、66 legacy），不是本 ADR 的切换方式。

## 决定

1. **Claim store 成为逻辑真相源**：`memory-claims.jsonl` 记录 active Claim 与 evidence。
2. `memories.json` 继续作为 Belief/fact 的**物化缓存**，不删除；不再声称它是逻辑唯一真相源。
3. recall 默认读 Claim；`asOf` 和 Claim 库为空时回退 fact。
4. memory-server 在 Claim 库非空时启用 contract-writer dual-write；新 fact 同步 append Claim。
5. 回滚开关：memory-server 环境变量 `MEMORY_RECALL_SOURCE=fact`，重启后恢复 fact 默认；不改数据。
6. 所有切换前必须备份 `memories.json` / `memory-claims.jsonl`，并跑覆盖核对（active fact 是否都有 Claim）。
7. 物理删除/重建 `memories.json` 不在本 ADR 范围；需要单独破坏性批准。

## 替代方案

1. 直接套用 canonical build 1187 条：会隔离 525 条，否决。
2. 删除 memories.json 只留 Claim：Claim 缺完整向量/上下文，且历史非 active fact 会丢，否决。
3. 继续 shadow：F01 未完成，否决。

## 后果

好处：

```text
逻辑真相源唯一
新 fact 不漏 Claim（dual-write）
保留物化缓存，不丢历史
回滚只改 env，不改数据
```

风险：

```text
Claim 仍由 fact 派生，不是从 Experience 独立重建
Claim 评分依赖 fact 的向量/元数据
物化缓存与 Claim 必须持续覆盖核对
```

## 回滚

```text
停止 memory-server
设置 MEMORY_RECALL_SOURCE=fact
重启 memory-server
验证 /recall 无 source 返回 fact
恢复备份仅在新数据损坏时需要
```

## 验证

```text
Claim coverage: active 1485 / covered 1485 / missing 0
39 例 default Claim 30/37、fact-only 0、负例 FP 0
npm test 585/585
```
