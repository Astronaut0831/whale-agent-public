import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Reject credentials, non-http(s), localhost and RFC1918/link-local literals. */
export function safeImageUrl(raw) {
  const u = new URL(String(raw || ''));
  if (!/^https?:$/.test(u.protocol)) throw new Error('image URL must be http/https');
  if (u.username || u.password) throw new Error('image URL must not contain credentials');
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h === '::1' || h.startsWith('127.')
    || h.startsWith('10.') || h.startsWith('192.168.') || h.startsWith('169.254.')
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) throw new Error('private image URL is not allowed');
  return u;
}

/** Stream a public image to media-temp/outbound; never silently truncates. */
export async function downloadImageForSend(rawUrl, { mediaTempRoot, timeoutMs = 120000 } = {}) {
  if (!mediaTempRoot) throw new Error('mediaTempRoot is required');
  const u = safeImageUrl(rawUrl);
  const r = await fetch(u, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error('image HTTP ' + r.status);
  if (!r.body) throw new Error('image response has no body');
  const ct = String(r.headers.get('content-type') || '').toLowerCase();
  if (ct && !ct.startsWith('image/')) throw new Error('not an image: ' + ct);
  const ext = ct.includes('png') ? 'png' : ct.includes('gif') ? 'gif' : 'jpg';
  const dir = path.join(mediaTempRoot, 'outbound');
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(dir, Date.now() + '_' + crypto.randomBytes(8).toString('hex') + '.' + ext);
  try {
    await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(src));
    if (!fs.statSync(src).size) throw new Error('image empty');
    return src;
  } catch (e) {
    try { fs.rmSync(src, { force: true }); } catch { /* best effort */ }
    throw e;
  }
}
