'use strict';

/**
 * Read-only contract check for message-level group episodes.
 * A message-level episode must have a stable platform:group:chatId:msgId id,
 * matching scope, non-empty user, empty assistant, and numeric ts.
 */

const fs = require('node:fs');
const path = require('node:path');

function readEpisodes(file) {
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

function check(episode) {
  const issues = [];
  const id = String(episode && episode.id || '');
  const scope = String(episode && episode.scope || '');
  const m = id.match(/^(qq|wechat):group:([^:]+):(.+)$/);
  if (!m) issues.push('bad_id');
  else if (scope !== m[1] + ':g:' + m[2]) issues.push('scope_mismatch');
  if (!String(episode && episode.user || '').trim()) issues.push('empty_user');
  if (String(episode && episode.assistant || '').trim()) issues.push('assistant_not_empty');
  if (!Number(episode && episode.ts)) issues.push('bad_ts');
  if (episode && episode.episodeOnly === true && episode.extractionStatus !== 'skipped') {
    issues.push('episode_only_not_skipped');
  }
  return issues;
}

function audit(file) {
  const episodes = readEpisodes(file || path.join(__dirname, '..', 'data', 'memory-episodes.jsonl'));
  const group = episodes.filter((e) => /:group:/.test(String(e && e.id || '')));
  const bad = [];
  for (const e of group) {
    const issues = check(e);
    if (issues.length) bad.push({ id: e.id, issues });
  }
  return { total: group.length, valid: group.length - bad.length, invalid: bad.length, bad: bad.slice(0, 10) };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(audit(process.argv[2]), null, 2));
  } catch (e) {
    console.error('episode contract failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { check, audit };
