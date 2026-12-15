'use strict';

/**
 * Read-only group episode coverage report.
 * Compares message-level episode ids against group-history rows.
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

function candidateIds(row) {
  const chatId = String(row && row.chatId || '');
  const msgId = String(row && row.msgId || '');
  if (!msgId) return [];
  const prefix = chatId.endsWith('@chatroom') ? 'wechat' : 'qq';
  return [prefix + ':group:' + chatId + ':' + msgId];
}

function report({ episodesFile, historyFile } = {}) {
  const episodes = readJsonl(episodesFile || path.join(__dirname, '..', 'data', 'memory-episodes.jsonl'));
  const history = readJsonl(historyFile || path.join(__dirname, '..', 'data', 'group-history.jsonl'));
  const ids = new Set(episodes.map((e) => String(e.id || '')).filter(Boolean));
  const groupRows = history.filter((r) => r && r.role === 'user');
  let covered = 0;
  let missing = 0;
  const byScope = {};
  for (const row of groupRows) {
    const candidates = candidateIds(row);
    if (!candidates.length) continue;
    const hit = candidates.some((id) => ids.has(id));
    if (hit) covered += 1;
    else missing += 1;
    const scope = String(row.chatId || 'unknown');
    byScope[scope] = byScope[scope] || { total: 0, covered: 0, missing: 0 };
    byScope[scope].total += 1;
    byScope[scope][hit ? 'covered' : 'missing'] += 1;
  }
  return {
    groupUserRows: groupRows.length,
    messageLevelEpisodes: episodes.filter((e) => /:group:/.test(String(e.id || ''))).length,
    covered,
    missing,
    coverage: groupRows.length ? Number((covered / groupRows.length).toFixed(4)) : 0,
    byChat: byScope,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  try {
    console.log(JSON.stringify(report({
      episodesFile: opt('--episodes'),
      historyFile: opt('--history'),
    }), null, 2));
  } catch (e) {
    console.error('coverage failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { report };
