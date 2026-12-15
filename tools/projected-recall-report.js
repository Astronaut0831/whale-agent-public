'use strict';

/** Read-only report for projected-recall shadow. */
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'data', 'projected-recall-shadow.jsonl');
const rows = fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split(/\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : [];
const byScope = {};
for (const r of rows) {
  const key = String(r.scope || 'unknown');
  const x = byScope[key] || (byScope[key] = { records: 0, before: 0, after: 0, dropped: 0, queries: [] });
  x.records += 1;
  x.before += Number(r.before) || 0;
  x.after += Number(r.after) || 0;
  x.dropped += Array.isArray(r.dropped) ? r.dropped.length : 0;
  if (r.query) x.queries.push(String(r.query).slice(0, 60));
}
const summary = {
  records: rows.length,
  before: rows.reduce((n, r) => n + (Number(r.before) || 0), 0),
  after: rows.reduce((n, r) => n + (Number(r.after) || 0), 0),
  dropped: rows.reduce((n, r) => n + (Array.isArray(r.dropped) ? r.dropped.length : 0), 0),
  byScope,
};
console.log(JSON.stringify(summary, null, 2));
