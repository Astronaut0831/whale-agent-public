# ADR-0022：Claim 版本化与已存在 fact 编辑

日期：2026-12-04  
状态：accepted  
影响：`/facts edit`、`src/claim-versioning.js`、Claim recall、重建/覆盖工具  
关联：ADR-0020/0021

## 背景

Claim 默认 recall 后，直接改 `memories.json` 的 text/subjectId/audience 会让 fact 与 Claim 分叉。此前用 409 guard 阻止编辑，但用户需要安全编辑已有 fact。

## 决定

1. Claim store 保持 append-only。
2. 新版本 id：`clm_<factId>_v<timestamp>`，并显式写 `factId`、`supersedes`。
3. 旧 Claim 不修改；recall 用 `latestByFact()` 按 factId 选最新一行，旧行只作审计。
4. `/facts edit`：
   - 有 active Claim 且改 text/subjectId/audience 时，先构造版本 Claim；
   - 更新 fact；
   - 追加版本 Claim；
   - append 失败则回滚 fact 并报错。
5. legacy Claim 不剥 `_v` 后缀；fact id 本身可能以 `_vNNN` 结尾。版本 Claim 必须靠显式 `factId`。
6. Claim coverage / physical rebuild 都用最新版本。

## 验证

```text
claim versioning unit: latestByFact old/new
memory-server edit: 200 + clm_f1_v...
claim recall: 新文本可见
claim coverage 1489/1489
memory-rebuild dry-run canApply true
npm test 594/594
```

## 回滚

```text
停止 memory
恢复备份 memories.json
删除本次新增的版本 Claim 行（或从备份 memory-claims.jsonl 恢复）
重启
```

## 风险

```text
版本 Claim 会增长，需要后续 retention
旧 Claim 仍 active 行但被 latestByFact 隐藏，/claims 原样可见
```
