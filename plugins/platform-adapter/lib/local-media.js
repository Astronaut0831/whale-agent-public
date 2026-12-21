import fs from 'node:fs';
import path from 'node:path';

/** Validate a local media request and enqueue it for the target chat. */
export function enqueueLocalMedia({ body = {}, enqueue, allowedRoot = 'D:/AI/out' } = {}) {
  const m = String(body.scope || '').match(/^(wechat|qq):([gu]):(.+)$/);
  if (!m) return { status: 400, body: { ok: false, error: 'media needs a chat scope' } };
  const platform = m[1];
  let kind = ['image', 'file', 'record'].includes(body.kind) ? body.kind : 'file';
  const file = path.resolve(String(body.file || ''));
  const allowed = path.resolve(String(allowedRoot));
  if (!file.startsWith(allowed + path.sep)) return { status: 400, body: { ok: false, error: 'file outside local media root' } };
  if (!fs.existsSync(file)) return { status: 404, body: { ok: false, error: 'file not found' } };
  if (kind === 'record' && platform !== 'qq') {
    return { status: 400, body: { ok: false, error: 'native voice record is QQ-only; use kind=file for WeChat' } };
  }
  // QQ TTS output arrives as FLAC/WAV from the local MCP. Promote it to a
  // native record so the existing send_local_media path delivers voice.
  if (platform === 'qq' && kind === 'file' && /\.(flac|wav|amr|silk|ogg|mp3|m4a)$/i.test(file)) kind = 'record';
  const chatType = m[2] === 'g' ? 'group' : 'private';
  const id = enqueue({ platform: m[1], chatId: m[3], chatType, kind, file, text: String(body.text || ''), meta: { temporary: true } });
  return { status: 200, body: { ok: true, id, kind } };
}
