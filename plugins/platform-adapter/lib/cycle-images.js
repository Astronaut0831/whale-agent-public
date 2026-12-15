import crypto from 'node:crypto';

function imageHash(data) {
  return crypto.createHash('sha1').update(String(data)).digest('hex');
}

/** 图片对应表：synthetic 和 cycle 都在最终 prompt 组装时统一生成，避免编号错位。 */
export function withImageMapping(text, images) {
  if (!Array.isArray(images) || !images.length) return text;
  return '【图片对应（按附图顺序）】\n'
    + images.map((im, i) => '图' + (i + 1) + '：' + String(im && im.name || '图片')).join('\n')
    + '\n\n' + text;
}

/**
 * 一轮 cycle 的图片：按 snapshot 时间顺序合并每条消息自带的图片，再补上
 * 现有单条路径已收集的图片（当前消息/群历史）；按内容 hash 去重，最多 4 张。
 * 最新消息的图片优先复用带更精确 name 的现有对象，保证图片对应表可读。
 */
export function mergeCyclePromptImages(status, baseImages) {
  const base = (Array.isArray(baseImages) ? baseImages : []).filter((img) => img && img.data);
  const byHash = new Map();
  for (const img of base) {
    const hash = imageHash(img.data);
    if (!byHash.has(hash)) byHash.set(hash, img);
  }
  const merged = [];
  const seen = new Set();
  const push = (img) => {
    if (!img || merged.length >= 4) return;
    const data = String(img.data || '');
    if (!data) return;
    const hash = imageHash(data);
    if (seen.has(hash)) return;
    seen.add(hash);
    merged.push(img);
  };

  const snapshot = Array.isArray(status && status.snapshot) ? status.snapshot : [];
  for (const envelope of snapshot) {
    const images = envelope && Array.isArray(envelope.images) ? envelope.images : [];
    for (const raw of images) {
      const data = String(raw && (raw.b64 || raw.data) || '').replace(/^data:[^,]*,/, '');
      if (!data) continue;
      const known = byHash.get(imageHash(data));
      if (known) {
        push(known);
        continue;
      }
      push({
        type: 'image',
        mediaType: String(raw.mime || raw.mediaType || 'image/jpeg').split(';')[0],
        data,
        name: '图片（' + String(envelope.senderName || '对方') + '，连续发送中的较早消息）',
      });
    }
  }
  for (const img of base) push(img);
  return merged;
}
