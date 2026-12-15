# ADR-0006：全局 Self Timeline

日期：2026-11-16  
状态：accepted  
影响：memory-tools / system-context / persona

## 背景

她可以有自己的虚构生活，但必须前后一致：

```text
群聊里说“最近在看书”
私聊里不能变成“我从不看书”
compaction 之后也要记得自己说过什么
```

现有结构不够：

```text
selfnotes.json   自我反思，不是生活经历
narrative.json   按 session 分开
memory tools     绑定当前 chat scope
```

因此群聊和私聊各记各的，会割裂。

## 决定

新增全局 self scope：

```text
self:whale
```

存储复用 `memories.json`，不新建存储。

写入：

```text
memory_add_self
→ /add
→ scope=self:whale
→ about=her
```

读取：

```text
whale-system-context
→ 读取 self:whale 的 active items
→ 注入所有 chat context
```

规则：

```text
只记稳定的、以后会再提的个人状态
临时状态可以变，但变化要连续
一旦说出口，就当真实经历过
```

## 替代方案

1. 写进 selfnotes：语义混乱，selfnotes 是反思不是生活。
2. 每个群/私聊单独记：跨会话会割裂。
3. 只靠 prompt：compaction/跨会话后必忘。

## 后果

好处：

```text
群聊/私聊共享同一条 self timeline
虚构生活可延续
不改变现有 memory 语义
```

代价：

```text
多一个工具
system-context 多读一个文件
需要 GUI 重启加载
```

## 回滚

```text
停用 memory_add_self
system-context 不再注入 self:whale
memories.json 中 self:whale 保留，不删除
```
