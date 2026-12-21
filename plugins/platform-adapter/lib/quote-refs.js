import fs from 'node:fs';

const TTL_MS = 30 * 60 * 1000;

/**
 * In-memory qN -> msgId map with a small on-disk copy so refs survive
 * adapter restarts for the same TTL window. The model only ever sees qN.
 */
export function createQuoteRefStore({ file, ttlMs = TTL_MS, now = Date.now, log = () => {} } = {}) {
  const refs = new Map();
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [scope, st] of Object.entries(saved || {})) {
        if (st && now() - Number(st.at || 0) <= ttlMs) refs.set(scope, { at: Number(st.at), map: new Map(st.map || []) });
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') log({ kind: 'quote-refs-load-fail', error: String(e && e.message || e).slice(0, 200) });
    }
  }

  const save = () => {
    if (!file) return;
    try {
      const out = {};
      for (const [scope, st] of refs) out[scope] = { at: st.at, map: [...st.map] };
      fs.writeFileSync(file + '.tmp', JSON.stringify(out), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch (e) {
      log({ kind: 'quote-refs-save-fail', error: String(e && e.message || e).slice(0, 200) });
    }
  };

  const remember = (scope, rows, currentMsgId = '', current = {}) => {
    const valid = (Array.isArray(rows) ? rows : []).filter((m) => String(m && m.msgId || '').trim());
    if (currentMsgId && !valid.some((m) => String(m.msgId) === String(currentMsgId))) {
      valid.push({
        msgId: String(currentMsgId),
        name: String(current && current.name || '当前消息'),
        text: String(current && current.text || '').slice(0, 1000),
        role: 'user',
      });
    }
    const recent = valid.slice(-12);
    const map = new Map();
    recent.forEach((m, i) => map.set('q' + (i + 1), {
      msgId: String(m.msgId), name: String(m.name || '群友'), text: String(m.text || '').slice(0, 120), at: now(),
    }));
    refs.set(scope, { at: now(), map });
    save();
    return [...map.entries()].map(([ref, v]) => ({ ref, ...v }));
  };

  const resolve = (scope, ref) => {
    const st = refs.get(scope);
    if (!st || now() - st.at > ttlMs) return null;
    return st.map.get(String(ref || '').replace(/^#/, '')) || null;
  };

  const alias = (from, to) => {
    const st = refs.get(to);
    if (st) { refs.set(from, st); save(); }
  };

  return { remember, resolve, alias, size: () => refs.size };
}
