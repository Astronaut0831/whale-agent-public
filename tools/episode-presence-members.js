'use strict';

/** Exact-ish presence members from group history, stored as local HMAC keys only. No wxid output. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WINDOW_MS = 5 * 60 * 1000;

function salt(base) {
  const file = path.join(base, 'presence-member-salt.txt');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { if (e && e.code !== 'ENOENT') console.error('[presence] salt read failed:', e.message); }
  const s = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(file, s, 'utf8');
  return s;
}

function keyFor(secret, uid) {
  return crypto.createHmac('sha256', secret).update(String(uid)).digest('hex').slice(0, 16);
}

function build({ dataDir, episodesFile, historyFile } = {}) {
  const base = dataDir || path.join(__dirname, '..', 'data');
  const ef = episodesFile || path.join(base, 'memory-episodes.jsonl');
  const hf = historyFile || path.join(base, 'group-history.jsonl');
  const secret = salt(base);
  const episodes = fs.readFileSync(ef, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean)
    .filter((e) => String(e.scope || '').startsWith('wechat:g:'));
  const byChat = new Map();
  for (const line of fs.readFileSync(hf, 'utf8').split(/\r?\n/).filter(Boolean)) {
    let r; try { r = JSON.parse(line); } catch (e) { continue; }
    const chatId = String(r.chatId || ''); const uid = String(r.uid || ''); const ts = Number(r.ts) || 0;
    if (!chatId || !uid || uid === 'bot' || !ts) continue;
    const arr = byChat.get(chatId) || []; arr.push({ uid, ts, msgId: String(r.msgId || '') }); byChat.set(chatId, arr);
  }
  const rows = episodes.map((e) => {
    const chatId = String(e.scope).slice('wechat:g:'.length);
    const ts = Number(e.ts) || 0;
    const near = (byChat.get(chatId) || []).filter((r) => Math.abs(r.ts - ts) <= WINDOW_MS);
    const memberKeys = [...new Set(near.map((r) => keyFor(secret, r.uid)))].sort();
    const sender = near.find((r) => r.msgId && String(e.id || '').includes(r.msgId));
    return {
      episodeId: String(e.id || ''), scope: String(e.scope || ''), ts,
      memberCount: memberKeys.length, memberKeys,
      senderKey: sender ? keyFor(secret, sender.uid) : '',
      senderMapped: Boolean(sender),
    };
  });
  return { rows, saltFile: path.join(base, 'presence-member-salt.txt') };
}

if (require.main === module) {
  try {
    const r = build();
    const out = path.join(__dirname, '..', 'data', 'episode-presence-members.jsonl');
    fs.writeFileSync(out, r.rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    console.log(JSON.stringify({ episodes: r.rows.length, withMembers: r.rows.filter((x) => x.memberCount).length, out, saltFile: r.saltFile }, null, 2));
  } catch (e) { console.error('presence members failed:', e.message); process.exitCode = 1; }
}

module.exports = { build, keyFor, WINDOW_MS };
