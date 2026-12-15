'use strict';

/** Read-only Experience/episode contract audit. Never reads text into output. */

const fs = require('node:fs');
const path = require('node:path');

function checkEpisode(e) {
  const issues = [];
  if (!e || typeof e !== 'object') return ['not_object'];
  if (!String(e.id || '').trim()) issues.push('missing_id');
  if (!String(e.scope || '').trim()) issues.push('missing_scope');
  if (!Number.isFinite(Number(e.ts)) || Number(e.ts) <= 0) issues.push('bad_ts');
  if (typeof e.user !== 'string' || !e.user.trim()) issues.push('missing_user');
  if (typeof e.assistant !== 'string') issues.push('missing_assistant');
  if (e.episodeOnly !== undefined && typeof e.episodeOnly !== 'boolean') issues.push('bad_episode_only');
  return issues;
}

function audit(file) {
  const target = file || path.join(__dirname, '..', 'data', 'memory-episodes.jsonl');
  let total = 0;
  let valid = 0;
  const byIssue = {};
  const seen = new Set();
  let duplicate = 0;
  for (const line of fs.readFileSync(target, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { byIssue.bad_json = (byIssue.bad_json || 0) + 1; total += 1; continue; }
    total += 1;
    const issues = checkEpisode(e);
    if (issues.length) for (const k of issues) byIssue[k] = (byIssue[k] || 0) + 1;
    else valid += 1;
    const id = String((e && e.id) || '');
    if (id) {
      if (seen.has(id)) duplicate += 1;
      else seen.add(id);
    }
  }
  return { total, valid, invalid: total - valid, duplicate, byIssue };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--episodes');
  try {
    console.log(JSON.stringify(audit(i >= 0 ? args[i + 1] : undefined), null, 2));
  } catch (e) {
    console.error('experience contract failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { checkEpisode, audit };
