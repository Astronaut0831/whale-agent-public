'use strict';

/** Versioned backfill of M08 shadow modality into Claim store. Dry-run by default. */

const fs = require('node:fs');
const path = require('node:path');
const claimStore = require('../src/claim-store');
const { latestByFact, factIdOf, buildVersion } = require('../src/claim-versioning');
const { validateClaim } = require('../src/memory-claim-model');

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
}

function plan({ claimsFile, shadowFile } = {}) {
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const sf = shadowFile || path.join(__dirname, '..', 'data', 'modal-shadow-normalized.jsonl');
  const claims = readJsonl(cf);
  const shadow = readJsonl(sf).filter((x) => x && !x.error && x.claimId && x.modality);
  const latest = new Map(latestByFact(claims).map((c) => [factIdOf(c), c]));
  const changes = [];
  const skipped = { noBase: 0, same: 0, invalid: 0 };
  let now = Date.now();
  const seen = new Set();
  for (const row of shadow) {
    const factId = factIdOf({ id: row.claimId });
    if (seen.has(factId)) continue;
    seen.add(factId);
    const base = latest.get(factId);
    if (!base) { skipped.noBase += 1; continue; }
    const same = String(base.modality || '') === String(row.modality || '')
      && JSON.stringify(base.conditions || []) === JSON.stringify(row.conditions || []);
    if (same) { skipped.same += 1; continue; }
    const next = buildVersion(base, {
      value: base.value, subjectId: base.subjectId, audience: base.audience,
      modality: row.modality, conditions: row.conditions,
    }, now++);
    next.modalShadowSource = 'modal-shadow-normalized.jsonl';
    if (validateClaim(next).length) { skipped.invalid += 1; continue; }
    changes.push(next);
  }
  return { claims: claims.length, shadow: shadow.length, changes, skipped };
}

function apply({ claimsFile, shadowFile, backupDir } = {}) {
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const p = plan({ claimsFile: cf, shadowFile });
  if (!p.changes.length) return { applied: false, ...p, changes: undefined };
  const dir = backupDir || path.join(path.dirname(cf), 'backups', 'modal-backfill-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(cf, path.join(dir, 'memory-claims.jsonl.bak'));
  claimStore.setDataDir(path.dirname(cf));
  const added = claimStore.append(p.changes);
  fs.writeFileSync(path.join(dir, 'BACKFILL-MANIFEST.json'), JSON.stringify({
    source: cf, shadow: shadowFile, changes: added, backup: dir, appliedAt: new Date().toISOString(),
  }, null, 2), 'utf8');
  return { applied: true, added, backup: dir, skipped: p.skipped, claims: p.claims, shadow: p.shadow };
}

function rollback({ backupFile, claimsFile } = {}) {
  if (!backupFile) throw new Error('backupFile required');
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  fs.copyFileSync(backupFile, cf);
  return { restored: true, from: backupFile };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    if (args.includes('--rollback')) console.log(JSON.stringify(rollback({ backupFile: arg('rollback'), claimsFile: arg('claims') }), null, 2));
    else if (args.includes('--apply')) console.log(JSON.stringify(apply({ claimsFile: arg('claims'), shadowFile: arg('shadow'), backupDir: arg('backup-dir') }), null, 2));
    else {
      const p = plan({ claimsFile: arg('claims'), shadowFile: arg('shadow') });
      console.log(JSON.stringify({ claims: p.claims, shadow: p.shadow, changes: p.changes.length, skipped: p.skipped, sample: p.changes.slice(0, 5).map((c) => ({ id: c.id, factId: c.factId, modality: c.modality, conditions: c.conditions })) }, null, 2));
    }
  } catch (e) { console.error('modal backfill failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { plan, apply, rollback };
