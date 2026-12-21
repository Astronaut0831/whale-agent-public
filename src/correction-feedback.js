'use strict';

const fs = require('node:fs');
const path = require('node:path');

function load(dataDir) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(String(dataDir), 'memory-corrections.json'), 'utf8'));
    return Array.isArray(d) ? d : [];
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.error('[corrections] load failed:', e.code || 'invalid JSON');
    return [];
  }
}

function suppressed(text, scope, dataDir, rows = load(dataDir)) {
  const t = String(text || '');
  if (!t) return false;
  return rows.some((c) => c && c.oldText && String(c.oldText).trim()
    && (!c.scope || String(c.scope) === String(scope))
    && t.includes(String(c.oldText)));
}

module.exports = { load, suppressed };
