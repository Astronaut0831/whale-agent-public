import fs from 'node:fs';
import path from 'node:path';

const MEDIA_EXT = /\.(png|jpe?g|webp|gif|img|flac|wav|amr|silk|ogg|mp3|m4a)$/i;

/**
 * Delete old generated/chat media, then enforce a total-size LRU cap.
 * Only media extensions are touched; config/log/database files are left alone.
 */
export function sweepGeneratedMedia({ roots = [], keepDays = 7, maxBytes = 0, now = Date.now() } = {}) {
  const days = Number(keepDays);
  if (!(days > 0)) return { removed: 0, bytes: 0, kept: 0 };
  const cutoff = now - days * 24 * 3600 * 1000;
  const files = [];
  const seen = new Set();
  let removed = 0;
  let removedBytes = 0;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(file); continue; }
      if (!entry.isFile() || !MEDIA_EXT.test(entry.name) || seen.has(file)) continue;
      seen.add(file);
      try {
        const st = fs.statSync(file);
        if (st.mtimeMs < cutoff) {
          fs.unlinkSync(file);
          removed += 1;
          removedBytes += st.size;
          continue;
        }
        files.push({ file, size: st.size, mtime: st.mtimeMs });
      } catch { /* skip locked/unreadable file */ }
    }
  };
  for (const root of roots) {
    if (root) walk(path.resolve(String(root)));
  }
  let total = files.reduce((n, x) => n + x.size, 0);
  let kept = files.length;
  const limit = Number(maxBytes) > 0 ? Number(maxBytes) : 0;
  if (limit && total > limit) {
    files.sort((a, b) => a.mtime - b.mtime);
    for (const item of files) {
      if (total <= limit) break;
      try {
        fs.unlinkSync(item.file);
        total -= item.size;
        removed += 1;
        removedBytes += item.size;
        kept -= 1;
      } catch { /* skip locked file */ }
    }
  }
  return { removed, bytes: removedBytes, kept };
}
