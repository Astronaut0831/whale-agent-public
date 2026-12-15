# ADR-0021：Belief 物化的物理重建

日期：2026-12-04  
状态：accepted（已执行一次）  
影响：`data/memories.json`、Backup、F01 验收  
关联：ADR-0020

## 背景

ADR-0020 完成了 Claim-primary 的逻辑切换，但 `memories.json` 仍是未重建的物理文件。用户批准执行物理重建，要求备份、dry-run、回滚。

## 决定

1. 用 `tools/memory-rebuild-belief.js` 重建 Belief 物化文件。
2. 重建前校验每个 active fact 都有 `clm_<factId>`，且 Claim value 与 fact text 一致。
3. 重建保留全部 items（包括 superseded/deleted），不删除历史。
4. 写入前备份 `memories.json` 与 `memory-claims.jsonl`。
5. 使用 `writeFileAtomic` 写临时文件、fsync、rename。
6. 物理文件加入 `materialization` 元数据（来源、hash、builtAt）。
7. 回滚：把备份的 `memories.json.bak` 复制回 `data/memories.json`，重启 memory。

## 本次执行

```text
backup: data/backups/belief-rebuild-2026-12-03T17-56-52-574Z
old items: 1716
new items: 1716
active: 1489
covered: 1489
missing: 0
mismatch: 0
```

验证：

```text
默认 Claim 39 例 30/37、负例 FP 0
npm test 592/592
memory health 200
```

## 后果

好处：

```text
物理文件带可审计的 Claim 来源
历史 items 未丢
回滚是文件级恢复
```

风险：

```text
重建不是从零重算向量，只保留现有 vector
Claim value 与 fact text 偏差会阻止 apply
```
