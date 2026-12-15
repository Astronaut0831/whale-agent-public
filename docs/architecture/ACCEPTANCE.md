# 验收矩阵

日期：2026-11-18  
最后更新：2026-11-26（fish-eval foundation）  
状态：ACTIVE  
当前结果：代码单测 402/402；cycle integration 4/4；cycle acceptance 4/4；fish-eval 定向 14/14 + import 9/9 + commands 25/25；voice 45/45；30 条基线已评（pass 17 / borderline 9 / fail 4）；v3 persona 已启用，compiler 仍关闭  
相关：[CURRENT-STATE.md](CURRENT-STATE.md) · [STANDARDS.md](STANDARDS.md) S9 · [ACCEPTANCE-fish-eval.md](ACCEPTANCE-fish-eval.md)

## 1. 单测

```text
node scripts/test-new.mjs
```

覆盖：

```text
DSH adapter / GUI broker / outbox / task
whale-memory-core / memory-tools / system-context
session kind / shared scope
chat-budget / fact pass / self memory
```

最近结果：

```text
402/402 通过
```

## 2. 隔离验收

`npm run acceptance` 和 `node tools/acceptance/cycle-outbox.mjs` 由 CI 执行。两个入口清除继承的入站令牌，测试服务使用临时目录与随机端口。控制台编译也在 CI 执行。

outbox 回归覆盖旧微信重置不影响 QQ、活跃项与死信原子更新、队列满拒收整批、坏文件保全、未送达计数和入队失败后的 cycle 重试。

```text
node tools/acceptance/run.mjs
```

覆盖：

```text
503 重试释放幂等
correction 写入并注入
```

## 3. Live task

```text
node tools/acceptance/live-task.mjs
```

覆盖：

```text
真实 GUI task session 完成
任务结果进临时 outbox
生产 memory 没有 task marker
```

## 4. Live compaction

```text
node tools/acceptance/live-compaction.mjs
```

覆盖：

```text
disposable chat session
真实 compaction/summary + 无错误 compaction/end
```

## 5. 记忆链路

```text
fact pass 单测
KFC 验收 fact 能被 /recall 返回
digest.writeFacts=false 的临时验证 facts=0
477 条 legacy-digest 已标记并保留 active
```

以上验收样例只验证通用能力，不是内置特例。

## 6. 当前状态

```text
Hermes guard 已完成在线验证
memory_add_self / memory_correct 已注册
自动 fact 召回：A3/A4 已加载；端到端 live 验收未完成
A5 salience：已加载到 memory；长期重排验收未做
全历史 episode 回填：未做
bridge hold v1：有界快照已加载；长 hold/重启恢复未验收
```

## 7. Cycle coordinator

自动化（全部用临时目录，不碰生产 `data/`）：

```text
node --test plugins/platform-adapter/test/cycle-integration.test.js
node tools/acceptance/cycle-coordinator.mjs
node tools/acceptance/cycle-outbox.mjs
```

覆盖：

```text
快速 A/B/C → 只生成一次合并回复（version=3）
生成中 D → 旧输出不 enqueue，control marker delivered=0
部分发送 E → 剩余气泡取消，control marker delivered/cancelled，已发内容不重复
微信/QQ 同一 chatId → cycle key 与 outbox platform 隔离
outbox limit=1、ack cycle 明细、cancelUnsent 只删 pending
群聊 judge=false/true 与 judge 顺序：cycle-group.test.js
```

最近结果：

```text
cycle integration 4/4
cycle acceptance 4/4
cycle-outbox acceptance PASS
```

live 未执行。真实微信私聊/群聊、QQ 私聊/群聊、adapter 重启恢复
按 HANDOFF 的清单人工验收；不得用上面的 PASS 代替。

## 8. Fish eval 评测基础

```text
node --test plugins/platform-adapter/test/fish-eval.test.js
node --test plugins/platform-adapter/test/commands.test.js
node --test tools/fish-eval-import.test.mjs
```

覆盖：

```text
fish-eval 存储/去重/非法标签不落盘/purge
/eval 主人私聊权限、next/list/stats/skip/purge、日志不含正文
importCases 整批校验、稳定 id、split 持久化
scanLegacy 只报告：当前 total=14 complete=0 incomplete=14
```

最近结果：

```text
fish-eval 14/14
commands 21/21（含 /eval）
import 9/9
```

30 条基线（20 dev/10 holdout）尚未导入、未评分；  
操作步骤见 [ACCEPTANCE-fish-eval.md](ACCEPTANCE-fish-eval.md)。  
这不是 live 验证，不得勾选“去 AI 味已通过”。

## 9. 验收规则

```text
单测通过 ≠ 已加载
已加载 ≠ 端到端通过
live 测试失败时保留临时目录和日志
测试夹具不能进入能力清单
```
