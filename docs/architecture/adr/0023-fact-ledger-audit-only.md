# ADR-0023: fact-ledger 是审计流，不是第二真相源

状态：PROPOSED  
日期：2026-12-08

## 背景

当前：

```text
memory-claims.jsonl  Claim 逻辑真相源（ADR-0020）
memories.json        Belief/fact 物化缓存
fact-ledger.jsonl    用于 verify/reconcile/trace
```

F10 记录“memories/ledger 双源、崩溃不一致”。  
L4 的写入所有权表没有列出 `fact-ledger.jsonl` 的拥有者，导致它既像日志、又像可回放来源。

## 决定

```text
fact-ledger.jsonl 是 append-only 审计/校验流
不是召回源
不是第二份长期记忆
```

所有权：

```text
唯一写入者：memory-server（经 src/fact-ledger）
读取者：ledger-verify / ledger-reconcile / admin 审计
召回：不读 ledger
```

`memories.json` 与 Claim 的权威关系仍按 ADR-0020：

```text
Claim 逻辑真相
memories 物化缓存
ledger 审计轨迹
```

## 后果

```text
不需要把 memories 迁到 ledger
不需要双写降级
F10 的“单写者”按数据类拆：
  Claim → contract-writer
  memories → memory-server
  ledger → memory-server / fact-ledger
```

仍然允许 verify/reconcile **读** ledger；它们不能绕过 owner 改 memories。

## 不采用

```text
ledger 作为唯一源 + 全量 rebuild（迁移风险大，收益未证明）
memories 作为唯一源 + 删除 ledger（丢失审计）
```

## 回滚

本 ADR 只定义所有权，不改代码；若未来选“ledger 唯一源”，以新 ADR 取代。
