# ADR-0031：鲸鲸 TTS 直连本地 Qwen3-TTS，不经 ComfyUI

日期：2026-12-17
状态：accepted（用户 2026-12-17 提出方向）

## 背景

鲸鲸的 `mcp__aimodels__text_to_speech` 原先通过 `D:\AI\tts.py` 提交 ComfyUI 工作流。语音链路因此依赖图生图服务；ComfyUI 未启动时 TTS 失败，且 1.7B 模型与 ComfyUI 在 8GB 显存上多次加载冲突/崩溃。用户明确要求“鲸鲸发语音不走 ComfyUI”。

## 决定

- 新增 `D:\AI\tts_direct.py`：直接导入 `qwen_tts`，加载本地 `Qwen3-TTS-12Hz-1.7B-Base`，调用 `generate_voice_clone` 输出 FLAC；不访问 ComfyUI HTTP。
- `D:\AI\mcp\aimodels_server.py` 的 `text_to_speech` 改为调用 `tts_direct.py`，不再调用 `_ensure()`。
- 生图/编辑/换脸继续走 ComfyUI；ComfyUI 状态检查工具不变。
- 0.6B 模型和预设音色已删除，TTS 只支持带 `ref_audio + ref_text` 的克隆。

## 替代方案

- 保留 ComfyUI 路径：与现有服务强耦合，8GB 下不稳定，否决。
- 常驻 Python TTS 服务：可减少加载时间，但仍与 ComfyUI 争用显存，暂不引入。
- CPU 回退：可避免显存冲突，但 1.7B CPU 生成延迟过高，暂未采用。

## 后果

- ComfyUI 不启动时，鲸鲸语音可独立生成；已用 1.7B + 中文 v4 参考实测成功（加载约 8s、合成约 24s）。
- ComfyUI 进程占用显存时，直连 1.7B 在 8GB 机器上会崩溃；当前需语音前不运行 ComfyUI（或后续另做互斥/CPU 回退）。
- MCP 代码改动需 GUI 重启才能被鲸鲸实际加载；`tts_direct.py` 与 MCP 包装函数已分别实测。
- 回滚：将 `text_to_speech` 改回 `_run("tts.py", args)` 并恢复 `_ensure()`；`tts.py` 与 ComfyUI 工作流保留。

## 回滚方式

编辑 `D:\AI\mcp\aimodels_server.py` 的 `text_to_speech`，恢复 `_ensure()` 和 `tts.py` 调用；无需恢复已删除的 0.6B 模型（回滚 0.6B 需重新下载）。
