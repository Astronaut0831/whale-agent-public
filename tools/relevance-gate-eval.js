'use strict';

/** Offline relevance-gate sweep. Read-only temp copy. */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

function gate(items, c, k) {
  return (items || []).filter((x) => Number(x.cos || 0) >= c || Number(x.kw || 0) >= k);
}

function relevant(text, wants) {
  return (wants || []).some((w) => String(text || '').includes(String(w)));
}

(async () => {
  const root = path.join(__dirname, '..');
  const dataDir = path.join(root, 'data');
  const casesFile = (process.argv.find((a) => a.startsWith('--cases=')) || '').slice('--cases='.length)
    || path.join(root, 'evals', 'memory', 'cases.local.jsonl');
  const cases = fs.readFileSync(casesFile, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse)
    .filter((c) => c.scope && c.query && Array.isArray(c.expectAny) && c.expectAny.length);
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  const answerable = cases.filter((c) => (((raw.sessions || {})[c.scope] || {}).items || [])
    .some((x) => (x.state || 'active') === 'active' && c.expectAny.some((w) => String(x.text || '').includes(String(w)))));
  const unanswerable = cases.filter((c) => !answerable.includes(c));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-gate-'));
  fs.copyFileSync(path.join(dataDir, 'memories.json'), path.join(tmp, 'memories.json'));
  memories.setDataDir(tmp);
  const rows = [];
  try {
    for (const c of cases) {
      const items = await memories.search(c.scope, c.query, { topK: 20, embedUrl: String((JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).group || {}).embedUrl || ''), minScore: 0, cutoffFactor: 0 });
      rows.push({ id: c.id, expectAny: c.expectAny, items: (items || []).map((x) => ({ text: String(x.text || ''), cos: Number(x.cos) || 0, kw: Number(x.kw) || 0 })) });
    }
  } finally {
    memories.setDataDir(dataDir);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
  const answerableIds = new Set(answerable.map((c) => c.id));
  const results = [];
  for (let c = 0; c <= 0.6; c += 0.05) {
    for (let k = 0; k <= 0.8; k += 0.05) {
      let hit = 0;
      let abstain = 0;
      for (const r of rows) {
        const kept = gate(r.items, c, k).slice(0, 3);
        if (answerableIds.has(r.id)) {
          if (kept.some((x) => relevant(x.text, r.expectAny))) hit += 1;
        } else if (!kept.length) abstain += 1;
      }
      results.push({ cos: Number(c.toFixed(2)), kw: Number(k.toFixed(2)), answerableHit: hit, answerableTotal: answerable.length, abstain, unanswerableTotal: unanswerable.length });
    }
  }
  results.sort((a, b) => (b.answerableHit + b.abstain) - (a.answerableHit + a.abstain) || b.abstain - a.abstain);
  console.log(JSON.stringify({ answerable: answerable.length, unanswerable: unanswerable.length, top: results.slice(0, 12) }, null, 2));
})();
