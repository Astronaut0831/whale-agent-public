'use strict';

/** Read-only Claim store coverage against active facts. */

const fs = require('node:fs');
const path = require('node:path');
const { latestByFact, factIdOf } = require('../src/claim-versioning');
const { lifecycleBlock } = require('../src/claim-recall');

function report({ memoriesFile, claimsFile } = {}) {
  const memories = JSON.parse(fs.readFileSync(memoriesFile || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  const rows = fs.readFileSync(claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl'), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line, i) => {
      try { return JSON.parse(line); } catch { throw new Error('invalid Claim JSON at record ' + (i + 1)); }
    });
  const claims = new Map(latestByFact(rows).map((c) => [factIdOf(c), c]));
  const facts = new Map();
  let activeCovered = 0;
  let shadowCovered = 0;
  let scopesAtCapacity = 0;
  let active = 0;
  let covered = 0;
  const missing = [];
  for (const [scope, sess] of Object.entries(memories.sessions || {})) {
    if ((sess.items || []).length >= 600) scopesAtCapacity += 1;
    for (const fact of (sess.items || [])) {
      if (fact?.id) facts.set(String(fact.id), fact);
      if (!fact || (fact.state || 'active') !== 'active') continue;
      active += 1;
      const id = String(fact.id || '');
      if (claims.has(id)) {
        covered += 1;
        const claim = claims.get(id);
        if (claim.status === 'active' && !lifecycleBlock(claim, fact)) activeCovered += 1;
        if (claim.status === 'shadow') shadowCovered += 1;
      } else if (missing.length < 20) missing.push({ id: String(fact.id || ''), scope });
    }
  }
  const blocked = { missingFact: 0, inactive: 0, deleted: 0, scopeMismatch: 0 };
  let activeClaims = 0;
  let standalone = 0;
  for (const [id, claim] of claims) {
    if (claim.status !== 'active') continue;
    activeClaims += 1;
    const reason = lifecycleBlock(claim, facts.get(id));
    if (reason) blocked[reason] += 1;
    else if (!facts.has(id)) standalone += 1;
  }
  return {
    active, covered, missing: active - covered, sample: missing,
    activeCovered, shadowCovered, activeClaims, blocked, standalone, scopesAtCapacity,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    console.log(JSON.stringify(report({ memoriesFile: opt('--memories'), claimsFile: opt('--claims') }), null, 2));
  } catch (e) {
    console.error('claim coverage failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { report };
