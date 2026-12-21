# Whale Platform Console

多端控制台：监控为只读；接入页可编辑 QQ/微信 allowlist、平台上下线、全局人设。支持微信 bridge 和 QQ transport 的单项启停，进程管理委托给[统一入口](../../docs/architecture/adr/0026-service-lifecycle.md)。

```text
Vue 3 + Vite + TypeScript + Naive UI
Node HTTP server :3100
```

## 开发

```powershell
npm install
npm run dev
```

Vite 开发页在 `127.0.0.1:3101`，`/api` 代理到 `127.0.0.1:3100`。
同时另开一个终端：

```powershell
npm start
```

## 生产

```powershell
npm run build
cd ../..
npm start
```

打开：

```text
http://127.0.0.1:3100
```

## 数据源

```text
3080 DSH GUI
8788 platform-adapter /healthz 和 /api/bridge/status
8791 memory-server
8790 embedding
3000/3001 SnowLuma OneBot
5099 SnowLuma WebUI
data/bridge-ready.json 微信 bridge
research/qq-bridge/state/adapter-transport-status.json QQ transport
```

概览和操作按钮共用同一份状态快照。微信需要当前 PID 的有效心跳，QQ 需要当前实例的连接记录、OneBot 端口和最近轮询。活动证据超过 60 秒即失效。实际投递另行验证。

## API

```text
GET /api/status
GET /api/logs?source=adapter|wechatBridge|web|qqTransport&tail=80
GET /api/platforms
GET /api/access
GET /api/seen
PUT /api/access
GET /api/online
PUT /api/online
GET /api/persona
PUT /api/persona
```

`PUT /api/access` 只允许本机控制台代理到 adapter；adapter 侧仍要求 `x-bot-token`。

`GET /api/services` 显示整栈暂停、各桥暂停及运行情况。`POST /api/services/{name}/start` 与 `POST /api/services/{name}/stop` 仅支持 wechat-bridge 和 qq-transport。停止后暂停自动恢复。微信启动需确认机器人窗口，QQ 启动需 OneBot 在线。整栈暂停时从项目根目录显式恢复。

## SnowLuma

控制台不修改 SnowLuma，也不 iframe：

```text
右上角「打开 SnowLuma 控制台」→ 127.0.0.1:5099
```

## 环境变量

```text
CONSOLE_HOST        默认 127.0.0.1
CONSOLE_PORT        默认 3100
ADAPTER_URL         默认 http://127.0.0.1:8788
QQ_BRIDGE_ROOT      默认 <workspace>/research/qq-bridge
SNOWLUMA_URL        默认 http://127.0.0.1:5099
DSH_WEB_LOG         默认 ~/AppData/Local/dsh/web.log
```

第一版绑定 localhost；不要在没有鉴权的情况下把 `CONSOLE_HOST` 改成 `0.0.0.0`。

## 对话与记忆

- 身份管理 `/#identity` 支持跨平台账号和群规则。群内的机器人称呼仅对审核通过、显示身份且标记为其他机器人的账号生效。审批历史保留原记录，修改现行规则请进入群成员。
- 长期记忆 `/#facts` 分为记忆库、待核对和按消息溯源。会话范围可选接入配置中的账号和群，也能输入完整范围。历史时间按有效期筛选现有记录，无法还原被原地编辑前的原文。待核对页覆盖所有会话。
- 说话风格 `/#style` 至少需要十条评分，其中四至五星和一至二星各三条。语料提供正反例。生成时辅助模型会收到评分和语料中包含的上下文。应用时替换整版规则，默认不把示例带到聊天中。若选择启用示例，先检查原文是否适合所有会话。回退仅支持上一个版本，同时清除待审草稿。
- 共享黑话 `/#slang` 按平台、范围、词语区分词条。指定平台后可选 `global`、`group:群号`、`private:账号`。跨平台词条对各端可见。只有已确认且有含义的词条可进入聊天。拒绝保留证据，删除会移除记录。

### 从对话直接评分

进入「说话风格 → 给真实回复评分」，选择来源会话。待评分和已评分分别展示最近最多 100 条，搜索只筛选当前列表。选分立即保存，待评分自动切换下一条，已评分允许改分。勾选「一并保存前文」才会将对方的话随反馈保存。生成候选由用户单独触发，会使用已记录的高低分样本和语料，应用示例另需确认。

评分卡来自本地对话记录末尾 4 MiB，跳过截断、空回复、系统提示和部分敏感模式。过滤无法覆盖所有私人信息。主会话可能包括不同平台的主人私聊。列表不会证明消息已在 QQ 或微信送达。记录滑出窗口后仍可在反馈库中保留，反馈库上限 300 条。

### 说话风格的模型和报错

学习进度显示模型来源和配置状态。「已配置」仅代表本机配置齐全。点击「生成候选」才会向当前模型提交评分样本及语料，成功后可对照审核。模型调用最多等待 120 秒。生成、评分保存、语料保存、应用或回退失败时，弹窗保留到手动关闭。

默认在「模型设置」管理辅助模型。若旧配置里单独设置了 styleLlm 的地址、模型名或密钥，请为独立模型提供 WHALE_STYLE_API_KEY，或移除该覆盖以跟随辅助模型。独立服务不会借用辅助模型密钥。

### 2026-12-18 消息追踪与任务

- 运行概览显示适配器接口兼容性和部分数据文件大小。协议 2 只检查接口约定，不代表前后端来自同一个提交。
- 消息追踪从适配器收到已认证请求开始，最多保留最近 200 条，每条最多 32 个步骤。手动刷新。只在内存记录会话代号、时间和步骤。重启清空，按平台、会话键及轮次匹配气泡回执。异常筛选包含重试后恢复的失败。桥接端确认不等于对方已读。未转交适配器的消息、每次记忆召回的明细和模型内部过程不在此页。
- 任务页展示最近 30 项状态，可申请取消。QQ 主人私聊可用 `/task list`、`/task 指令`、`/task cancel 编号`。运行中取消无法保证操作立即停止。仅在本人控制的设备上使用控制台。
- 平台接入中按已添加的群选择参与倾向并保存。自然接话沿用宽松初筛，积极接梗增加可插话提示，减少插话过滤 MAYBE 并避免刚发言后继续插话，仅定向模式要求原生 @ 本体或明确回复。不会绕过对其他人的明确指向。
- 说话风格的真实回复可单独标注记忆表现。仅将回复摘要哈希、来源哈希、时间、标签和版本写入本机 memory-reply-feedback.json。再点同一标签撤销。只在原始配对可读取时显示，不提交给风格模型或直接写入事实。
- 人设正文和只读运行规则分开。写入前核对原文件版本，自动备份。群身份、风格版本和长期记忆从各自页面维护。
- 模型设置显示实际初筛模型、是否跟随辅助模型及配置警告。只保存非密钥信息，独立初筛使用服务商专用环境变量。测试按钮向当前生效的模型发送固定短句，可能消耗额度。独立配置缺失时会显示跟随状态。

初筛跟随辅助模型时使用独立的 8 秒总预算。独立初筛可设置 1 至 60 秒。首次判断和缩短上下文的重试共用一个截止时间，超时保持沉默并在消息追踪记为异常。规则直接处理的原生定向消息不等待模型初筛。队列等待、群消息观察和本体生成各自计时。
