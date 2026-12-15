# ADR-0011：混合记忆检索与向量回填

日期：2026-11-17  
状态：accepted  
影响：memories.js / factCore / 自动召回 / 评测

## 背景

原检索主要靠字符 bigram + 8 组手写同义词语义扩展。  
这既不可扩展，也不是真正的语义检索。

## 决策

### 1. 语义靠 embedding，不靠手写同义词

```text
dense  = cosine(queryVec, factVec)
lexical = 字符 bigram / 精确词
semantic = 0.7*dense + 0.3*lexical
```

没有向量时降级为 lexical，不让旧库直接失效。

### 2. 统一评分

```text
score =
  0.50*semantic
+ 0.15*context
+ 0.05*frequency
+ 0.10*emotion
+ 0.10*recency
+ 0.10*importance
- 0.15*interference
再乘 (0.9 + 0.1*confidence)
```

各分量：

```text
context   同会话 + subject/query 命中
frequency provenance.count/replayCount/mergedTimes 的 log
emotion   fact.affect；缺失时回退 salienceBoost
recency   分类型半衰期：event 30d / preference 180d / relation 365d
```

### 3. 删除语义同义词表

`SYNONYMS` / `expandQuery` 已移除。  
专名别名以后作为数据/实体归一处理，不写成语义表。

### 4. 向量回填

```text
tools/embed-backfill.js
  → 扫 active 且 vector 空的 fact
  → 批量 /embed
  → 写 vector/embedDim/embedStatus/embeddedAt
  → 可 dry-run / limit / scope / batch
```

新 fact 写入时已尝试 embedding；失败标 `embedStatus=pending`。

### 5. affect 结构化

fact 抽取 prompt 增加可选：

```json
"affect": {"valence": -1, "arousal": 0.8, "selfRelevance": 0.7}
```

写入 fact；评分时使用，不再只靠情绪词正则。

## 验收

```text
全量 156/156
eval baseline（无 embed）：hit@1 6/9，hit@3 6/9，MRR 0.667
旧 baseline：hit@1 3/9，hit@3 5/9，MRR 0.407
```

仍未完成：

```text
embed 8790 启动
261 条缺向量回填
GUI 重启加载
embed 后基线对比
```

## 回滚

恢复旧评分函数和 `SYNONYMS` 需回滚本 ADR 对应提交；向量字段可保留，不影响旧逻辑。
