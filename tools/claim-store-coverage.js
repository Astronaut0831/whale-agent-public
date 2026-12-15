'use strict';

/** Read-only Claim store coverage against active facts. */

const fs = require('node:fs');
const path = require('node:path');
const { latestByFact, factIdOf } = require('../src/claim-versioning');

function report({ memoriesFile, claimsFile } = {}) {
  const memories = JSON.parse(fs.readFileSync(memoriesFile || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  const claims = new Set(
    latestByFact(
      fs.readFileSync(claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl'), 'utf8')
        .split(/\r?\n/).filter(Boolean).map((line) => {
          try { return JSON.parse(line); } catch { return null; }
        }).filter(Boolean),
    ).map((c) => factIdOf(c)),
  );
  let active = 0;
  let covered = 0;
  const missing = [];
  for (const [scope, sess] of Object.entries(memories.sessions || {})) {
    for (const fact of (sess.items || [])) {
      if (!fact || (fact.state || 'active') !== 'active') continue;
      active += 1;
      const id = String(fact.id || '');
      if (claims.has(id)) covered += 1;
      else if (missing.length < 20) missing.push({ id: String(fact.id || ''), scope });
    }
  }
  return { active, covered, missing: active - covered, sample: missing };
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
