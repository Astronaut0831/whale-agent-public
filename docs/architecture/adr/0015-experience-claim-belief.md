# ADR-0015：Experience / Claim / Belief 与 fact-first

日期：2026-12-01  
状态：accepted（设计；实现为 shadow，未接 recall）  
影响：L4 memory、fact pass、recall、存储

## 背景

现有 L4 以 fact 为唯一长期事实层，episode 只做证据。  
新目标是混合主体：主人事实 + 第一人称经历；同时保留“fact 可被召回”。

必须避免两种误读：

```text
Experience 一等 ≠ 以后不召回 fact
Claim 引入 ≠ 现在推翻 memories.json
```

## 决策

### 1. 对象分层

```text
Experience  她经历过什么，append-only
Claim       从经历提取的主张，append-only
Belief      当前相信什么，可重建的物化视图
fact        recall 使用的长期事实层
```

数据流：

```text
消息 → Experience → Claim → Belief/fact → recall
```

### 2. fact-first 保留

```text
recall 仍只读 Belief/fact
episode 不直接进 prompt
Claim 不直接进 prompt
```

Experience 是来源，不是召回单位。

### 3. 真相源

```text
逻辑真相源：Claim + ledger（B）
物理存储：当前 JSON；SQLite 预留（C）
memories.json：Belief/fact 的物化缓存
```

在切换前：

```text
memories.json 仍是当前运行时唯一可召回层
Claim/Belief shadow 不改变生产 recall
```

### 4. Claim 不变式

```text
Claim append-only
修正 = 新 Claim + 旧 Claim 失效
没有 evidence 的 Claim 不自动 active
Claim 必须保留 subject / audience / scope
```

### 5. 迁移边界

```text
阶段 1：shadow（当前）
阶段 2：双写，recall 仍读 memories
阶段 3：验收通过后，Belief 可重建
阶段 4：再评估 SQLite
```

## 后果

```text
优点：保留 fact-first，支持第一人称经历
代价：需要 Claim/Belief 的物化与一致性
风险：两套状态并存期间必须明确谁可召回
```

## 未决

```text
Claim 自动 active 的阈值
Belief 重建频率
SQLite 切换条件
```
