'use strict';

/** Normalize shadow modality: quoted requires an actual quote mark in value/evidence. */

const fs = require('node:fs');
const path = require('node:path');

const QUOTE_RE = /[“”"「」『』]/;

function normalize(rows, claimsById) {
  const out = [];
  const stats = { total: 0, downgraded: 0 };
  for (const row of (rows || [])) {
    if (!row || row.error) continue;
    stats.total += 1;
    let next = { ...row };
    if (row.modality === 'quoted') {
      const claim = claimsById.get(String(row.claimId)) || {};
      const value = String(claim.value || '');
      const evidence = (claim.evidence || []).map((e) => String(e.quote || '')).join(' ');
      if (!QUOTE_RE.test(value) && !QUOTE_RE.test(evidence)) {
        next.modality = 'asserted';
        next.originalModality = 'quoted';
        next.normalized = 'quoted_without_quote_mark';
        stats.downgraded += 1;
      }
    }
    out.push(next);
  }
  return { rows: out, stats };
}

function build({ shadowFile, claimsFile, outFile } = {}) {
  const sf = shadowFile || path.join(__dirname, '..', 'data', 'modal-shadow-final.jsonl');
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const of = outFile || path.join(__dirname, '..', 'data', 'modal-shadow-normalized.jsonl');
  const claims = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const byId = new Map(claims.map((c) => [String(c.id), c]));
  const rows = fs.readFileSync(sf, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const result = normalize(rows, byId);
  fs.writeFileSync(of, result.rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  return { ...result.stats, outFile: of };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    console.log(JSON.stringify(build({ shadowFile: arg('shadow'), claimsFile: arg('claims'), outFile: arg('out') }), null, 2));
  } catch (e) { console.error('modal normalize failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { normalize, build, QUOTE_RE };
