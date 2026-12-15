# 鲸鲸生产规范

日期：2026-12-02  
状态：NORMATIVE / ACTIVE  
来源：[全项目审计](audits/2026-12-02-project-wide-code-audit.md) + 2026-12-02 整改 30 轮  
配套：[STANDARDS.md](STANDARDS.md) · [CURRENT-STATE.md](CURRENT-STATE.md) · [HANDOFF.md](HANDOFF.md) · [KEY-ROTATION.md](KEY-ROTATION.md)

## 0. 适用范围

本规范约束 `<workspace>\chat\whale_gril` 的生产代码、配置、数据、测试和文档。

和 `STANDARDS.md` 的关系：

```text
STANDARDS.md      分层/记忆/scope 等架构契约
PRODUCTION-STANDARDS.md  生产变更、审查、发布、验收闸门
```

冲突时以更严格、更新的规则为准；本规范不能覆盖用户明确指令。

## 1. 变更协议

### P1 先读再改（MUST）

任何架构/记忆/adapter/persona/验收任务，改代码前必须读：

```text
INDEX.md
CURRENT-STATE.md
STANDARDS.md
HANDOFF.md
```

用户说“讨论”时：

```text
只分析
不写代码
不改文件
不把推荐当批准
```

### P2 可回滚（MUST）

```text
先备份或提交可回滚点
不按索引大段裁剪
不无批准删除数据/密钥/历史
不可逆操作前必须 block 并问用户
```

### P3 不把“代码已写”说成“已验证”（MUST）

完成声明必须附：

```text
npm test 结果
目标测试结果
进程 health / PID
真实链路证据（如适用）
```

只有测试通过、进程加载、目标路径实测，才可说“验证通过”。

## 2. 密钥与身份

### S1 密钥只走环境变量（MUST）

生产 provider key 禁止出现在：

```text
config.json
data/settings.json
日志
测试夹具
文档
聊天回复
```

当前 env 名：

```text
WHALE_CFFF_API_KEY
WHALE_DEEPSEEK_API_KEY
WHALE_CONFLICT_JUDGE_API_KEY
WHALE_WECHAT_INBOUND_TOKEN
WHALE_DOUYIN_INBOUND_TOKEN
```

检查：

```text
tools/migrate-secrets-to-env.js（dry-run）
启动时 secret 扫描
人工确认 .bak 是否仍含明文（含 key 的旧 .bak 已删除；新增备份不得含 key）
```

`.bak` 里出现过 key 时：

```text
标记为风险
不擅自删除
由用户决定轮换/脱敏/删除
本次两份含 key 的 config .bak 已由用户批准删除；删除不等于轮换
```

### S2 身份只有一个 canonical 源（MUST）

```text
config.json 的 persona.name / persona.age
= 哦鲸鲸 / 22
```

`src/config.js` 默认值、`config.example.json`、线上配置必须一致；`identity-consistency.test.js` 是闸门。

persona 正文/示例属于用户人格内容，修改前必须明确批准；`personas/persona-v*.json` 是历史版本，不回头改旧版。

## 3. 分层与边界

### B1 依赖方向（MUST）

```text
L0 transport → L1 gateway → L2 context → L3 execution
```

禁止：

```text
L2 import L1 adapter 内部实现
transport import persona/memory/prompt
adapter 写长期记忆文件
```

共享逻辑放：

```text
plugins/lib/*.js
src/*.js（兼容层）
```

### B2 adapter 必须可持续缩小（MUST）

```text
入口行数必须小于 3,350（adapter-size.test.js）
```

新增逻辑前：

```text
纯函数/存储/协议 → 先抽到 lib
无法抽 → 先写设计和拆分计划
```

已抽出的模块：

```text
outbound-media / media-cache / inbound-media
quote-refs / quote-hit / cycle-text / cycle-images
current-image-download / payload / single-instance / bridge-routes
```

### B3 路径与 legacy（MUST）

运行时生产代码禁止：

```text
<workspace> 绝对路径
import legacy/ 下的实现
```

`repo-hygiene.test.js` 是闸门。一次性维护脚本可以保留本机路径，但必须与运行时隔离并标注。

### B4 单实例与崩溃（MUST）

```text
adapter --profile 启动必须使用 data/adapter.pid 锁
活跃实例存在时拒绝第二个 adapter
uncaughtException / unhandledRejection 写 data/adapter-crash.log 后退出
```

测试环境禁用 crash handler 和 PID 锁，避免测试误退出/互锁。

## 4. 错误与数据

### E1 静默失败只减不增（MUST）

```text
生产静默 catch 基线：187
tools/silent-catch-baseline.test.js 防回涨
```

新增 catch 必须至少满足一项：

