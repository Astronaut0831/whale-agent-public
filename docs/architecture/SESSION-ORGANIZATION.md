# Session 组织与 Task session 粒度

日期：2026-11-17  
状态：ACTIVE  
相关：[TASK-EXECUTION.md](TASK-EXECUTION.md) · [L1 审计](audits/2026-11-15-l1-gateway.md)

## 1. 当前盘点

```text
.dsh/sessions 总计约 141 个 session
```

主要的 workspace 分布：

```text
--D-dsh-workspace-untitled--              30
--D-dsh-workspace-chat-whale_gril--       29
--D-dsh-workspace-chat-whale--            24
--D-dsh-workspace-~8D85~7B97--            19
--D-dsh-workspace-chat--                  17
_no-cwd                                   12
--D-dsh-workspace-chat-QQ--                2
--D-dsh-workspace-study--                  2
...
```

鲸鲸当前活跃映射：

```text
runtime.guiSessionId = session-fcddc828-...（鲸鲸主会话）
chat-sessions.json   = 2 个群映射
```

## 2. 为什么不能直接“搬进统一文件夹”

DSH 的 session 存储路径和 workspace 绑定：

```text
.dsh/sessions/<workspace-slug>/session-<id>/session.v4.jsonl.zstd
```

session list、active handle、resume、workspace 归属都依赖这个位置。  
GUI 运行时直接移动目录会导致：

```text
session 从列表消失
resume/active write handle 找不到
chat-sessions.json 的 id 仍指向旧路径
```

所以：

```text
不要把正在使用的 .dsh/sessions 目录物理搬家
不要把 session.v4 文件移动到自建目录
```

## 3. 正确的“分类”方式

### 3.1 注册表，不是搬文件

新增一份逻辑索引：

```text
data/whale-sessions.json
```

字段：

```text
sessionId
kind: chat-main | chat-group | chat-private | task | coding
scope: gui:whale | wechat:g:... | task:...
title
createdAt
lastUsedAt
status: active | archived
```

它只记录分类，不改变 DSH 的物理路径。

### 3.2 新 session 统一 workspace

以后新建鲸鲸 session 用专用 workspace：

```text
<workspace>\chat\whale
```

不要继续在 `untitled`、`chat`、`chat/whale_gril` 之间随机创建。

已有旧 session 保留原地，逐步标 archived，不强行迁移。

### 3.3 人可读的入口

可以在 `data/whale-sessions/` 下放：

```text
index.md
links.json
```

只放元数据和路径，不放 session 文件本体。  
需要快捷方式时用 `.lnk` 或说明文件，不用目录 symlink 改 DSH 结构。

## 4. Task session 粒度

per-task 会给 session 列表带来持续膨胀。  
不建议默认 per-task。

建议：

```text
task:<owner> 或 task:<scope>
  一个长期 task session
  不注入聊天 persona
  任务 prompt 明确标记为后台任务
  任务之间共享执行上下文
```

当出现以下情况再轮换：

```text
task session 超过预算
任务类型差异很大
任务上下文互相污染
```

轮换 = 新建 task session 并更新注册表，旧 session 标 archived；不是删除 DSH 内部目录。

## 5. 当前 GUI workspace 命名

2026-11-16 已通过原生 `workspace/rename` 调整：

```text
whale       <workspace>\chat\whale
            鲸鲸聊天 / 群 / 未来 task session

whale-dev   <workspace>\chat
            鲸鲸开发、审计、编码会话

qq-legacy   C:\Users\<user>\.dsh-qqbot\workspace
            旧 QQ transport 会话，只归档不再新建
```

说明：

```text
whale 和 whale-dev 是语义上的两层
不强行合并成一个 workspace
因为二者 cwd / 工具工作区不同
```

QQ 当前不是走 `qq-legacy`：

```text
QQ → SnowLuma → adapter-transport → platform-adapter
   → 主人私聊复用 whale 的主会话
```

`qq-legacy` 只是旧 `.dsh-qqbot` 的历史工作区。

### 主会话重建

2026-11-16 新建了干净主会话：

```text
title: 鲸鲸
cwd: <workspace>\chat\whale
workspace: whale
```

旧主会话和“未分组”旧会话已归档：

```text
session-645d... 旧鲸鲸主会话
session-4944... 旧的损坏主会话
8 个未分组、未运行、未映射的旧会话
```

未分组 active 现在为 0。

## 6. 归档规则

使用 DSH 原生：

```text
workspace/archiveSession
workspace/unarchiveSession
```

不移动 session 文件。  
归档前必须确认：

```text
不在运行
不在 chat-sessions.json 映射
不是 runtime.guiSessionId
不是当前 pinned/正在使用
```

2026-11-16 已归档：

```text
qq-legacy 中 11 天未映射的“QQ 私聊（主人）”
旧主会话 / 旧损坏主会话
8 个未分组、未运行的旧会话
```

操作前备份：

```text
C:\Users\<user>\.dsh\storages\workspace.json.before-rename-archive
C:\Users\<user>\.dsh\storages\workspace.json.before-new-main-20261116
data\runtime.json.before-new-main-20261116
```

## 7. 更换主会话后的验证清单

桥接不是“显式拉 session”。链路是：

```text
bridge → adapter webhook
adapter 每条消息读取 runtime.guiSessionId
adapter → GUI broker → 目标 session
GUI → adapter outbox
bridge 轮询 outbox → 微信发送
```

所以换主会话只改“入站目标”，不会自动验证“出站发送”。

2026-11-16 换主会话后发生过一次：

```text
GUI 新主会话已生成回复（turn 1）
adapter 日志有 gui-broker
bridge 在补发私聊后 40 秒无“发送成功”
send_watchdog 强制重启 bridge
用户侧表现为“私聊没回”
```

这不是 session 路由失败，是出站 bridge 卡住。  
换主会话必须按顺序验证：

```text
1. 新 session agentAvailable=true
2. 新 session 在目标 workspace.sessionIds 中
3. runtime.guiSessionId 已切换
4. 发一条测试消息，adapter 出现 gui-broker（新 sessionId）
5. outbox 出现对应气泡
6. bridge 出现“发送成功”
7. 最后才归档旧主会话
```

任何一步没通过，不能宣布“主会话切换完成”。

## 8. 结论

```text
不搬正在使用的 .dsh session 目录
用 workspace/rename + workspace/archiveSession
主会话用 workspaceId 创建，避免“未分组”
换主会话后必须验证 adapter + GUI + outbox + bridge
```

## 9. Session Kind Registry

显式类型登记：

```text
data/session-kinds.json
{
  "bySession": {
    "session-...": {
      "kind": "chat | task | coding",
      "scope": "...",
      "title": "...",
      "source": "adapter | migration",
      "createdAt": ...,
      "updatedAt": ...
    }
  }
}
```

规则：

```text
chat   → persona / system-context / memory / budget
task   → task prompt，不注入聊天 persona，不写长期记忆
coding → 不注入鲸鲸 persona，不写记忆
unknown → 不注入、不写记忆
```

写入者：

```text
adapter 启动 / 创建 main、群、私聊、task 时
tools/migrate-session-kinds.mjs 补历史 session
```

读取者：

```text
whale-persona
whale-system-context
whale-memory-core
whale-memory-tools
whale-chat-budget
```

决策记录：

- [ADR-0001 session kind registry](adr/0001-session-kind-registry.md)

