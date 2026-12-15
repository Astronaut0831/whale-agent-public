# 鲸鲸系统架构与职责

这份地图描述组件边界、运行入口和状态所有权。启用与验收状态见 [CURRENT-STATE.md](CURRENT-STATE.md) 和 [ACCEPTANCE.md](ACCEPTANCE.md)。分层契约见 [STANDARDS.md](STANDARDS.md)，部署契约见 [PRODUCTION-STANDARDS.md](PRODUCTION-STANDARDS.md)。

## 消息主链路

```text
微信客户端 → 微信 bridge ─┐
                           ├→ adapter → GUI broker → DSH chat session
SnowLuma → QQ transport ──┘              ↑                │
                                         │           L2 上下文组装
                                       outbox ← 回复发布 ←┘
                                         │
                              对应平台 bridge 取件、发送、ACK
```

微信由本仓库的 Python bridge 读取消息并用 UIA 投递。QQ 由外部 `qq-bridge` 连接 SnowLuma，两端进入 adapter 后共用归一化、访问控制、去重、群判断、cycle 和回复发布。普通聊天走 GUI 会话，后台任务按 [任务执行契约](TASK-EXECUTION.md) 路由。聊天、任务和 coding 会话的生命周期见 [会话组织](SESSION-ORGANIZATION.md)。

## 组件与所有权

| 层 | 入口 | 负责 |
|---|---|---|
| L0 传输 | [微信 bridge](../../examples/wechatauto_bridge.py)、外部 QQ transport | 读入平台事件，提交 webhook，领取与发送本平台 outbox 项，报告发送结果 |
| L1 网关 | [platform-adapter](../../plugins/platform-adapter/index.js) | access、命令、会话路由、群准入、cycle 生命周期和 outbox 状态 |
| L2 上下文 | [whale-persona](../../plugins/whale-persona/index.js)、[whale-system-context](../../plugins/whale-system-context/index.js)、`whale-chat-budget` | 组装人格和动态上下文，管理聊天上下文预算 |
| L3 执行 | DSH GUI、DSH headless | 执行 chat 或 task 会话，调度模型和工具 |
| L4 记忆 | [记忆层契约](L4-MEMORY.md) | 记忆组件、持久状态和读写规则以该契约为准 |
| L5 控制面 | [控制台服务](../../tools/platform-console/server.mjs)、[运维入口](../../tools/start-all.ps1) | 身份验证、服务启停和健康检查，通过接口管理网关状态 |

adapter 是 `cycles.json`、`outbox.json` 和去重状态的写入者。bridge 通过 HTTP 取件与确认。adapter 的 HTTP 入口接入 [bridge-routes.js](../../plugins/platform-adapter/lib/bridge-routes.js)，出站状态由 [outbox.js](../../plugins/platform-adapter/lib/outbox.js) 持有，ACK 与 cycle 的关联由 [outbox-ack.js](../../plugins/platform-adapter/lib/outbox-ack.js) 持有。群策略和会话路由留在网关。投递状态和协议参见 [传输契约](L0-TRANSPORT.md)。

## 启动与恢复

| 组件 | 本机默认地址 | 启动或监管入口 | 探测口径 |
|---|---|---|---|
| DSH GUI | `:3080` | DSH web profile；watchdog 在监听消失时调用 GUI 重启器 | 端口监听、目标会话、真实执行分别验证 |
| adapter | `:8788` | `npm start`、watchdog 或显式 adapter 重启 | `GET /healthz` |
| 控制台 | `:3100` | launcher 与 watchdog；需要已构建的 `dist/` | `GET /api/health`，业务状态由登录后的 `GET /api/status` 提供 |
| memory service | `:8791` | launcher 与 watchdog | 进程监听；隔离验收调用实际 API |
| embedding service | `:8790` | launcher | 进程监听；模型能力通过调用验证 |
| 微信 bridge | 本机进程 | launcher、watchdog、控制台启动入口，共用 `data/bridge-stop.flag` | 进程、平台连接、实际发送分别验证 |
| QQ transport | 外部项目 | 手动启动、控制台启动，或由 watchdog 在找到 transport 入口时拉起 | 进程、OneBot 连接、实际发送分别验证 |

Windows 启动脚本共用 [runtime-services.ps1](../../tools/runtime-services.ps1) 的健康探测和环境变量加载。现有进程环境优先，缺项从 Windows 用户环境补齐。`WHALE_DEEPSEEK_API_KEY` 会映射为 DSH 读取的 `DEEPSEEK_API_KEY`。可用 `QQ_BRIDGE_ROOT` 给控制台和 watchdog 指定外部 QQ bridge 目录。

表格列出仓库支持的入口。并行监管、旧版停止脚本、运行状态口径及兼容入口的重叠见 [运维架构审计](audits/2026-12-13-runtime-ownership-review.md)。

## 变更定位

- 改收发协议或投递状态时，从 [传输契约](L0-TRANSPORT.md) 和 adapter 的 bridge 路由进入。
- 改启停、配置和健康检查时，从 `runtime-services.ps1` 及其调用者进入。部署参数见 [Profiles](../PROFILES.md)。
- 改聊天与后台任务行为时，先检查 [会话组织](SESSION-ORGANIZATION.md) 和 [任务执行](TASK-EXECUTION.md) 的边界。
- 旧能力地图中的调查和待办保留为 [历史快照](../../_archive/2026-12-13/docs/architecture/CAPABILITY-MAP.md)。
