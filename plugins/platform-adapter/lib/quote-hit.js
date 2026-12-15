/** Resolve a quote target from a qN ref, explicit msgId, or visible text/nickname. */
export function resolveQuoteHit({ refHit = null, msgId = '', target = '', rows = [] } = {}) {
  if (refHit) return { msgId: refHit.msgId, name: refHit.name, text: refHit.text };
  const list = Array.isArray(rows) ? rows : [];
  if (msgId) return list.find((x) => String(x.msgId || '') === String(msgId)) || null;
  if (!target) return null;
  return [...list].reverse().find((x) => String(x.msgId || '')
    && (String(x.name || '').includes(target) || String(x.uid || '') === target || String(x.text || '').includes(target))) || null;
}
