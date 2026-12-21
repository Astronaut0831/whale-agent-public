# 鲸鲸 · Whale

DSH-native 多端陪伴机器人：微信、QQ、GUI 共用同一套人格与长期记忆。

> 状态：**自托管，不是克隆即用**。
> 目标平台：Windows 10/11 + DSH 0.3.x + 微信 4.x + SnowLuma OneBot。
> 微信走本机 UI/DB bridge；QQ 走个人号 SnowLuma transport-only。
>
> **第一次使用：看 [INSTALL.md](INSTALL.md)，按 5 步启动。**
> **本地 AI 模块（ComfyUI / FLUX / TTS / aimodels MCP）不在本仓库，属于可选的独立部署，见 [LOCAL-AI.md](docs/LOCAL-AI.md)。**

## 架构

微信和 QQ 经各自的 bridge 接入 `platform-adapter`。网关负责访问控制、会话路由和出站队列，DSH GUI 执行聊天回合。控制台和运维脚本负责服务管理。

[架构与职责地图](docs/architecture/CAPABILITY-MAP.md)记录完整链路、组件归属和探测口径。

## 已实现

- 微信私聊 / 群聊文本、图片、表情、文件
- 微信和 QQ 的消息轮次协调、旧回复取消和出站队列
- 群 @ / 群注意力 / 静默策略
- QQ 个人号（SnowLuma OneBot → transport-only）
- 主人 QQ 私聊映射到微信主人记忆 scope
- 长期记忆：episode、事实、来源、digest、叙事线、召回
- 人格只注入鲸鲸会话，不污染 coding / 工具会话
- 提醒、主动关心、群话题
- 动态 `/help`；控制台管理 `/listen`、`/online`、`/offline`、`/persona`
- 官方 QQ 插件已停用，避免第二套 agent

## 快速开始

> 更完整的 Windows 安装步骤、依赖说明和常见问题见 [INSTALL.md](INSTALL.md)。最短路径：

```powershell
npm run setup
# 编辑 config.json 并按 docs/PROFILES.md 准备四个 DSH profile
npm start
```

### 1. 配置

```powershell
Copy-Item config.example.json config.json
```

在 `config.json` 填写 `wechat.listen.groups`、`wechat.listen.privates` 和 `persona.master.wxids`。通过 Windows 用户环境或启动进程环境设置 `WHALE_DEEPSEEK_API_KEY` 和 `WHALE_WECHAT_INBOUND_TOKEN`。桥接与 adapter 使用同一个入站令牌。

`config.json`、`data/`、profile、数据库和日志都不入库。

### 2. DSH profiles

本仓库不包含机器专属 profile。需要准备：

```text
whale-agent          platform-adapter :8788
whale-headless       普通 headless：persona + memory
whale-headless-task  带 workspace 工具的 headless
web                  DSH GUI :3080
```

示例见 [`docs/PROFILES.md`](docs/PROFILES.md)。

### 3. 启动

按 Profiles 文档配置 DSH `web` profile 和目标聊天会话。启动器按需拉起 GUI。

```powershell
npm start
```

启动器会检查微信客户端、embedding、adapter 和 memory service，然后按需启动微信 bridge、已构建的控制台及 watchdog。首次部署可先按下一节构建控制台。服务恢复和探测口径见 [架构地图](docs/architecture/CAPABILITY-MAP.md#启动与恢复)。

用 `.\tools\check-status.ps1` 查看状态，`.\tools\stop-all.ps1` 暂停整栈。再次 `npm start` 会恢复整栈并保留手动停用的微信或 QQ 桥。计划任务只补 watchdog。旧实例迁移和残留处理见 [启停与恢复](docs/architecture/adr/0026-service-lifecycle.md)。

启用 QQ 时先单独启动 SnowLuma。外部 `qq-bridge` 默认位于工作区的 `research/qq-bridge`，也可通过 `QQ_BRIDGE_ROOT` 指定。

```text
D:\SnowLuma\launcher.bat           # :3000/:3001/:5099
cd <workspace>\research\qq-bridge
npm start                          # transport-only
```

### 4. 控制台

`npm start` 已经会顺带拉起控制台。手动启动只用于调试：

```powershell
cd tools/platform-console
npm ci
npm run build
npm start
```

打开 `http://127.0.0.1:3100`。

### 5. 健康检查

```powershell
npm run doctor
```

## 常用命令

```text
/help                    动态命令列表
/status                  运行状态（主人）
/mute /unmute            群闭麦
/talk 少|正常|多          群说话频率
/corpus on|off           群语料
/proactive on|off        群主动话题
/care on|off             主动关心
/remind                  提醒
/behavior /pref          行为与规矩
/facts /memory           长期记忆
/backup                  记忆快照
/task                    后台任务
/set /digest /usage      配置 / 摘要 / 用量
```

控制台专有：

```text
/listen /online /offline /persona
```

已移除：

```text
/agent /ls /sendfile /dl /run
```

文件/脚本操作交给 agent 工具；不再通过聊天命令执行。

## 测试

```powershell
npm test
npm run acceptance
npm ci --prefix tools/platform-console
npm run build --prefix tools/platform-console
```

CI 在 Ubuntu 和 Windows 上使用 Node 24。真实平台验收见 [ACCEPTANCE.md](docs/architecture/ACCEPTANCE.md)。

## 安全与边界

- 个人微信 / QQ 自动化都不是官方接口，有账号风险；只用小号测试。
- 微信 UIA 发送仍可能在不可靠窗口上回退前台；多账号时未确认窗口会拒绝发送。
- 控制台默认绑定 `127.0.0.1`，业务接口需要登录。公开健康探测只返回服务是否在线。
- QQ allowlist 默认拒绝，需在控制台显式允许群/私聊。
- 记忆按 scope 隔离：群与群、群与私聊不混；主人微信/QQ 私聊共享。

## 文档

- [记忆路线图](docs/architecture/MEMORY-ROADMAP.md)
- [安装指南](INSTALL.md)
- [本地 AI 模块边界](docs/LOCAL-AI.md)
- [Profiles](docs/PROFILES.md)
- [Gateway](docs/GATEWAY.md)
- [记忆理论对照](docs/memory-vs-brain.md)
- [GitHub 发布](docs/GITHUB.md)

## License

MIT
