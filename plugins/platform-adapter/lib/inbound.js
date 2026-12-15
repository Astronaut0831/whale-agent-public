/** 入站路由：认证、幂等、off/legacy 代理、shadow/active 占位。 */

import fs from 'node:fs';
import path from 'node:path';
import { normalizeInbound, decideMode } from './normalize.js';

export function checkToken({ headers = {}, url = '' } = {}, token = '') {
  if (!token) return true;
  const h = headers['x-bot-token'] || headers['X-Bot-Token'] || '';
  let q = '';
  try { q = new URL(url, 'http://127.0.0.1').searchParams.get('token') || ''; } catch { q = ''; }
  return String(h) === String(token) || String(q) === String(token);
}

/**
 * 持久幂等表。
 * - ttlMs 内同 id 视为重复
 * - 可选 file：落盘 { items: { id: ts } }，adapter 重启后仍能去重
 * - 失败路径可 delete 释放 reservation
 */
export function createSeen(ttlMs = 10 * 60 * 1000, options = {}) {
  const file = String(options.file || '');
  const max = Math.max(100, Number(options.max) || 2000);
  const m = new Map();

  const load = () => {
    if (!file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
      const items = raw.items && typeof raw.items === 'object' ? raw.items : raw;
      for (const [id, ts] of Object.entries(items || {})) {
        const at = Number(ts);
        if (id && Number.isFinite(at)) m.set(String(id), at);
      }
    } catch { /* first run / corrupt file -> empty */ }
  };

  const cap = () => {
    if (m.size <= max) return;
    const sorted = [...m.entries()].sort((a, b) => a[1] - b[1]);
    for (const [id] of sorted.slice(0, m.size - max)) m.delete(id);
  };

  const save = () => {
    if (!file) return;
    try {
      cap();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      const items = Object.fromEntries(m);
      fs.writeFileSync(tmp, JSON.stringify({ items }), 'utf8');
      fs.renameSync(tmp, file);
    } catch { /* idempotency must not block the adapter */ }
  };

  const prune = (now) => {
    let changed = false;
    for (const [k, ts] of m) {
      if (now - ts > ttlMs) {
        m.delete(k);
        changed = true;
      }
    }
    if (changed) save();
  };

  load();
  prune(Date.now());

  return {
    has(id) { prune(Date.now()); return m.has(String(id)); },
    add(id) { m.set(String(id), Date.now()); cap(); save(); },
    delete(id) { const removed = m.delete(String(id)); if (removed) save(); return removed; },
    get size() { return m.size; },
  };
}

export async function proxyLegacy(payload, { legacyBase, fetchImpl = fetch, token = '' } = {}) {
  if (!legacyBase) throw new Error('legacy base not configured');
  const url = String(legacyBase).replace(/\/+$/, '') + '/webhook/wechat';
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-whale-bridge': '1',
      ...(token ? { 'x-bot-token': token } : {}),
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

/**
 * 处理一条入站消息。
 * off/legacy → 同步代理旧 bot；shadow/active 由 Task 5 接入。
 */
export async function handleInbound(payload, deps = {}) {
  const msg = normalizeInbound(payload);
  const mode = decideMode({ mode: deps.mode, masterWxid: deps.masterWxid }, msg);

  if (deps.seen && deps.seen.has(msg.msgId)) {
    return { mode, duplicate: true, status: 200, data: { ok: true, duplicate: true } };
  }
  if (deps.seen) deps.seen.add(msg.msgId);

  if (mode === 'off' || mode === 'legacy') {
    const r = await proxyLegacy(payload, deps);
    return { mode, duplicate: false, status: r.status, data: r.data, ok: r.ok };
  }

  return {
    mode,
    duplicate: false,
    status: 501,
    data: { ok: false, error: 'mode not implemented yet' },
  };
}
