'use strict';

/** Check whether queries with no answer in active facts abstain. Read-only temp copy. */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

(async () => {
  const root = path.join(__dirname, '..');
  const dataDir = path.join(root, 'data');
  const casesFile = (process.argv.find((a) => a.startsWith('--cases=')) || '').slice('--cases='.length)
    || path.join(root, 'evals', 'memory', 'cases.local.jsonl');
  const cases = fs.readFileSync(casesFile, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse)
    .filter((c) => c.scope && c.query && Array.isArray(c.expectAny) && c.expectAny.length);
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  const unanswerable = cases.filter((c) => {
    const items = ((raw.sessions || {})[c.scope] || {}).items || [];
    return !items.some((x) => (x.state || 'active') === 'active' && c.expectAny.some((w) => String(x.text || '').includes(String(w))));
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-abstain-'));
  fs.copyFileSync(path.join(dataDir, 'memories.json'), path.join(tmp, 'memories.json'));
  memories.setDataDir(tmp);
  let empty = 0;
  let emptyProduction = 0;
  const rows = [];
  try {
    for (const c of unanswerable) {
      const prod = await memories.search(c.scope, c.query, { topK: 3, embedUrl: '' });
      const hits = await memories.search(c.scope, c.query, { topK: 3, embedUrl: '', minScore: 0, cutoffFactor: 0 });
      const okProd = !prod || !prod.length;
      const ok = !hits || !hits.length;
      if (okProd) emptyProduction += 1;
      if (ok) empty += 1;
      rows.push({ id: c.id, query: c.query, emptyProduction: okProd, emptyZeroThreshold: ok, prodGot: (prod || []).map((x) => String(x.text).slice(0, 50)) });
    }
  } finally {
    memories.setDataDir(dataDir);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
  console.log(JSON.stringify({ cases: unanswerable.length, emptyProduction, nonEmptyProduction: unanswerable.length - emptyProduction, emptyZeroThreshold: empty, nonEmptyZeroThreshold: unanswerable.length - empty, rows }, null, 2));
})().catch((e) => { console.error('abstention eval failed:', e.message); process.exitCode = 1; });
