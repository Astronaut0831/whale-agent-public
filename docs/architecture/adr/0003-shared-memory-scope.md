# ADR-0003：共享 Memory Scope Resolver

日期：2026-11-16  
状态：accepted  
影响：adapter / memory-core / memory-tools / system-context

## 背景

scope 曾在四处各自实现：

```text
adapter.scopeFor()
memory-core.resolveScope()
memory-tools.resolveScope()
system-context.scopeForSession()
```

同一个 session 可能在不同层得到不同 scope，导致：

```text
纠正写入 gui:whale，召回读 wechat:u
群记忆和私聊记忆串
QQ 主人私聊与 GUI 主会话分裂
```

## 决定

建立唯一入口：

```text
plugins/lib/scope.js
  resolveScope({ sessionId, targetSessionId, platform, chatType, chatId, isMaster, kind, scope })
```

规则：

```text
target / 主人私聊 → gui:whale
群 → platform:g:chatId
非主人私聊 → platform:u:chatId
task / coding / 未映射 → 空
```

所有层只调用它，不直接拼 scope 字符串。  
adapter 的命令/摘要路径也使用同一函数。

## 替代方案

1. 继续约定：已证明会产生 scope 分裂。
2. 每个插件自行读取 session kind：重复且难保证一致。
3. 把 scope 写进 session header：DSH 不提供该扩展。

## 后果

好处：

```text
一处规则
群/私聊/owner/task 边界可测
纠正和召回使用同一 scope
```

代价：

```text
所有插件依赖共享模块
新增 session 类型时必须更新规则
```

## 回滚

```text
恢复各插件旧 scope 拼接
删除 plugins/lib/scope.js
```

回滚只影响记忆归属，不移动 session 文件。
