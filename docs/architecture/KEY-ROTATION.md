# Provider key 轮换 Runbook

状态：ACTIVE  
适用：`WHALE_CFFF_API_KEY`、`WHALE_DEEPSEEK_API_KEY`、`WHALE_CONFLICT_JUDGE_API_KEY`、`WHALE_VISION_API_KEY`

## 0. 边界

Agent 可以做：

```text
检查 env 是否存在
设置新的用户环境变量（不打印值）
重启 adapter/memory/console
跑 health 和小请求验证
更新文档
```

Agent 不能做：

```text
登录 provider 后台吊销/创建 key
确认旧 key 是否已泄露
删除你要求保留的备份
```

`data/` 里含 key 的旧 `.bak` 已删除；这不等于旧 key 失效。

## 1. 轮换前

```text
[ ] 确认当前服务健康：npm run data:report 之外，node tools/health-check.js
[ ] 确认新 key 已在 provider 后台生成
[ ] 确认旧 key 还能用（用于回滚）
[ ] 不把 key 写进 config.json / settings.json / 聊天
```

## 2. 设置新 env

在 PowerShell 中逐条设置，**不要在命令行打印值**：

```powershell
[Environment]::SetEnvironmentVariable('WHALE_DEEPSEEK_API_KEY','<new>','User')
[Environment]::SetEnvironmentVariable('WHALE_CFFF_API_KEY','<new>','User')
[Environment]::SetEnvironmentVariable('WHALE_CONFLICT_JUDGE_API_KEY','<new>','User')
[Environment]::SetEnvironmentVariable('WHALE_VISION_API_KEY','<new>','User')
```

只轮换实际使用/泄露的那一个，不必四个一起换。

## 3. 重启并注入 env

从**已有旧环境变量**的 shell 启动时，先同步到当前进程：

```powershell
$env:WHALE_DEEPSEEK_API_KEY=[Environment]::GetEnvironmentVariable('WHALE_DEEPSEEK_API_KEY','User')
$env:WHALE_CFFF_API_KEY=[Environment]::GetEnvironmentVariable('WHALE_CFFF_API_KEY','User')
$env:WHALE_CONFLICT_JUDGE_API_KEY=[Environment]::GetEnvironmentVariable('WHALE_CONFLICT_JUDGE_API_KEY','User')
$env:WHALE_VISION_API_KEY=[Environment]::GetEnvironmentVariable('WHALE_VISION_API_KEY','User')
```

然后重启：

```text
adapter / memory / console
GUI 若加载了 env，也要重启
```

## 4. 验证

```text
[ ] node tools/health-check.js → 三服务 200
[ ] 触发一次最小 LLM 请求（不要发群消息）
[ ] 看 adapter/memory 日志无 401/403/insufficient
[ ] 确认 config/settings 仍无 sk- 明文
```

## 5. 吊销旧 key

验证通过后，在 provider 后台**删除/禁用旧 key**。  
先吊销再验证会造成不可用窗口；建议按“先新后旧”。

## 6. 回滚

如果新 key 失败：

```text
把 env 改回旧 key
重启 adapter/memory/console
跑 health
```

旧 key 在吊销前仍可用；一旦吊销，只能重新生成并更新 env。

## 7. 记录

```text
[ ] 更新 HANDOFF：轮换日期、轮换了哪些 env 名（不写值）
[ ] 更新本次审计状态
[ ] 不把 key 写入任何文件
```
