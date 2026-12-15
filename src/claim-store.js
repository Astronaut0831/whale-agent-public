'use strict';

/** Append-only Claim store. Shadow-only: never read by recall. */

const fs = require('node:fs');
const path = require('node:path');
const { validateClaim } = require('./memory-claim-model');

let DATA_DIR = path.join(__dirname, '..', 'data');

function setDataDir(dir) { if (dir) DATA_DIR = String(dir); }
function file() { return path.join(DATA_DIR, 'memory-claims.jsonl'); }

function read() {
  try {
    return fs.readFileSync(file(), 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

function search({ q = '', scope = '', status = '' } = {}) {
  const query = String(q || '').trim();
  const wantScope = String(scope || '');
  const wantStatus = String(status || '');
  return read().filter((c) => (!wantScope || String(c.originScope || '') === wantScope)
    && (!wantStatus || String(c.status || '') === wantStatus)
    && (!query || String(c.value || '').includes(query)));
}

function append(claims) {
  const rows = (claims || []).filter((c) => c && c.id);
  if (!rows.length) return 0;
  const existing = new Set(read().map((c) => String(c.id)));
  const out = [];
  for (const claim of rows) {
    const issues = validateClaim(claim);
    if (issues.length) throw new Error('invalid claim ' + claim.id + ': ' + issues.join(','));
    const id = String(claim.id);
    if (existing.has(id)) continue;
    existing.add(id);
    out.push(claim);
  }
  if (!out.length) return 0;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.appendFileSync(file(), out.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  return out.length;
}

module.exports = { setDataDir, read, search, append, file };
