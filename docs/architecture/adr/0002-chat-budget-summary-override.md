# ADR-0002：chat-budget 覆盖 compaction.summarize

日期：2026-11-16  
状态：accepted（临时 seam）  
影响：whale-chat-budget / compaction-basic

## 背景

聊天工作记忆需要 static marker：

```text
最近上下文保留在 surface
旧历史替换成 checkpoint marker
不调用 LLM 生成摘要
```

compaction-basic 没有暴露自定义 summary backend，只提供 `summarize()` 覆盖点。  
`whale-chat-budget` 因此直接替换：

```text
ctx.compaction.summarize = async (...) => ...
```

同时增加 small-range cooldown，避免 marker 大于可压缩范围时每轮失败。

## 决定

短期接受 monkey patch，但把它当作**显式 seam**：

```text
只覆盖 chat session
其他 session 调用 nativeSummarize
失败时释放 seen / 记录日志
可压缩范围太小时跳过并冷却
```

不把 static marker 逻辑写进 `compaction-basic` 包。

## 替代方案

1. 等上游提供 summary backend：不可控。
2. 自建 compaction engine：维护成本高，重复上游逻辑。
3. 改成 native summary：可行，但聊天风格和 token 成本不符合当前目标。

## 后果

好处：

```text
不改第三方包
chat working memory 行为可控
不影响非 chat compaction
```

风险：

```text
compaction-basic 升级改签名时可能断
覆盖点不是公开稳定 API
```

## 回滚

```text
删除 ctx.compaction.summarize 覆盖
把 whale-chat-budget 配置改为 summaryMode: native
```
