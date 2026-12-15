# Canonical Fact Store v1

日期：2026-12-03
状态：DRAFT（等待迁移验收）
所有者：memory-server
相关：[MEMORY-ROADMAP](../architecture/MEMORY-ROADMAP.md) · [L4-MEMORY](../architecture/L4-MEMORY.md)

## 1. 目标

把长期事实从“历史累积文件”收敛为可解释的 canonical store：

```text
每条 active fact 都能回答：关于谁、在哪个 scope、从哪条 episode 来、是否可召回
```

旧数据不是兼容目标。能重建的进入 v1，不能证明来源的进入 quarantine，随后按清单淘汰。

## 2. 记录契约

### 必需

```text
id             稳定 id
scope          唯一 scope（由 scope resolver 生成）
text           非空事实文本
state          active | superseded | deleted
recordedAt     写入时间
sourceStatus   complete | partial | legacy-missing | agent-unverified
```

### active 额外必需

```text
source.episodeId    来源 episode
source.quote        原文证据（可截断，但必须可回溯）
source.msgIds       at least one，或显式空数组 + sourceStatus=partial
subjectId / audience  有身份/可见性语义时必须存在
```

### 可召回条件

```text
state === active
sourceStatus !== legacy-missing
scope 合法（非 test/probe/compact）
text 非空
```

`legacy-missing` 默认只作为历史证据，不进入 auto recall；master 可逐条批准。

## 3. Scope 规则

只允许：

```text
gui:whale
self:whale
qq:g:<id> / qq:u:<id>
wechat:g:<id> / wechat:u:<id>
```

禁止作为长期事实 scope：

```text
autonomy-* / *probe* / *accept:compact* / p4-* / test-*
```

同一数字 chatId 同时出现 `qq:g:` 与 `wechat:g:` 时，不自动合并；记录为 quarantine 观察项，先查平台来源。

## 4. 迁移策略

```text
1. 只读审计：分类 active / non-active / source / scope / duplicate
2. 生成删除清单：非 active、test scope、legacy-missing 且无 episode
3. 导出 + 备份 + dry-run
4. 从 episode/fact-pass 重建 active
5. diff 抽样
6. 切换 canonical store
7. 归档旧文件；确认后删除
```

任何一步失败都可以回退到备份目录，不覆盖原 `memories.json` 直到切换点。

## 5. 验收

```text
active 无 test/probe scope
active 无 legacy-missing 进入 auto recall
active 无空 text
来源覆盖率可解释
replay/recall 不出现跨 scope
旧数据删除有 manifest 和备份
```
