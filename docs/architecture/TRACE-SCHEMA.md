# Trace Schema v1

日期：2026-12-04  
状态：ACTIVE（memory-server 已接；adapter 待接）  
适用：`src/trace.js`、memory-server 请求链

## 字段

```text
ts          epoch ms
traceId     8-80 [A-Za-z0-9_-]，来自 x-trace-id / x-request-id / UUID
component   memory | adapter | ...
event       request / request-error / ...
status      HTTP status，非请求事件可 0
durationMs  非负毫秒
```

## 传播

```text
入站：x-trace-id，其次 x-request-id，否则生成 UUID
出站：memory-server 同时回 x-trace-id 和 x-request-id
错误：data/trace.jsonl 追加一行，含 traceId/status/durationMs/error
```

## 约束

```text
不记录 token/key/消息正文
trace 写失败必须显式日志，不得静默 catch
状态码和 traceId 必须可关联同一请求
```

## 当前覆盖

```text
memory-server：已接（响应头 + 500 trace 行）
adapter：响应头 x-trace-id/x-request-id；内部日志附带 traceId（轻量，不写完整 row）
```
