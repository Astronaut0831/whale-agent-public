'use strict';

/** Backfill extractorVersion on existing facts. Metadata-only; backup + atomic write. */

const fs = require('node:fs');
const path = require('node:path');
const { writeFileAtomic } = require('../src/atomic-write');

const LABEL = 'legacy-pre-v1';

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function plan({ memoriesFile } = {}) {
  const file = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  const data = readJson(file);
  let total = 0;
  let missing = 0;
  for (const sess of Object.values(data.sessions || {})) {
    for (const f of ((sess && sess.items) || [])) {
      total += 1;
      if (!f || !String(f.extractorVersion || '').trim()) missing += 1;
    }
  }
  return { file, total, missing, label: LABEL, canApply: missing > 0 };
}

function apply({ memoriesFile, backupDir } = {}) {
  const file = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  const p = plan({ memoriesFile: file });
  if (!p.canApply) return { applied: false, ...p };
  const data = readJson(file);
  let changed = 0;
  for (const sess of Object.values(data.sessions || {})) {
    for (const f of ((sess && sess.items) || [])) {
      if (!f) continue;
      if (!String(f.extractorVersion || '').trim()) {
        f.extractorVersion = LABEL;
        changed += 1;
      }
    }
  }
  data.updatedAt = Date.now();
  const dir = backupDir || path.join(path.dirname(file), 'backups', 'extractor-backfill-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const bak = path.join(dir, 'memories.json.bak');
  fs.copyFileSync(file, bak);
  writeFileAtomic(file, JSON.stringify(data, null, 1));
  fs.writeFileSync(path.join(dir, 'BACKFILL-MANIFEST.json'), JSON.stringify({
    ...p, changed, backup: dir, label: LABEL, appliedAt: new Date().toISOString(),
  }, null, 2), 'utf8');
  return { applied: true, changed, backup: dir, ...p };
}

function rollback({ backupFile, memoriesFile } = {}) {
  if (!backupFile) throw new Error('backupFile required');
  const file = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  fs.copyFileSync(backupFile, file);
  return { restored: true, from: backupFile };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    if (args.includes('--rollback')) console.log(JSON.stringify(rollback({ backupFile: arg('rollback'), memoriesFile: arg('memories') }), null, 2));
    else if (args.includes('--apply')) console.log(JSON.stringify(apply({ memoriesFile: arg('memories'), backupDir: arg('backup-dir') }), null, 2));
    else console.log(JSON.stringify(plan({ memoriesFile: arg('memories') }), null, 2));
  } catch (e) { console.error('extractor backfill failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { plan, apply, rollback, LABEL };
