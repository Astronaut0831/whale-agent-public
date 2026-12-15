import fs from 'node:fs';

/** Append up to limit history images from ctxHist, skipping duplicates/unreadable files. */
export function collectHistoryImages(ctxHist, {
  baseImages = [],
  currentImagePath = '',
  limit = 4,
  exists = fs.existsSync,
  readFile = fs.readFileSync,
} = {}) {
  const out = Array.isArray(baseImages) ? baseImages.slice() : [];
  const seen = new Set([currentImagePath].filter(Boolean));
  for (const m of (Array.isArray(ctxHist) ? ctxHist : []).slice(-8).reverse()) {
    if (out.length >= limit) break;
    if (!m.imagePath || seen.has(m.imagePath)) continue;
    if (!exists(m.imagePath)) continue;
    try {
      out.push({
        type: 'image',
        mediaType: String(m.mime || 'image/jpeg'),
        data: readFile(m.imagePath).toString('base64'),
        name: '图片' + (out.length + 1) + '（历史消息，' + (m.name || '群友') + '）',
      });
      seen.add(m.imagePath);
    } catch { /* skip unreadable image */ }
  }
  return out;
}
