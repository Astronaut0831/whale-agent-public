# ADR-0005：Fact-first 长期记忆

日期：2026-11-16  
状态：accepted（实施前）  
影响：memory-server / digestCore / memories / memory_recall

## 背景

KFC 这种关系事件在 episode 中有多次记录，但：

```text
digest 只输出 4~6 条
只保留最近 12 条
fact 又只从 digest 结果写
→ 重要事实会被摘要取舍和滚动窗口丢掉
```

## 决定

1. `episode` 是原始证据，不作为直接召回层。
2. `fact` 是长期语义事实的 source of truth。
3. 新增 fact pass：从 episode 抽取带证据的事实，独立 cursor。
4. `digest` 降级为派生摘要，只服务本轮上下文。
5. 承诺/请客/礼物/关系事件强制高 importance。
6. 对历史 episode 做一次可重入回填。

## 替代方案

1. episode 直查兜底：已否决，未验证原文进 prompt，且是补丁。
2. 扩大 digest 到无限条：上下文预算不可控，仍是摘要。
3. 手工 memory_add：只修单条，不解决漏抽。

## 后果

好处：

```text
重要事实不再依赖摘要取舍
digest 滚动不会删除 fact
召回可追溯到 evidence
```

代价：

```text
多一个 fact worker/ cursor
LLM 抽取成本
需要历史回填
```

## 回滚

```text
停用 fact pass
保留 memories.json 既有 fact
digest 恢复为唯一语义写入
```

不移动 episode，不删除历史。
