# ADR-0026 Windows 服务启停与自动恢复

2026-12-15 · 已采纳，已完成隔离验证。现网加载情况待发布窗口确认。

## 决策

[运维审计](../audits/2026-12-13-runtime-ownership-review.md)发现，旧停机脚本围绕 8787 收尾，多个监管入口可以互相抵消。保留 Windows 脚本和桌面会话，按以下方式分工。

| 入口 | 职责 |
|---|---|
| 根目录 npm start / tools/start-all.ps1 | 显式恢复整栈，按需打开微信客户端，执行一轮检查，确保 watchdog 已启动 |
| tools/stop-all.ps1 | 先写暂停，再停 watchdog、旧 GUI 监管器、控制台、微信与 QQ 桥、GUI、adapter、memory、embedding。逐项返回结果 |
| WhaleBotMaintenance | 安装后每五分钟通过 start-all-hidden.vbs 传入 -Automatic，仅补 watchdog。-Quiet 只控制输出 |
| adapter-watchdog.ps1 | 唯一周期恢复者。首次检查微信客户端，随后每轮结束等待 60 秒。沿用旧版单实例锁 |
| 控制台、重启脚本、批处理 | 向 [manage-services.ps1](../../../tools/manage-services.ps1) 发单次请求。旧 GUI supervisor 入口仅请求启动 watchdog |
| [service-lifecycle.ps1](../../../tools/service-lifecycle.ps1) | 在共享互斥锁内检查暂停、进程归属及端口，按需调用 [单服务宿主](../../../tools/run-managed-service.ps1)。宿主启动前复查暂停，无自重启循环 |

## 操作与判读

在项目根目录的 Windows PowerShell 中按需选择一项操作。

| 目的 | 命令 |
|---|---|
| 查看状态 | `.\tools\check-status.ps1` |
| 整栈暂停 | `.\tools\stop-all.ps1` |
| 显式恢复 | `npm start` |
| 仅暂停 QQ | `.\tools\manage-services.ps1 -Action stop -Service qq-transport` |
| 仅恢复 QQ | `.\tools\manage-services.ps1 -Action start -Service qq-transport` |
| 微信暂停或恢复 | 上两条命令换成 `wechat-bridge`。优先用控制台确认仅保留机器人号窗口 |
| 请求重启 GUI | `.\tools\manage-services.ps1 -Action restart -Service gui` |

- 整栈暂停保存在 `data/stack-stop.flag`。单桥暂停分别保存在 `data/bridge-stop.flag` 和 `data/qq-stop.flag`。全栈恢复保留单桥暂停，单桥显式启动只解除自己的暂停。重启、计划任务和 watchdog 均不得解除暂停。即使有残留进程也保留标记。
- 默认保留微信客户端、外部 SnowLuma 与旧 8787 服务。仅显式传入 `-IncludeWeChat` 才额外结束所有可访问的 Weixin 进程，包含其他账号。整栈停止会强制结束受管进程，维护前先检查执行中任务和待发送队列。
- `stackStopped` 与每项 `stopFlag` 表示意图。`running` 包含疑似进程和已有监听，`listening` 是端口信号，`verifiedPids` 表示匹配进程及可追溯子进程。`unverified` 提醒归属不明。`started` 只确认宿主已创建。端口、HTTP 健康、平台连接和实际收发分别按[能力地图](../CAPABILITY-MAP.md#启动与恢复)检查。已有进程卡住时需要人工诊断。
- 遇到 `occupied` 或 `remaining`，先确认启动来源，通过原入口清理后重试。没有匹配进程的监听端口不会触发强杀。停止前复核 PID、创建时间和命令行。监管器只停自身，避免提前结束其他服务。可选 QQ 脚本或控制台构建缺失会单项返回 `unavailable`。adapter 缺少密钥时整栈启动返回失败。
- GUI 兼容 gui-reload-request 或同时出现的 gui-reload-pending 与 gui-reload-done。受理重启后清除相应文件，失败保留供后续重试。状态中的 legacyGuiSupervisor 为真时跳过 GUI 自动恢复。重启脚本返回受理结果，另查 3080 和目标会话。watchdog 诊断写入 data/adapter-watchdog.log。

## 状态证据

- 进程创建时间 startedAt 使用毫秒时间戳。控制台每轮只请求一次 /api/status，服务操作后重新读取。/api/services 保留兼容。读不到生命周期快照时保留端口与 HTTP 诊断，服务状态显示未知。
- adapter 的 GET /api/bridge/status 沿用令牌检查。只在内存保留最近微信心跳的时间、PID 和布尔状态，以及 QQ 最近一次出站轮询时间。重启后重新积累证据。平台上下线开关独立于传输状态。
- 微信 ready 文件需匹配当前实例的 PID 和创建时间。还需 60 秒内同 PID 的心跳、监听线程和窗口可用、未休眠且账号已确认。旧桥缺 PID 时保守显示等待心跳。
- QQ 状态文件按事件更新，空闲时可能长期不变。需本次实例的已登录连接记录、OneBot 两端口可达及 60 秒内的 QQ 轮询。轮询是间接证据，无法证明实际投递。任何桥暂停后均不会报告就绪。
- doctor 复用进程归属、监听和暂停信息，单桥暂停且无残留视为符合预期。整栈暂停会使运行检查失败。心跳缺失不会触发强制重启。

## 迁移及回退

1. 更新脚本不会替换已加载的旧循环。发布前记录状态、原计划任务与启动目录，核对旧 GUI supervisor、旧批处理、外部 QQ 自启及直接调用 start-all 的自定义任务。自定义定时入口应改用带 -Automatic 的入口。当前方案按单机单栈设计，DSH whale-agent 和 web 3080 profile 应由本栈独占。
2. 在维护窗口用新版 stop-all 暂停并核查残留。使用相对路径启动的旧桥或手动启动的服务可能无法确认归属。旧代码或外部自启可能忽略暂停文件，须单独处理。确认单桥意图后显式启动，核查各服务状态与探测结果，再做真实收发验收。
3. 需要回退时，暂停新栈并保留标记记录，一并回退入口、共享脚本和控制台构建，恢复原计划任务配置。旧版本可能忽略整栈和 QQ 暂停，恢复监管前先核对人工停用清单。无需迁移记忆或出站数据。
