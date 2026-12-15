'use strict';

/** Read-only presence summary v0. No wxid output; no writes. */

const fs = require('node:fs');
const path = require('node:path');

function summarize({ historyFile } = {}) {
  const file = historyFile || path.join(__dirname, '..', 'data', 'group-history.jsonl');
  const byChat = new Map();
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    let row;
    try { row = JSON.parse(line); } catch (e) { continue; }
    const chatId = String(row.chatId || '');
    if (!chatId) continue;
    const uid = String(row.uid || '');
    if (!uid || uid === 'bot') continue;
    const cur = byChat.get(chatId) || { chatId, messages: 0, participants: new Set(), firstTs: 0, lastTs: 0 };
    cur.messages += 1;
    cur.participants.add(uid);
    const ts = Number(row.ts) || 0;
    if (ts && (!cur.firstTs || ts < cur.firstTs)) cur.firstTs = ts;
    if (ts && ts > cur.lastTs) cur.lastTs = ts;
    byChat.set(chatId, cur);
  }
  return [...byChat.values()]
    .map((x) => ({
      chatId: x.chatId,
      messages: x.messages,
      participants: x.participants.size,
      firstTs: x.firstTs,
      lastTs: x.lastTs,
    }))
    .sort((a, b) => b.messages - a.messages);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--history');
  try {
    const rows = summarize({ historyFile: i >= 0 ? args[i + 1] : undefined });
    console.log(JSON.stringify({ chats: rows.length, rows }, null, 2));
  } catch (e) {
    console.error('presence registry failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { summarize };
