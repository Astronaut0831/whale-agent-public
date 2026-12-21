/** 群聊上下文增量选择：groupHistory 是完整观察，DSH session 只含被唤醒的消息。 */

import fs from 'node:fs';
import path from 'node:path';

export function selectGroupContext(history, marker, { seed = false, currentMsgId = '', max = 20 } = {}) {
  const list = Array.isArray(history) ? history : [];
  const exclude = String(currentMsgId || '');
  const cutoff = marker ? Number(marker.ts) || 0 : 0;
  let selected = list.filter((m) => !exclude || String(m.msgId || '') !== exclude);
  if (seed || !cutoff) {
    return selected.slice(-max);
  }
  // DSH already has the assistant replies; only user messages that were
  // observed but skipped by the group gate need to be replayed.
  // QQ timestamps have second precision. The recorded message order disambiguates ties.
  const index = marker.msgId ? list.findIndex(m => String(m.msgId) === String(marker.msgId)) : -1;
  const next = index >= 0 ? list.slice(index + 1) : selected.filter(m => Number(m.ts) > cutoff);
  return next.filter(m => m.role === 'user' && (!exclude || String(m.msgId) !== exclude)).slice(-max);
}

export function loadGroupContext(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function saveGroupContext(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state || {}, null, 1), 'utf8');
  } catch {
    /* state is best effort; never block chat */
  }
}
