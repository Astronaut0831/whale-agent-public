import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/** Create a model-sized JPEG copy; falls back to the original bytes on failure. */
export function modelImageFor(src, { repoRoot, log = () => {} } = {}) {
  try {
    const out = src + '.model.jpg';
    const helper = path.join(repoRoot, 'tools', 'media-resize.py');
    const r = spawnSync('python', [helper, src, out, '2048', String(2 * 1024 * 1024)], { encoding: 'utf8', timeout: 20000 });
    if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'resize failed').slice(0, 200));
    const info = JSON.parse(String(r.stdout || '{}').trim().split(/\n/).pop());
    if (!info.ok) throw new Error(info.error || 'resize failed');
    const use = info.passthrough ? src : out;
    return { data: fs.readFileSync(use).toString('base64'), mediaType: info.passthrough ? '' : 'image/jpeg', path: use };
  } catch (e) {
    log({ kind: 'media-resize-fail', error: String(e && e.message || e).slice(0, 200) });
    return { data: fs.readFileSync(src).toString('base64'), mediaType: '', path: src };
  }
}

/** Delete media-temp files older than 48h, then enforce a total-size LRU cap. */
export function sweepMediaTemp(mediaTempRoot, { maxBytes } = {}) {
  try {
    if (!fs.existsSync(mediaTempRoot)) return;
    const cutoff = Date.now() - 48 * 3600 * 1000;
    const files = [];
    for (const chat of fs.readdirSync(mediaTempRoot)) {
      const dir = path.join(mediaTempRoot, chat);
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        try {
          const st = fs.statSync(file);
          if (st.mtimeMs < cutoff) { fs.unlinkSync(file); continue; }
          files.push({ file, size: st.size, mtime: st.mtimeMs });
        } catch { /* skip unreadable file */ }
      }
    }
    const limit = Number(maxBytes) > 0
      ? Number(maxBytes)
      : Math.max(128, Number(process.env.WHALE_MEDIA_TEMP_MAX_MB) || 2048) * 1024 * 1024;
    let total = files.reduce((n, x) => n + x.size, 0);
    if (total > limit) {
      files.sort((a, b) => a.mtime - b.mtime);
      for (const x of files) {
        if (total <= limit) break;
        try { fs.unlinkSync(x.file); total -= x.size; } catch { /* skip locked file */ }
      }
    }
  } catch { /* best effort */ }
}
