'use strict';

/** Read-only contract check for the Claim subset of active facts. */

const fs = require('node:fs');
const path = require('node:path');

const POLARITY = new Set(['positive', 'negative']);
const MODALITY = new Set(['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain']);

function audit(file) {
  const data = JSON.parse(fs.readFileSync(file || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  let active = 0;
  let claims = 0;
  const invalid = [];
  for (const [sessionKey, value] of Object.entries(data.sessions || {})) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) {
      if (!item || (item.state || 'active') !== 'active') continue;
      active += 1;
      if (!item.polarity && !item.modality) continue;
      claims += 1;
      const issues = [];
      if (item.polarity && !POLARITY.has(String(item.polarity))) issues.push('bad_polarity');
      if (item.modality && !MODALITY.has(String(item.modality))) issues.push('bad_modality');
      if (issues.length) invalid.push({ id: String(item.id || ''), scope: String(item.scope || sessionKey), issues });
    }
  }
  return { active, claims, invalid: invalid.length, examples: invalid.slice(0, 5) };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--memories');
  try {
    console.log(JSON.stringify(audit(i >= 0 ? args[i + 1] : undefined), null, 2));
  } catch (e) {
    console.error('claim audit failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { audit };
