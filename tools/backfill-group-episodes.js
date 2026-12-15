'use strict';

/**
 * Read-only K11 backfill planner.
 * Infers platform/scope for group-history rows and prints the message-level
 * episode plan. Never writes episodes or memories.
 */

const fs = require('node:fs');
const path = require('node:path');

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function inferPlatform(row) {
  const uid = String(row && row.uid || '');
  const chatId = String(row && row.chatId || '');
  if (/^wxid_/.test(uid) || /@chatroom$/.test(chatId)) return 'wechat';
  if (/^\d+$/.test(uid) && /^\d+$/.test(chatId)) return 'qq';
  return 'unknown';
}

function plan(file) {
  const rows = readJsonl(file || path.join(__dirname, '..', 'data', 'group-history.jsonl'));
  const byScope = {};
  let planned = 0;
  let skippedNoId = 0;
  let ambiguous = 0;
  for (const row of rows) {
    if (!row || row.role !== 'user' || !String(row.text || '').trim()) continue;
    const msgId = String(row.msgId || '').trim();
    if (!msgId) { skippedNoId += 1; continue; }
    const platform = inferPlatform(row);
    if (platform === 'unknown') { ambiguous += 1; continue; }
    const scope = platform + ':g:' + String(row.chatId || '');
    const episodeId = platform + ':group:' + String(row.chatId || '') + ':' + msgId;
    byScope[scope] = byScope[scope] || { count: 0, examples: [] };
    byScope[scope].count += 1;
    if (byScope[scope].examples.length < 2) byScope[scope].examples.push(episodeId);
    planned += 1;
  }
  return { source: file || 'data/group-history.jsonl', planned, skippedNoId, ambiguous, byScope };
}

async function apply({ file, memoryUrl, token = '', fetchImpl = fetch, limit = 0, missingOnly = false, episodesFile } = {}) {
  if (!memoryUrl) throw new Error('memoryUrl required');
  const url = String(memoryUrl).replace(/\/+$/, '') + '/observe';
  const rows = readJsonl(file || path.join(__dirname, '..', 'data', 'group-history.jsonl'));
  const covered = new Set(readJsonl(episodesFile || path.join(__dirname, '..', 'data', 'memory-episodes.jsonl')).map((e) => String(e.id || '')));
  let posted = 0;
  let ignored = 0;
  let failed = 0;
  const errors = [];
  for (const row of rows) {
    if (!row || row.role !== 'user' || !String(row.text || '').trim()) continue;
    const msgId = String(row.msgId || '').trim();
    if (!msgId) continue;
    const platform = inferPlatform(row);
    if (platform === 'unknown') continue;
    const chatId = String(row.chatId || '');
    const episodeId = platform + ':group:' + chatId + ':' + msgId;
    if (missingOnly && covered.has(episodeId)) continue;
    if (limit && posted >= limit) break;
    const body = {
      scope: platform + ':g:' + chatId,
      episodeId,
      user: String(row.name || '群友') + '：' + String(row.text || ''),
      assistant: '',
      ts: Number(row.ts) || Date.now(),
      episodeOnly: true,
    };
    try {
      const r = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        failed += 1;
        if (errors.length < 5) errors.push('HTTP ' + r.status);
        continue;
      }
      const data = await r.json().catch(() => ({}));
      if (data.ignored) ignored += 1;
      else posted += 1;
    } catch (e) {
      failed += 1;
      if (errors.length < 5) errors.push(String(e && e.message || e));
    }
  }
  return { posted, ignored, failed, errors };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const applyMode = args.includes('--apply');
  try {
    if (!applyMode) {
      console.log(JSON.stringify(plan(args[0]), null, 2));
    } else {
      apply({
        file: opt('--file'),
        memoryUrl: opt('--memory-url') || 'http://127.0.0.1:8791',
        token: opt('--token') || process.env.WHALE_WECHAT_INBOUND_TOKEN || '',
        limit: Number(opt('--limit')) || 0,
        missingOnly: args.includes('--missing-only'),
        episodesFile: opt('--episodes'),
      }).then((r) => console.log(JSON.stringify(r, null, 2))).catch((e) => {
        console.error('apply failed:', e && e.message);
        process.exitCode = 1;
      });
    }
  } catch (e) {
    console.error('plan failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { plan, apply, inferPlatform };
