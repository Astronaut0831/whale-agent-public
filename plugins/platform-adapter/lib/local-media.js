import fs from 'node:fs';
import path from 'node:path';

/** Validate a local media request and enqueue it for the target chat. */
export function enqueueLocalMedia({ body = {}, enqueue, allowedRoot = 'D:/AI/out' } = {}) {
  const m = String(body.scope || '').match(/^(wechat|qq):([gu]):(.+)$/);
  if (!m) return { status: 400, body: { ok: false, error: 'media needs a chat scope' } };
  const kind = ['image', 'file', 'record'].includes(body.kind) ? body.kind : 'file';
  const file = path.resolve(String(body.file || ''));
  const allowed = path.resolve(String(allowedRoot));
  if (!file.startsWith(allowed + path.sep)) return { status: 400, body: { ok: false, error: 'file outside local media root' } };
  if (!fs.existsSync(file)) return { status: 404, body: { ok: false, error: 'file not found' } };
  const chatType = m[2] === 'g' ? 'group' : 'private';
  const id = enqueue({ platform: m[1], chatId: m[3], chatType, kind, file, text: String(body.text || ''), meta: { temporary: true } });
  return { status: 200, body: { ok: true, id, kind } };
}
