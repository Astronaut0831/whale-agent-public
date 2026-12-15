'use strict';

/**
 * Rebuild memories.json as a Claim-consistent Belief materialization.
 * Safety: dry-run by default; --apply backs up first; --rollback restores a backup.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { writeFileAtomic } = require('../src/atomic-write');
const { latestByFact, factIdOf } = require('../src/claim-versioning');

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function build({ memoriesFile, claimsFile } = {}) {
  const mf = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const data = readJson(mf);
  const claims = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const byId = new Map(latestByFact(claims).map((c) => [factIdOf(c), c]));
  let active = 0;
  let covered = 0;
  const missing = [];
  const mismatch = [];
  for (const [scope, sess] of Object.entries(data.sessions || {})) {
    for (const fact of ((sess && sess.items) || [])) {
      if (!fact || (fact.state || 'active') !== 'active') continue;
      active += 1;
      const c = byId.get(String(fact.id || ''));
      if (!c) { if (missing.length < 20) missing.push({ scope, id: fact.id }); continue; }
      covered += 1;
      if (String(c.value || '') !== String(fact.text || '') && mismatch.length < 20) {
        mismatch.push({ scope, id: fact.id });
      }
    }
  }
  const proposed = {
    ...data,
    updatedAt: Date.now(),
    materialization: {
      from: 'memory-claims.jsonl',
      version: 1,
      sourceSha256: sha(cf),
      builtAt: new Date().toISOString(),
    },
  };
  const manifest = {
    sourceMemories: mf,
    sourceClaims: cf,
    sourceMemoriesSha256: sha(mf),
    sourceClaimsSha256: sha(cf),
    active, covered, missing, mismatch,
    canApply: missing.length === 0 && mismatch.length === 0,
    counts: { sessions: Object.keys(data.sessions || {}).length },
  };
  return { proposed, manifest };
}

function apply({ memoriesFile, claimsFile, backupDir } = {}) {
  const mf = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const { proposed, manifest } = build({ memoriesFile: mf, claimsFile: cf });
  if (!manifest.canApply) throw new Error('refusing apply: missing=' + manifest.missing.length + ' mismatch=' + manifest.mismatch.length);
  const dir = backupDir || path.join(path.dirname(mf), 'backups', 'belief-rebuild-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const mbak = path.join(dir, 'memories.json.bak');
  const cbak = path.join(dir, 'memory-claims.jsonl.bak');
  fs.copyFileSync(mf, mbak);
  fs.copyFileSync(cf, cbak);
  writeFileAtomic(mf, JSON.stringify(proposed, null, 1));
  fs.writeFileSync(path.join(dir, 'REBUILD-MANIFEST.json'), JSON.stringify({ ...manifest, backup: dir, appliedAt: new Date().toISOString() }, null, 2), 'utf8');
  return { applied: true, backup: dir, manifest };
}

function rollback({ backupFile, memoriesFile } = {}) {
  if (!backupFile) throw new Error('backupFile required');
  const mf = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  fs.copyFileSync(backupFile, mf);
  return { restored: true, from: backupFile };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    if (args.includes('--rollback')) {
      console.log(JSON.stringify(rollback({ backupFile: arg('rollback'), memoriesFile: arg('memories') }), null, 2));
    } else if (args.includes('--apply')) {
      console.log(JSON.stringify(apply({ memoriesFile: arg('memories'), claimsFile: arg('claims'), backupDir: arg('backup-dir') }), null, 2));
    } else {
      const { manifest } = build({ memoriesFile: arg('memories'), claimsFile: arg('claims') });
      console.log(JSON.stringify(manifest, null, 2));
    }
  } catch (e) { console.error('rebuild failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { build, apply, rollback };
