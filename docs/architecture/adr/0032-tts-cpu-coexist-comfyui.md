# ADR-0032：语音 TTS 使用 CPU 1.7B，与 ComfyUI 共存

日期：2026-12-17
状态：accepted（用户指出不能接受语音与生图二选一）

## 背景

ADR-0031 的直连 TTS 在 ComfyUI 停止时可用，但 ComfyUI 进程运行时，8GB 显存下直连 1.7B 会访问冲突，实际上变成“语音和生图不能同时用”。用户明确拒绝这个限制。

## 决定

- `mcp__aimodels__text_to_speech` 固定向 `tts_direct.py` 传 `--device cpu`。
- CPU 使用 bf16（1.7B 模型约 3.4GB 内存占用）；`tts_direct.py` 仍保留 `--device cuda` 供手动使用。
- ComfyUI 继续只负责图像，GPU 显存不再与语音争用。

## 实测

```text
CPU bf16：模型加载 2.6s + 合成 25.6s，FLAC 成功
ComfyUI health=200 状态下，MCP text_to_speech 返回“成功，输出 1 个文件”
ComfyUI 之后仍为 200
```

## 后果

- 语音与 ComfyUI 可同时使用；不再要求关闭 ComfyUI。
- CPU 生成会占用 CPU 约 25 秒，极端 CPU 负载下可能更慢；GPU 路径保留为手动选项。
- MCP 代码需 GUI 重启加载；ADR-0031 中“语音时关闭 ComfyUI”的限制由本 ADR 取代。

## 回滚方式

将 MCP 的 `--device cpu` 移除（恢复 GPU）即可；`tts_direct.py` 的 `--device` 参数保留。
