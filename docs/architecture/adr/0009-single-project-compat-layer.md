# ADR-0009：一个 DSH 主项目 + 兼容层

日期：2026-11-17  
状态：accepted；DEAD src 已归档；ACTIVE 22 保留  
影响：src / plugins / tools / legacy 的归属

## 背景

旧 bot 进程已经不在运行路径，但 DSH 仍依赖部分 `src/` 模块：

```text
adapter：config / llm / prefs / stickers / stickerService / usb / attention
memory-server：memories / digestCore / factCore / factSplit / quoteSpan /
               reconsolidate / memoryBackup / narrative / selfnote / embed /
               vec / tombstones / memoryConsolidate
```

`src/` 同时混着：

```text
仍在用的共享模块
已死的旧 bot 模块
```

继续把它叫“旧 bot 世界”会导致错误判断：要么误删运行依赖，要么为了目录纯洁性做无意义重写。

## 决策

项目按一个 DSH 主项目管理，`src/` 保留为共享/兼容层。

不要求：

```text
运行路径零 src/ import
所有旧模块重写成插件
```

## 模块边界

```text
DSH 生命周期代码（ctx/agent/tools/systemPrompt/session） → plugins/
长运行服务 / worker / bridge / CLI                      → tools/
纯共享算法 / 数据模块 / 兼容函数                         → src/
历史归档                                                → legacy/ 或 _archive
```

新代码不得把 DSH 生命周期逻辑塞进 `src/`。  
纯共享模块可以继续放 `src/`，但必须有明确消费者和测试。

## `src/` 当前分类

```text
ACTIVE     22
DEAD       15
TEST-ONLY   0
```

ACTIVE：

```text
attention / config / llm
memories / digestCore / factCore / factSplit / quoteSpan
memoryConsolidate / memoryBackup / narrative / selfnote
reconsolidate / embed / vec / tombstones / logfile
features / prefs
stickers / stickerService / usb
```

DEAD：

```text
adapters/gateway
agent-bridge
budget
db
logger
master
mediaCache
memory
outbox
persona
personaStore
presets
tools
websearch
workspace
```

## DEAD 文件归档判定

证据：

```text
15 个文件均为 git tracked
ACTIVE 代码引用：0
测试引用：0
动态 require/import：0（动态加载只指向 QQ SDK，不指向这些文件）
legacy/src-bot.js 的引用属于归档代码，不参与运行
```

判定：

| 文件 | 旧职责 | 归档判定 |
|---|---|---|
| `adapters/gateway` | 旧 HTTP 网关 | 可归档 |
| `agent-bridge` | 旧 headless agent 桥 | 可归档 |
| `budget` | 旧 token 预算 | 可归档 |
| `db` | 旧 bot SQLite | 可归档 |
| `logger` | 旧日志实现 | 可归档 |
| `master` | 旧主人身份判断 | 可归档 |
| `mediaCache` | 旧媒体缓存清理 | 可归档 |
| `memory` | 旧 Store（store.json） | 可归档 |
| `outbox` | 旧下行队列 | 可归档 |
| `persona` | 旧 bot 人设 | 可归档 |
| `personaStore` | 旧人设持久化 | 可归档 |
| `presets` | 旧人设预设 | 可归档 |
| `tools` | 旧本地工具注册 | 可归档 |
| `websearch` | 旧 Bing 检索 | 可归档（config 的 websearch 键另行清理） |
| `workspace` | 旧文件空间 | 可归档 |

结论：

```text
2026-11-17 02:30 已归档
目标：_archive/2026-11-17/whale_gril/src-dead/
15 个文件，约 169 KB
git 历史保留
src/ 剩余 22 个 ACTIVE 模块
全量测试 135/135
```

## `legacy/`

只作为历史归档，不参与运行路径。  
需要旧行为时从 git 历史恢复整个旧栈，不直接把归档副本当运行代码。

## 迁移方式

不搞大爆炸：

```text
1. 文档/边界归位
2. 低风险清理死代码
3. 按自然归属逐步迁移 active 模块
4. 只迁边界明显的，不为纯洁性重写
```

## 验收

```text
运行路径不被破坏
测试通过
CURRENT-STATE 不再出现“两个世界”
CAPABILITY-MAP 能解释 src/ 的兼容层定位
legacy/ 不参与运行
```

## 相关

- [CURRENT-STATE.md](../CURRENT-STATE.md)
- [CAPABILITY-MAP.md](../CAPABILITY-MAP.md)
- [STANDARDS.md](../STANDARDS.md) S23
