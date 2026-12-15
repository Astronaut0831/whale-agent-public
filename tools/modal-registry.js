'use strict';

/** Read-only modality/negation registry v0. No writes. */

const fs = require('node:fs');
const path = require('node:path');

function build({ claimsFile } = {}) {
  const file = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const claims = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  const count = (field) => claims.reduce((acc, c) => {
    const key = String(c[field] || '(missing)');
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const conditions = claims.filter((c) => c.conditions && (Array.isArray(c.conditions) ? c.conditions.length : true)).length;
  const quoted = claims.filter((c) => String(c.modality || '') === 'quoted').length;
  return {
    claims: claims.length,
    polarity: count('polarity'),
    modality: count('modality'),
    sensitivity: count('sensitivity'),
    withConditions: conditions,
    quoted,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--claims');
  try {
    console.log(JSON.stringify(build({ claimsFile: i >= 0 ? args[i + 1] : undefined }), null, 2));
  } catch (e) { console.error('modal registry failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { build };
