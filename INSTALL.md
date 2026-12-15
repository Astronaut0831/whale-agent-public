# 安装与首次运行

这是一个 **Windows 自托管项目**，不是克隆即用的 SaaS。最短路径先让 GUI 和控制台跑起来，再按需接入微信 / QQ。

## 你需要

```text
Windows 10/11
Node.js 22+（推荐 24）
DSH 0.3.x（命令行 dsh 可用）
Git（或用 GitHub Download ZIP）
```

微信 / QQ 是可选平台；没有它们，仍可以使用 GUI 聊天、记忆和控制台。

## 1. 获取代码

```powershell
git clone https://github.com/Astronaut0831/whale-agent-public.git
cd whale-agent-public
```

也可以下载 ZIP 后解压。项目目录不要放在带中文/空格的路径下，避免微信 bridge 和子进程路径解析问题。

## 2. 一键准备

```powershell
npm run setup
```

它会：

```text
检查 Node / npm / dsh
安装根依赖
构建 tools/platform-console 控制台
如果 config.json 不存在，复制 config.example.json
创建 data/ 目录
检查四个 DSH profile 是否存在
```

如果缺少 profile，脚本会提示你先按 [`docs/PROFILES.md`](docs/PROFILES.md) 创建；这是本项目唯一需要手工完成的机器专属步骤。

如果不想自动安装，等价命令是：

```powershell
npm install
npm ci --prefix tools/platform-console
npm run build --prefix tools/platform-console
Copy-Item config.example.json config.json
```

## 3. 配置

编辑 `config.json`：

```text
persona.master.wxids      你的微信 wxid（主人）
wechat.listen.groups      允许的群
wechat.listen.privates    允许的私聊
```

不要把 `config.json`、`data/`、`personas/` 提交到 git。

通过 Windows 用户环境变量设置密钥（不要写进 config）：

```powershell
[Environment]::SetEnvironmentVariable('WHALE_DEEPSEEK_API_KEY', '<你的 DeepSeek key>', 'User')
[Environment]::SetEnvironmentVariable('WHALE_WECHAT_INBOUND_TOKEN', '<桥接与 adapter 共用的随机 token>', 'User')
```

重新打开终端后让新环境生效。

## 4. DSH profiles

本仓库不包含机器专属 profile。按 [`docs/PROFILES.md`](docs/PROFILES.md) 准备：

```text
whale-agent          platform-adapter :8788
whale-headless       普通微信消息：persona + memory
whale-headless-task  带 workspace 工具的 task
web                  GUI :3080
```

至少先准备 `web`、`whale-agent`、`whale-headless`、`whale-headless-task` 四个目录。检查：

```powershell
dsh --profile web --dump-config
dsh --profile whale-headless --dump-config
```

## 5. 启动

```powershell
npm start
```

启动器会按需启动 adapter、memory、embedding、GUI、微信 bridge、QQ transport、控制台和 watchdog。首次启动建议先看：

```powershell
npm run doctor
```

打开控制台：

```text
http://127.0.0.1:3100
```

控制台业务接口需要登录；公开健康接口只返回服务状态。

## 可选：微信 / QQ

- 微信：需要微信 4.x，本机 UI/DB bridge；只用小号测试。
- QQ：需要 SnowLuma 的 OneBot HTTP 3000 / WS 3001 在线，然后启动外部
  `research/qq-bridge`：

```powershell
cd <workspace>\research\qq-bridge
npm start
```

外部 QQ transport 不在本仓库内；可用 `QQ_BRIDGE_ROOT` 指定路径。

## 本地 AI 模块（不在本仓库范围内）

默认安装**不包含**、也不需要：

```text
ComfyUI / Z-Image / FLUX.2
Qwen3-TTS
ReActor 换脸
D:\AI\ 本地模型脚本
aimodels MCP server（本地生图/编辑/换脸/配音）
```

这些属于独立的外部部署，仓库不提供模型、权重或启动器，也不对其安全/许可/资源使用负责。
不安装它们时，核心聊天、记忆、控制台正常运行；相关图片/语音工具不可用或返回“服务没起”。

如果你自己另外部署，可把本仓库当作可选调用方；详见 [LOCAL-AI.md](LOCAL-AI.md)。

## 常见问题

**找不到 `dsh`**：先按 DSH 的安装方式安装 0.3.x，并确认 `dsh --version` 可用。

**缺 profile**：看 `docs/PROFILES.md`，四个 profile 都需要各自的 `package.json` 和 `cordis.patch.yml`。

**控制台打不开**：先确认 `npm run setup` 已构建 `tools/platform-console/dist`。

**端口被占用**：确认 3080 / 3100 / 8788 / 8791 没有被其他进程占用。

**微信 bridge 找不到数据库**：关闭微信再重开，或检查 `config.json` 的微信目录配置；不要同时运行多个 bridge 实例。
