# ADR-0007：Fact Pass 与 cursor

日期：2026-11-17  
状态：accepted  
影响：memory-server / factCore / memories / recall

## 背景

旧 digest 只把摘要中选中的 4~6 条写进 fact。  
KFC 事件在 episode 中存在，但摘要模型没选中它，fact 层缺失。

这是 source of truth 错位：

```text
digest（摘要）→ fact
```

摘要器不应该决定什么能成为长期事实。

## 决定

新增独立 fact pass：

```text
episode
→ factCore.extract
→ memories.addMany
→ factUpTo cursor
```

规则：

```text
每条 fact 带 importance/about/kind/evidence
只从明确出现的 episode 抽取，不编造
digest 只做摘要，不再被视为长期事实唯一入口
```

## Worker

```text
memory-server 启动 25 秒后第一次
之后每 5 分钟
每个 scope 只看 cursor 之后的新 episode
maxBatches=2/轮，避免一次跑爆
```

启动时执行 cursor 初始化：

```text
缺 cursor 的 scope → 设为该 scope 最新 episode ts
```

因此不会在部署时自动重跑全部历史。  
历史回填走显式工具：

```text
tools/fact-backfill.js --match=... --scope=... --apply
```

## 历史策略

```text
默认只接新 episode
历史只做定向回填（如 KFC）
全历史回填不自动执行
```

## Digest 写 fact

生产配置：

```text
digest.writeFacts = false
```

digest 只更新摘要；fact 由 fact pass 写入。  
代码保留开关，回滚时可设回 `true`。

## 替代方案

1. 继续依赖 digest：已证明会漏 KFC。
2. episode 直查：已否决，未验证原文进 prompt。
3. 全历史自动回填：成本和不可控性高，不默认。

## 后悔药

```text
停用 fact worker
删除 memory-fact-state.json
memories.json 中 fact-pass 条目可保留或按 provenance 清理
旧摘要 fact 已标为 legacy-digest，可用备份恢复
```

2026-11-17 迁移：

```text
477 条 source=摘要 → legacy-digest
保留 state=active
备份 memories.json.before-legacy-mark-1794846647997
```

## 后果

好处：

```text
重要事件不再只由摘要取舍决定
fact 有证据和权重
KFC 已可召回
```

代价：

```text
多一个 LLM worker
fact 可能包含摘要外的噪声，需要后续质量评估
```
