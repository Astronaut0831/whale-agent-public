'use strict';

/** Read-only episode-level presence approximation. No wxid output; no writes. */

const fs = require('node:fs');
const path = require('node:path');

const WINDOW_MS = 5 * 60 * 1000;

function index({ episodesFile, historyFile } = {}) {
  const ef = episodesFile || path.join(__dirname, '..', 'data', 'memory-episodes.jsonl');
  const hf = historyFile || path.join(__dirname, '..', 'data', 'group-history.jsonl');
  const episodes = fs.readFileSync(ef, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean)
    .filter((e) => String(e.scope || '').startsWith('wechat:g:'));
  const byChat = new Map();
  for (const line of fs.readFileSync(hf, 'utf8').split(/\r?\n/).filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch (e) { continue; }
    const chatId = String(row.chatId || '');
    const uid = String(row.uid || '');
    const ts = Number(row.ts) || 0;
    if (!chatId || !uid || uid === 'bot' || !ts) continue;
    const arr = byChat.get(chatId) || [];
    arr.push({ uid, ts, msgId: String(row.msgId || '') });
    byChat.set(chatId, arr);
  }
  return episodes.map((e) => {
    const chatId = String(e.scope).slice('wechat:g:'.length);
    const rows = byChat.get(chatId) || [];
    const ts = Number(e.ts) || 0;
    const participants = new Set(rows.filter((r) => Math.abs(r.ts - ts) <= WINDOW_MS).map((r) => r.uid));
    return {
      episodeId: String(e.id || ''),
      scope: String(e.scope || ''),
      ts,
      participantCount: participants.size,
      senderMapped: rows.some((r) => r.msgId && String(e.id || '').includes(r.msgId)),
    };
  });
}

function summarize({ episodesFile, historyFile } = {}) {
  const rows = index({ episodesFile, historyFile });
  const byChat = new Map();
  let mappedSender = 0;
  let withParticipants = 0;
  let participantSum = 0;
  for (const r of rows) {
    const chatId = r.scope.slice('wechat:g:'.length);
    if (r.participantCount) { withParticipants += 1; participantSum += r.participantCount; }
    if (r.senderMapped) mappedSender += 1;
    const cur = byChat.get(chatId) || { chatId, episodes: 0, withParticipants: 0, participantSum: 0 };
    cur.episodes += 1;
    if (r.participantCount) { cur.withParticipants += 1; cur.participantSum += r.participantCount; }
    byChat.set(chatId, cur);
  }
  return {
    episodes: rows.length,
    mappedSender,
    withParticipants,
    avgParticipants: withParticipants ? Number((participantSum / withParticipants).toFixed(2)) : 0,
    chats: [...byChat.values()].map((x) => ({
      chatId: x.chatId, episodes: x.episodes, withParticipants: x.withParticipants,
      avgParticipants: x.withParticipants ? Number((x.participantSum / x.withParticipants).toFixed(2)) : 0,
    })).sort((a, b) => b.episodes - a.episodes),
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const out = arg('index-out');
    if (out) {
      const rows = index({ episodesFile: arg('episodes'), historyFile: arg('history') });
      fs.writeFileSync(out, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
      console.log(JSON.stringify({ episodes: rows.length, out }, null, 2));
    } else {
      console.log(JSON.stringify(summarize({ episodesFile: arg('episodes'), historyFile: arg('history') }), null, 2));
    }
  } catch (e) { console.error('episode presence failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { summarize, index };

