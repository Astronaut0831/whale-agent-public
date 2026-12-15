# ADR-0019：媒体库所有权

日期：2026-12-01  
状态：accepted（设计；当前 adapter 直写为迁移债）  
影响：adapter、media tool、backup、delete

## 背景

当前 `media_remember_current` 由 adapter 直接写 `data/media-library`。  
媒体不是 fact，但仍是长期数据；所有权不清会导致清理/备份/删除分散。

## 决策

```text
adapter：只负责入站/出站，传 buffer/path
media-store：临时缓存、长期库、TTL、删除、备份
工具：调用 media-store API
```

边界：

```text
adapter 不决定哪张图长期保留
media-store 不生成记忆 fact
media 引用进入 Experience/Claim 时只带 id
```

## 迁移

```text
阶段 1：保持当前 adapter 直写，标 migration debt
阶段 2：media-store API 接管写路径
阶段 3：adapter 只传 path/buffer
```

## 后果

```text
优点：生命周期/删除/备份统一
代价：多一个服务接口
风险：迁移期双写不一致
```
