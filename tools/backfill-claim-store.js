'use strict';

/** Backfill Claim store from active facts. Dry-run by default; append-only. */

const fs = require('node:fs');
const path = require('node:path');
const claimStore = require('../src/claim-store');
const { claimFromFact } = require('./memory-claim-model-audit');

function readFacts(dataDir) {
  const file = path.join(dataDir, 'memories.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = [];
  for (const value of Object.values(data.sessions || {})) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const fact of items) {
      if (fact && (fact.state || 'active') === 'active') out.push(fact);
    }
  }
  return out;
}

function plan({ dataDir } = {}) {
  const dir = path.resolve(String(dataDir || path.join(__dirname, '..', 'data')));
  const facts = readFacts(dir);
  const claims = facts.map(claimFromFact).map((c) => (c.evidence && c.evidence.length ? c : { ...c, status: 'shadow' }));
  return { dataDir: dir, facts: facts.length, claims: claims.length, claimsData: claims };
}

function apply({ dataDir } = {}) {
  const dir = path.resolve(String(dataDir || path.join(__dirname, '..', 'data')));
  const p = plan({ dataDir: dir });
  const file = path.join(dir, 'memory-claims.jsonl');
  let backup = '';
  if (fs.existsSync(file)) {
    backup = file + '.before-backfill-' + Date.now();
    fs.copyFileSync(file, backup);
  }
  claimStore.setDataDir(dir);
  const added = claimStore.append(p.claimsData);
  return { dataDir: dir, facts: p.facts, claims: p.claims, added, backup };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--data-dir');
  try {
    console.log(JSON.stringify(args.includes('--apply') ? apply({ dataDir: i >= 0 ? args[i + 1] : undefined }) : plan({ dataDir: i >= 0 ? args[i + 1] : undefined }), null, 2));
  } catch (e) {
    console.error('claim backfill failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { plan, apply };
