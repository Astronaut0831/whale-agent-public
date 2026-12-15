# 验收脚本

## 隔离检查（不碰生产 data）

```text
node tools/acceptance/run.mjs
```

覆盖：

- 503 后同一 msg_id 重试不会被吞
- correction 写入 memory-corrections.json 并注入 system-context

## 真实 task（临时 adapter/outbox）

```text
node tools/acceptance/live-task.mjs
```

覆盖：

- 真实 GUI task session 执行
- 结果进临时 outbox
- 生产 memory 文件无 task marker
- 结束后归档 task session、删除 test kind

## 真实 compaction（需要 GUI 已加载最新插件）

```text
node tools/acceptance/live-compaction.mjs
```

覆盖：

- 建 disposable GUI session
- 临时登记 chat 映射
- 灌入长上下文触发 chat-budget
- 检查 session 的 `compaction/summary` 和无错误 `compaction/end`
- 结束后归档 session、删除临时映射/kind

注意：会消耗一次真实长上下文模型调用。
