# 验收矩阵

日期：2026-11-18  
最后更新：2026-12-17（事实抽取、提交和判断）
状态：ACTIVE  
2026-11-26 历史结果：代码单测 402/402；cycle integration 4/4；cycle acceptance 4/4；fish-eval 定向 14/14 + import 9/9 + commands 25/25；voice 45/45；30 条基线已评（pass 17 / borderline 9 / fail 4）；v3 persona 已启用，compiler 仍关闭
相关：[CURRENT-STATE.md](CURRENT-STATE.md) · [STANDARDS.md](STANDARDS.md) S9 · [ACCEPTANCE-fish-eval.md](ACCEPTANCE-fish-eval.md)

## 聊天上下文

[聊天与 QQ 上下文核查](audits/2026-12-17-chat-context.md) 覆盖前一轮滞后、恢复的 GUI agent、控制标记、群内未唤醒记录、群聊连发和表情查名。QQ 测试在独立的 qq-bridge 项目下执行。

## 历史记忆治理

[历史记忆治理](audits/2026-12-17-memory-governance.md) 已验证摘要变化拒绝提交、末步失败回滚、显式恢复和重复提交。复查命令为 node tools/memory-consistency.js 与 node tools/memory-quality.js。两者只读，不执行清理。接口测试见 tools/memory-server.test.js。

## 事实抽取、普通提交与判断

```powershell
node --test src/memory-write.test.js src/memory-evidence.test.js tools/fact-pass.test.js tools/memory-server.test.js plugins/platform-adapter/test/memory-tools.test.js
```

[ADR-0032](adr/0032-memory-evidence-and-writes.md) 覆盖末步替换失败、诊断日志、损坏墓碑与反馈、同毫秒续跑、首次失败重启、并发入口、双方引文与时间。判断检查新旧数据、跨域、在场限制、删除、撤回、历史时间、歧义和拒答。另运行 npm test、npm run acceptance 和 node tools/acceptance/cycle-outbox.mjs。使用无真实配置和数据的隔离副本。

## 纠正提交和合并保护

```powershell
node --test src/memory-correction.test.js src/memory-quality.test.js tools/correction-store.test.js tools/memory-server.test.js tools/memory-replay.test.js
node tools/memory-replay.js
```

六个文件及审批表分别模拟替换失败，恢复后核对文件内容与缺失状态，重试只写一次。覆盖等待期间拒绝审批、异人同文、数字和否定差异、时间窗与迟到事件。实际数据仅用 `node tools/memory-quality.js` 输出聚合计数。见 [ADR-0030](adr/0030-correction-transaction-and-merge.md)。

## 本地快照与一致性

```powershell
node --test src/memory-snapshot.test.js src/memory-correction.test.js tools/memory-server.test.js
```

合成数据验证 v1 导出边界、v2 内容完整性、SQLite 配对、空库恢复、失效状态、精确补写、过期摘要拒绝、重复执行和恢复后双写。真实数据仅使用 `node tools/memory-consistency.js` 输出聚合计数。操作范围和限制见 [ADR-0029](adr/0029-memory-snapshots-and-repair.md)。

## 记忆恢复与纠正

```powershell
node --test src/memoryBackup.test.js src/memory-restore.test.js src/memory-correction.test.js tools/memory-server.test.js
```

使用临时数据验证同域唯一目标、替代行关联、并发删除、账本失败、重放、预检无写入、冲突 409、部分提交回滚、回滚中断与外部修改保护。实际备份仅运行 `node tools/memory-restore-preview.js` 读取计数。接口和运行限制见 [ADR-0028](adr/0028-memory-restore-and-correction.md)。

## 记忆生命周期

```powershell
node --test tools/claim-lifecycle-audit.test.js tools/memory-replay.test.js
node tools/memory-replay.js
node --test src/claim-recall.test.js src/memories-delete-window.test.js src/time-cue.test.js tools/claim-store-coverage.test.js tools/memory-ab-eval.test.js tools/memory-server.test.js
```

覆盖删除、恢复、历史边界、过期 Claim、并发向量回填、批量证据错位、超过 600 条和跨年周窗口。仅在具有本地数据和题集的环境执行以下只读检查。

```powershell
node tools/claim-store-coverage.js
node tools/claim-lifecycle-audit.js
node tools/memory-replay.js --local evals/memory/cases.local.jsonl
node tools/memory-replay.js --local evals/memory/cases.history.jsonl
node tools/memory-ab-eval.js --offline-claim
node tools/memory-ab-eval.js --offline-claim --cases evals/memory/cases.history.jsonl
```

合成回放覆盖 asOf、跨周、迟到纠正、同名主体、删除和跨域。分别核对旧值、拒答误返、受保护词命中和普通题。未提供回答时 correct 应为 null。审计的 maxEligiblePerSnapshot 只模拟生命周期资格，不恢复文件。

本地 --local 和 --offline-claim 不请求模型，不写记忆，跳过带 asOf 的题。在线 A/B 会调用服务，可能更新使用和复习记录。详见 [ADR-0027](adr/0027-memory-recall-lifecycle.md)。

## Windows 生命周期

运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools\service-lifecycle.test.ps1`。Windows CI 执行同一脚本。模拟进程表和监听，使用临时目录和独立互斥锁。并发启动只能创建一次，停止先写暂停且监管先退，自动恢复不能绕过暂停，未知监听和其他工作区进程不得被误停。

控制台测试覆盖过期心跳、旧实例、暂停、OneBot 断开和账号未确认。npm run acceptance 在随机端口核对桥接状态接口的令牌检查和字段过滤。

[隔离结果](HANDOFF.md)与[维护窗口检查](adr/0026-service-lifecycle.md)分开记录。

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
