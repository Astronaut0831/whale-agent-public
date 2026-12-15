# ADR-0024: attribute 从生产与 shadow 工具中移除

状态：ACCEPTED  
日期：2026-12-09  
影响：fact pass / memory-attributes / entity-attribute-shadow / 人工评测

## 背景

`attribute` 原本是 Memory Contract v0 的可选扩展，定义在 `src/memory-attributes.js`，并由 fact pass 在模型未返回时用正则 fallback 补齐。

实测：

```text
现有 145 条带 attribute 的 fact，抽 30 条重标
模型正确 13/30（0.433）
```

问题不在单次 prompt：

```text
属性是“谓词类别”，不是“关于鲸鲸”
subject/about 才负责主语
固定 15 类覆盖不足
很多事实进入 unclassified
```

更关键的是：

```text
recall 评分不读 attribute
attribute 没有消费方
active 回填 1344 条没有产品收益
```

外部实践也不以固定 attribute 桶为核心：

```text
LongMemEval / PersonaMem / PrefEval 评测的是长期记忆、用户画像与偏好遵循
Mem0 / Graphiti 走向 entity + relation / edge + metadata
```

## 决定

1. **生产 fact pass 不再要求或生成 attribute。**
   - 删除 `EXTRACT_SYSTEM` 的 attribute 行。
   - 删除 `classifyAttribute` 作为 fact 写入 fallback。
   - 删除 `memory-contract.toClaim` 的 `inferAttribute` fallback。
2. **attribute 不再保留生产或 shadow 工具。**
   - 删除 `memory-attributes`、`entity-attribute-shadow`、`entity-attribute-eval`、`memory-belief` 及对应测试/评测。
   - 旧 fact 的 attribute 字段不删除、不改写，只作为历史字段忽略。
3. **停止 active attribute 回填。**
   - 不再人工标 1344 条。
   - 40 条人工标签删除，不再作为 gold。
4. **未来需要结构化记忆时，优先 subject + predicate + object，而不是扩固定桶。**

## 后果

```text
新 fact 的 attribute 为空
旧 attribute 继续可读，不影响 recall
M03 从“待回填”改为“shadow-only”
factCore 少一次正则分类，行为更可预测
```

## 回滚

```text
恢复 EXTRACT_SYSTEM 的 attribute 行
恢复 attributes = f.attribute || classifyAttribute(f.fact)
旧数据无需迁移
```

## 不采用

```text
继续人工标 1344 条：无消费方、准确率不足
让模型直接写 active：13/30，不可接受
把 attribute 当“关于谁”：主语由 subject/about 负责
```
