'use strict';

/** Read-only shadow: map existing episodes/facts into contract v0 JSONL. */
const fs = require('node:fs');
const path = require('node:path');
const c = require('../src/memory-contract');
const { limitJsonl } = require('./jsonl-limit');

const dataDir = path.join(__dirname, '..', 'data');
const outFile = path.join(dataDir, 'memory-contract-shadow.jsonl');
const MAX_BYTES = 32 * 1024 * 1024;

const episodes = fs.readFileSync(path.join(dataDir, 'memory-episodes.jsonl'), 'utf8')
  .split(/\n/).filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);

const memory = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
const facts = [];
for (const [scope, sess] of Object.entries(memory.sessions || {})) {
  for (const item of sess.items || []) facts.push({ ...item, origin: { ...(item.origin || {}), session: scope } });
}

const identities = JSON.parse(fs.readFileSync(path.join(dataDir, 'identities.json'), 'utf8')).identities || {};
const shadow = c.buildShadow({ episodes, facts, identities });
const rows = [
  { type: 'meta', at: new Date().toISOString(), stats: shadow.stats },
  ...shadow.experiences.map((x) => ({ type: 'experience', ...x })),
  ...shadow.entities.map((x) => ({ type: 'entity', ...x })),
  ...shadow.claims.map((x) => ({ type: 'claim', ...x })),
  ...shadow.projections.map((x) => ({ type: 'projection', ...x })),
];
const limited = limitJsonl(rows, MAX_BYTES);
fs.writeFileSync(outFile, limited.text, 'utf8');
console.log(JSON.stringify({
  outFile,
  ...shadow.stats,
  writtenRows: limited.kept,
  totalRows: limited.total,
  truncatedRows: limited.total - limited.kept,
  maxBytes: MAX_BYTES,
}, null, 2));
