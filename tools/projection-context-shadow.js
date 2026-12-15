'use strict';

const fs = require('node:fs');
const path = require('node:path');
const c = require('../src/projection-context');

const dataDir = path.join(__dirname, '..', 'data');
const rows = fs.readFileSync(path.join(dataDir, 'memory-contract-shadow.jsonl'), 'utf8')
  .split(/\n/).filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
const projections = rows.filter((x) => x.type === 'projection');
const out = {
  owner: c.buildProjectionContext({ projections, audience: 'owner' }),
  scope: c.buildProjectionContext({ projections, audience: 'scope' }),
};
const file = path.join(dataDir, 'projection-context-shadow.json');
fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...out }, null, 2), 'utf8');
console.log(JSON.stringify({ file, owner: out.owner.count, scope: out.scope.count }, null, 2));
