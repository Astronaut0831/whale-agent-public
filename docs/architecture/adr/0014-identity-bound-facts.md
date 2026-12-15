# ADR-0014：身份绑定与人工审核的身份合并

日期：2026-11-27  
状态：accepted（基础实现已接；旧 fact 已受控迁移；身份候选待审核；live 未验收）  
影响：fact pass / memory-server / memory-tools / console / recall

## 背景

当前长期事实同时承担了三件事：

```text
subject   这条事实关于谁
audience  谁可以看到
scope     这条事实在哪个聊天产生
```

实现上 `origin.session` 和 `audience` 基本等于 scope，`subject` 只是从文本里正则猜出的字符串。结果是：

```text
主人核心事实写在哪个群/私聊 scope，就只属于那个 scope
QQ 和微信可能各记一份
模型只能靠昵称猜“是不是同一个人”
```

这与“一个自我 + 核心事实一体”的目标冲突。只在 scope 上做合并会泄漏隐私；只靠模型判断身份会误合并。

## 决策

### 1. 三个概念分离

```text
subject   事实关于谁（身份）
audience  谁可以看（披露）
scope     事实在哪里发生（证据/语境）
```

身份绑定不自动改变 audience，scope 也不再等于 audience。

### 2. 身份标识

canonical identity：

```text
owner                 主人（跨平台统一）
whale                 鲸鲸自己
relationship:owner    主人 × 鲸鲸
group:<platform>:<id> 群实体
other:<platform>:<id> 未确认统一的其他人
```

未确认前使用临时身份：

```text
platform:user:<id>
```

不能把昵称、头像、同名直接当 canonical identity。

### 3. audience

```text
self        所有聊天可见（鲸鲸自己的稳定事实）
owner       主人所有私聊/主 GUI 可见，任何群聊不可见
scope       只当前群/当前私聊可见
```

`owner` 是 fact 的披露级别，不是新 scope。  
群聊永不召回 `owner` facts；`self` facts 可进入所有聊天。

### 4. fact 必须带 subject/audience

fact pass 输出新增：

```text
subject: owner | whale | relationship | group | other
audience: self | owner | scope
```

规则：

```text
关于主人/关系的稳定事实 → subject=owner/relationship, audience=owner
关于鲸鲸自己的稳定事实 → subject=whale, audience=self
群内临时/群友/第三人 → subject=group/other, audience=scope
```

`memory_add` 只作人工纠正/覆盖，不作为长期事实主入口。

### 5. 身份合并必须审核

模型可以提出身份候选，但不能直接合并：

```text
identity_merge_candidate:
  id
  members: [{ platform, platformUserId, nickname, realName }]
  # 每个账号至少填 nickname 或 realName；两个都填也允许
  # 审核通过后 nickname/realName 都写入 identity.aliases
  evidence: [...]
  confidence
  affectedFactCount
  status: pending | approved | rejected | split
  proposedBy: fact-pass / model
  approvedBy: master
```

流程：

```text
fact pass 发现线索
→ 生成 pending candidate
→ 主人私聊通知 + :3100 “身份”页入队
→ master 审核
→ approved 才写 identity map / 重绑 fact
```

审核前：

```text
fact.subject 仍是 platform:user:<id>
不跨平台召回
不提升为 owner
```

审核通过：

```text
本地身份映射到 canonical identity
相关 fact 重绑 subject
写入 audit
```

审核拒绝/拆分：

```text
保持临时身份
记录 rejected/split
同一证据不重复高频打扰
```

### 6. 审批权限与证据

```text
只有 master 可以 approved/rejected/split
群友不能触发或批准身份合并
同名不能作为唯一证据
模型只能 propose，不能 commit
服务端拒绝未批准身份的 owner 绑定
```

强证据示例：

```text
主人明确绑定“这个号是我”
已在配置中的 master 平台账号
同一身份被主人多次确认
```

弱证据只能提示，不能自动通过：

```text
昵称相同
头像相同
同一群同时出现
```

### 7. 旧事实不自动迁移

已有 fact：

```text
subject 可能只是文本猜测
about 只是 user/her/relation/other
audience 等于旧 scope
```

不自动重绑、不自动提升 owner。  
只能通过受控迁移工具或人工审核逐批处理。

## 后果

好处：

```text
主人核心事实只存一份，不再按平台分裂
群聊仍隔离，不泄漏 owner facts
身份合并可审计、可拆分
模型只提议，人保留最终决定权
```

代价：

```text
需要身份注册表与候选表
需要 fact pass 输出 subject/audience
需要 console 身份审核页
需要迁移旧 fact
身份合并会带来额外审核负担
```

## 实施顺序

```text
1. 身份注册表 + candidate 数据模型（先不接模型）
2. console “身份”页 + 私聊通知
3. fact pass 输出 subject/audience，但只写 pending
4. recall 支持 owner/self/scope 过滤
5. master 审批事务：映射 + 重绑 + audit
6. 旧数据受控迁移
```

## 回滚

```text
停用身份合并：新 fact 继续临时 identity
恢复 recall：owner audience 不参与
保留 identity map 和 audit，不删除
```

## 验收

```text
QQ 主人私聊写入 owner fact → 微信主人私聊可召回
群聊不能召回 owner fact
self:whale 仍对所有聊天可见
未批准 candidate 不跨端
批准后只重绑 candidate 范围内 fact
rejected/split 不泄漏、不反复打扰
audit 可回滚
```

不满足以上任一项，不得说身份绑定已生效。
