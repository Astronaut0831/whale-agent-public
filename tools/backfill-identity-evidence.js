'use strict';

/**
 * Backfill human-readable evidence for auto-observe identity candidates.
 * Dry-run by default. --apply backs up identities.json, then atomically rewrites it.
 */

const fs = require('node:fs');
const path = require('node:path');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function readHistory(file) {
  try {
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function cleanText(text) {
  return String(text || '')
    .replace(/^wxid_[A-Za-z0-9_]+:\s*/, '')
    .replace(/@\d{5,}/g, '@某人')
    .replace(/\[json\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function countFromEvidence(evidence) {
  const text = (Array.isArray(evidence) ? evidence : []).map((e) => String(e && e.text || '')).join(' ');
  const m = text.match(/出现\s*(\d+)\s*次/);
  return m ? Number(m[1]) : 0;
}

function buildEvidence(candidate, rows) {
  const keys = new Set((candidate && candidate.memberKeys) || []);
  for (const m of (candidate && candidate.members) || []) {
    if (m && m.platform && m.userId) {
      keys.add(String(m.platform) + ':' + String(m.userId));
      keys.add(String(m.userId));
    }
  }
  const samples = rows
    .filter((r) => r && r.role === 'user' && r.uid && keys.has(String(r.uid)))
    .map((r) => cleanText(r.text))
    .filter((text) => text.length >= 4 && !/^\[(图片|表情|动画表情|语音)\]$/.test(text) && !/^[\s。，、！？!?,.]*$/.test(text))
    .slice(-3);
  if (!samples.length) return null;
  const count = countFromEvidence(candidate.evidence);
  return [{
    source: 'auto-observe',
    text: '群消息出现 ' + count + ' 次；最近：' + samples.join(' / '),
    ts: Date.now(),
    backfilled: true,
  }];
}

function backfill({ dataDir, apply = false } = {}) {
  const dir = String(dataDir || path.join(__dirname, '..', 'data'));
  const identityFile = path.join(dir, 'identities.json');
  const historyFile = path.join(dir, 'group-history.jsonl');
  const data = readJson(identityFile, null);
  if (!data || !Array.isArray(data.candidates)) throw new Error('identities.json missing candidates');
  const rows = readHistory(historyFile);
  const changes = [];
  for (const c of data.candidates) {
    if (!c || c.status !== 'pending' || c.proposedBy !== 'auto-observe') continue;
    const evidence = buildEvidence(c, rows);
    if (!evidence) continue;
    const before = JSON.stringify(c.evidence || []);
    if (before === JSON.stringify(evidence)) continue;
    changes.push({ id: c.id, label: c.label, evidence });
  }
  if (!apply || !changes.length) return { apply, changes: changes.map((x) => ({ id: x.id, label: x.label })), candidates: data.candidates.length };
  const backupDir = path.join(dir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, 'identities.' + Date.now() + '.json');
  fs.copyFileSync(identityFile, backup);
  const byId = new Map(changes.map((c) => [c.id, c.evidence]));
  for (const c of data.candidates) {
    if (byId.has(c.id)) c.evidence = byId.get(c.id);
  }
  const tmp = identityFile + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
  fs.renameSync(tmp, identityFile);
  return { apply, backup, changes: changes.map((x) => ({ id: x.id, label: x.label })), candidates: data.candidates.length };
}

if (require.main === module) {
  const apply = process.argv.includes('--apply');
  try {
    const r = backfill({ apply });
    console.log(JSON.stringify(r, null, 2));
  } catch (e) {
    console.error('backfill failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { backfill, buildEvidence };
