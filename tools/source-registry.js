'use strict';

/** Read-only source credibility / extractor version registry v0. No writes. */

const fs = require('node:fs');
const path = require('node:path');

function bucket(confidence) {
  const n = Number(confidence);
  if (!Number.isFinite(n)) return 'missing';
  if (n < 0.5) return '<0.5';
  if (n < 0.7) return '0.5-0.7';
  if (n < 0.9) return '0.7-0.9';
  return '>=0.9';
}

function build({ claimsFile, memoriesFile } = {}) {
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const mf = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  const claims = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  const memories = JSON.parse(fs.readFileSync(mf, 'utf8'));
  const count = (rows, field) => rows.reduce((acc, x) => {
    const key = String(x[field] || '(missing)');
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const facts = [];
  for (const sess of Object.values(memories.sessions || {})) {
    for (const f of ((sess && sess.items) || [])) if ((f.state || 'active') === 'active') facts.push(f);
  }
  return {
    claims: claims.length,
    claimExtractorVersion: count(claims, 'extractorVersion'),
    claimSourceType: count(claims, 'sourceType'),
    claimConfidence: claims.reduce((acc, c) => { const k = bucket(c.confidence); acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
    claimWithEvidence: claims.filter((c) => Array.isArray(c.evidence) && c.evidence.length).length,
    facts: facts.length,
    factSourceStatus: count(facts, 'sourceStatus'),
    factExtractorVersion: count(facts, 'extractorVersion'),
    factConfidence: facts.reduce((acc, f) => { const k = bucket(f.confidence); acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    console.log(JSON.stringify(build({ claimsFile: arg('claims'), memoriesFile: arg('memories') }), null, 2));
  } catch (e) { console.error('source registry failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { build, bucket };