```text
有明确恢复/降级路径，并 debug 日志
属预期缺失（ENOENT），注释说明
抛给上层
```

禁止：

```text
catch {}
catch { /* ignore */ }
catch 后假装成功
```

### E2 关键 JSON 原子写（MUST）

```text
settings.json
memories.json
quote-refs.json
outbox / cycles / inbound-seen
```

必须 tmp + fsync + rename，不能直接覆盖写。

损坏文件处理：

```text
保留 .corrupt-<timestamp>
记录路径
不静默当空库覆盖
```

### E3 数据所有权（MUST）

```text
长期记忆只有 memory-server 写
adapter 只通过 API/工具读写
settings 不作为第二密钥库
```

### E4 数据保留（MUST）

```text
不擅自删除用户数据
先跑 tools/data-retention-report.js
给用户清单和代价
用户批准后才删/归档
```

bridge-hang.log 启动时 >32MB 清空，faulthandler 单次转储；adapter/bridge crash log >8MB 清空。
轮转：`npm run data:prune`（默认 dry-run，`--apply` 才改文件）；失败 exit 1；`start-all.ps1` 启动前自动 --apply 一次；shadow 生成器 32MB 上限。

## 5. 测试与证据闸门

### T1 每次提交（MUST）

```text
npm test 全绿（runner 固定 --test-concurrency=4，避免并行超时误报）
新增/修改行为有定向测试
bug 修复必须有回归测试
```

CI 使用维护测试入口、隔离验收及控制台生产构建。测试启动路径见 [ACCEPTANCE.md](ACCEPTANCE.md)。

### T2 现有守卫（MUST）

```text
silent-catch-baseline   静默 catch 不回涨
adapter-size            adapter < 3,350 行
lib-size                plugins/lib 与 adapter/lib 模块 < 480 行
repo-hygiene            无绝对路径 / legacy import
identity-consistency    身份不漂移
quote-refs / quote-hit  引用路径不退化
single-instance         PID 锁
no-plaintext-provider-keys  config/settings 不得出现 provider key
gateway-env             config 不得出现 gateway inboundToken
```

### T3 live 证据（SHOULD）

涉及真实聊天/进程/平台时，必须分别给：

```text
单测
进程重启后 PID/health
真实消息/真实 API 响应
```

没有 live 时只能写“未 live 验证”，不能写“已通过”。

## 6. 文档同步

每次行为/契约/进程/数据变化（MUST）：

```text
CURRENT-STATE.md     当前真实状态
HANDOFF.md           当前任务快照 + 最近窗口
audits/              证据和事故，只追加不改旧结论
MEMORY-ROADMAP       目标/待办变化
```

规则：

```text
数字以脚本/命令实测为准
文档旧数字要明确标“历史核验”
审计不能悄悄改结论
过期文档归档，不从权威表硬删
```

## 7. 发布检查单

### 变更前

```text
[ ] 已读四份入口文档
[ ] 已确认改动边界和回滚点
[ ] 涉及密钥/数据/人格时已获得用户批准
```

### 变更后

```text
[ ] node --check / 语法
[ ] npm test 全绿
[ ] 定向测试通过
[ ] adapter/memory/console health 200
[ ] PID 确实变化（如重启）
[ ] 文档已更新
[ ] 没有把未验证写成已验证
```

### 发布后

```text
[ ] 真实链路一条（如适用）
[ ] 观察日志 5-10 分钟
[ ] 失败有 rollback 路径
```

## 8. 历史基线（2026-12-02）

| 指标 | 当前 |
|---|---:|
| npm test | 518/518 |
| adapter | 3,327 行 |
| 静默 catch 基线 | 187 |
| data 总量 | 300.6MB / 7,538 文件（含备份） |
| provider key | 4 个已迁用户 env；config/settings 已清 |
| gateway token | 已迁用户 env；config 已清 |
| 身份 | 哦鲸鲸 / 22 |
| 单实例锁 | 已启用 |
| 路径/legacy 守卫 | 已启用 |

## 9. 必须由用户决定的事

```text
轮换/删除密钥
删除/归档用户数据、日志、截图、备份
修改 persona 正文/示例/年龄
改变隐私/可见性策略
不可逆迁移
```

执行前 block 并问，不得先做后报。

## 10. 已知债务

```text
adapter 入口仍集中持有路由与会话编排，继续按职责拆分
media-cache resize 保持 spawnSync（用户 2026-12-03 接受最长 20s 阻塞风险）
811.5MB data 未清理（用户选择只体检）
persona 示例与 1-2 短泡规则冲突（需用户批准）
legacy 旧 bot/bilibili 重复未清理
一次性维护脚本仍有本机绝对路径
```

这些是已知债务，不是“已完成”；新增功能不得让债务继续扩大。
