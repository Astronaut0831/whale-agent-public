/**
 * Pending quote selection for the next published reply.
 * The agent calls quote_message(target/time) instead of seeing a candidate table
 * in its prompt. Targets are resolved against recent chat history and consumed
 * once by the next publish in that chat.
 */
import fs from 'node:fs';

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ROWS = 300;

function norm(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function stamp(ts) {
  const d = new Date(Number(ts) || 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function createQuotePending({
  history = null,
  file = '',
  getLastActiveChat = null,
  ttlMs = DEFAULT_TTL_MS,
  now = Date.now,
  log = () => {},
} = {}) {
  const recent = new Map();
  const pending = new Map();
  const keyOf = (platform, chatType, chatId) => `${platform}:${chatType === 'group' ? 'g' : 'u'}:${chatId}`;
  const save = () => {
    if (!file) return;
    try {
      const out = {};
      for (const [key, rows] of recent) out[key] = rows;
      fs.writeFileSync(file + '.tmp', JSON.stringify(out), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch (e) {
      log({ kind: 'quote-history-save-fail', error: String(e && e.message || e).slice(0, 160) });
    }
  };
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [key, rows] of Object.entries(saved || {})) {
        if (Array.isArray(rows)) recent.set(key, rows.slice(-MAX_ROWS));
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') log({ kind: 'quote-history-load-fail', error: String(e && e.message || e).slice(0, 160) });
    }
  }

  function chatFromScope(scope) {
    const s = String(scope || '');
    if (s === 'gui:whale') {
      const c = typeof getLastActiveChat === 'function' ? getLastActiveChat() : null;
      return c && c.platform && c.chatId ? c : null;
    }
    const m = s.match(/^(wechat|qq):([gu]):(.+)$/);
    return m ? { platform: m[1], chatType: m[2] === 'g' ? 'group' : 'private', chatId: m[3] } : null;
  }

  function observe({ platform, chatType, chatId, msgId = '', name = '', text = '', ts = now(), role = 'user' }) {
    if (!platform || !chatId || !text) return;
    const key = keyOf(platform, chatType === 'group' ? 'group' : 'private', chatId);
    const list = recent.get(key) || [];
    const id = String(msgId || '');
    const row = { msgId: id, name: String(name || '对方'), text: String(text), ts: Number(ts) || now(), role: String(role || 'user') };
    const at = list.findIndex((x) => (id && x.msgId === id) || (!id && x.ts === row.ts && x.text === row.text));
    if (at >= 0) list[at] = row; else list.push(row);
    recent.set(key, list.slice(-MAX_ROWS));
    save();
  }

  function candidates(platform, chatType, chatId) {
    const key = keyOf(platform, chatType, chatId);
    const rows = [...(recent.get(key) || [])];
    if (chatType === 'group' && history && typeof history.load === 'function') {
      for (const m of history.load(chatId, 40) || []) {
        const msgId = String(m.msgId || '');
        if (!msgId && !m.text) continue;
        if (!rows.some((x) => (msgId && x.msgId === msgId) || (x.ts === Number(m.ts) && x.text === String(m.text)))) {
          rows.push({ msgId, name: String(m.name || (m.role === 'assistant' ? '鲸鲸' : '群友')), text: String(m.text || ''), ts: Number(m.ts) || 0, role: String(m.role || 'user') });
        }
      }
    }
    return rows.sort((a, b) => a.ts - b.ts);
  }

  function resolve({ scope, target = '', time = '' }) {
    const chat = chatFromScope(scope);
    if (!chat) return null;
    const rows = candidates(chat.platform, chat.chatType, chat.chatId);
    if (!rows.length) return null;
    const t = norm(target);
    const tm = norm(time);
    if ((!t || t === 'current') && !tm) return rows[rows.length - 1];
    const matches = rows.filter((row) => {
      const hay = `${stamp(row.ts)} ${row.name} ${row.text} ${row.msgId}`;
      const targetOk = !t || t === 'current' ? true : hay.includes(t);
      const timeOk = !tm || hay.includes(tm);
      return targetOk && timeOk;
    });
    return matches.length ? matches[matches.length - 1] : null;
  }

  function set({ scope, target = '', time = '' }) {
    const chat = chatFromScope(scope);
    const hit = resolve({ scope, target, time });
    if (!chat || !hit) return null;
    const key = keyOf(chat.platform, chat.chatType, chat.chatId);
    const row = { ...hit, chat, at: now() };
    pending.set(key, row);
    log({ kind: 'quote-pending-set', scope, chatId: chat.chatId, target: String(target || time || 'current').slice(0, 80), ok: true });
    return row;
  }

  function take(platform, chatType, chatId) {
    const key = keyOf(platform, chatType, chatId);
    const row = pending.get(key);
    pending.delete(key);
    if (!row) return null;
    if (now() - Number(row.at || 0) > ttlMs) return null;
    return row;
  }

  async function handleRequest(req, res, url, { readJson, sendJson, checkToken, token }) {
    if (req.method !== 'POST' || url.pathname !== '/api/quote/pending') return false;
    if (!checkToken({ headers: req.headers, url: req.url }, token)) {
      sendJson(res, 401, { ok: false, error: 'bad token' });
      return true;
    }
    const body = await readJson();
    const hit = set({ scope: String(body.scope || ''), target: String(body.target || ''), time: String(body.time || '') });
    if (!hit) {
      sendJson(res, 404, { ok: false, error: 'quote target not found or no active chat' });
      return true;
    }
    sendJson(res, 200, { ok: true, quoted: { name: hit.name, text: hit.text, time: stamp(hit.ts) } });
    return true;
  }

  return { observe, resolve, set, take, handleRequest, clear: () => pending.clear() };
}
