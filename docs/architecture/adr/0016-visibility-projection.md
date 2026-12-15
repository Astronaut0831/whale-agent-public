# ADR-0016：Visibility Projection

日期：2026-12-01  
状态：accepted（设计；未实现）  
影响：L2 context、L4 memory、identity、disclosure

## 背景

旧约束是 scope 隔离：

```text
群是群，私聊是私聊
群内容不能随便进私聊
```

新目标是多端连续：一份经历，多处可见。  
直接共享原文会泄漏；完全隔离会割裂。

## 决策

### 1. 两层分离

```text
Experience 可以统一
Projection 必须按 audience 计算
```

不把“统一记忆”实现成“所有 scope 明文共享”。

### 2. audience

```text
owner       主人私聊 / 主 GUI
group:<id>  当前群
private:<id> 当前私聊
self        仅她自己的叙事/工作记忆
```

### 3. 投影规则

```text
默认拒绝跨 scope 原文
普通内容：她可以判断是否转述
secret / 第三方隐私 / 明确禁止外传：硬拒绝
投影在生成时计算，不写回 Experience
```

### 4. 知道 ≠ 说

```text
召回可以知道
注入/复述必须过 projection
原话默认不跨 scope
```

### 5. 记录

```text
每次拒绝/脱敏写 reason
不把被拒绝的原文写进投影结果
```

## 后果

```text
优点：连续性与隐私可同时成立
代价：每次生成多一层判断
风险：projection 规则错误会导致泄漏或过度封闭
```

## 未决

```text
普通内容跨 scope 是否需她显式判断
第三方姓名的默认脱敏级别
投影日志保留期
```
