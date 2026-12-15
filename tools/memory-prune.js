'use strict';

/** Controlled prune: dry-run by default; --apply backs up memories.json first. */

const fs = require('node:fs');
const path = require('node:path');
const memories = require('../src/memories');
const { audit } = require('./memory-prune-report');

function run({ dataDir, apply = false, keep = 50, days = 30 } = {}) {
  const dir = path.resolve(String(dataDir || path.join(__dirname, '..', 'data')));
  const file = path.join(dir, 'memories.json');
  const report = audit(file, { supersededDays: days });
  if (!apply) return { dryRun: true, dataDir: dir, keep, days, candidates: report.candidates };
  if (!report.candidates) return { dryRun: false, dataDir: dir, removed: 0, candidates: 0 };
  const backup = path.join(dir, 'backups', 'memories.before-prune-tool-' + Date.now() + '.json');
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(file, backup);
  memories.setDataDir(dir);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const beforeIds = new Set();
  for (const sess of Object.values(data.sessions || {})) for (const it of sess.items || []) if (it && it.id) beforeIds.add(String(it.id));
  let removed = 0;
  for (const scope of Object.keys(data.sessions || {})) {
    removed += memories.pruneSuperseded(scope, keep, days);
  }
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  const afterIds = new Set();
  for (const sess of Object.values(after.sessions || {})) for (const it of sess.items || []) if (it && it.id) afterIds.add(String(it.id));
  const removedItems = [];
  for (const sess of Object.values(data.sessions || {})) for (const it of sess.items || []) if (it && it.id && !afterIds.has(String(it.id))) removedItems.push(it);
  const archive = path.join(path.dirname(backup), 'removed.jsonl');
  fs.writeFileSync(archive, removedItems.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  return { dryRun: false, dataDir: dir, removed, backup, archive };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const num = (name, fallback) => {
    const hit = args.find((a) => a.startsWith('--' + name + '='));
    return hit ? Number(hit.split('=')[1]) : fallback;
  };
  const str = (name, fallback) => {
    const hit = args.find((a) => a.startsWith('--' + name + '='));
    return hit ? hit.slice(name.length + 3) : fallback;
  };
  try {
    const out = run({
      dataDir: str('data-dir', ''),
      apply: args.includes('--apply'),
      keep: num('keep', 50),
      days: num('days', 30),
    });
    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error('prune failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { run };
