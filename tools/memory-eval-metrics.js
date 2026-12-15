'use strict';

/** Retrieval metrics + keyword/embedding/hybrid ablation. Read-only temp copy. */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

function relevant(text, wants) {
  const t = String(text || '');
  return (wants || []).some((w) => t.includes(String(w)));
}

function scoreRanks(rankedTexts, wants, k = 5) {
  const rel = rankedTexts.slice(0, k).map((t) => (relevant(t, wants) ? 1 : 0));
  const first = rel.findIndex((x) => x === 1);
  const rr = first >= 0 ? 1 / (first + 1) : 0;
  const dcg = rel.reduce((s, x, i) => s + (x ? 1 / Math.log2(i + 2) : 0), 0);
  const idealN = Math.min(rel.filter((x) => x).length, k);
  const idcg = Array.from({ length: idealN }, (_, i) => 1 / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return {
    r1: rel[0] === 1 ? 1 : 0,
    r3: rel.slice(0, 3).some((x) => x) ? 1 : 0,
    r5: rel.slice(0, 5).some((x) => x) ? 1 : 0,
    rr,
    ndcg: idcg ? dcg / idcg : 0,
  };
}

function aggregate(rows) {
  const n = rows.length || 1;
  const avg = (key) => Number((rows.reduce((s, r) => s + r[key], 0) / n).toFixed(4));
  return { cases: rows.length, recall1: avg('r1'), recall3: avg('r3'), recall5: avg('r5'), mrr: avg('rr'), ndcg5: avg('ndcg') };
}

function rrf(lists, topK = 5) {
  const scores = new Map();
  const texts = new Map();
  for (const list of lists) {
    (list || []).forEach((x, i) => {
      const t = String(x.text || '');
      if (!t) return;
      scores.set(t, (scores.get(t) || 0) + 1 / (60 + i + 1));
      if (!texts.has(t)) texts.set(t, x);
    });
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, topK).map(([t]) => texts.get(t));
}

if (require.main === module) (async () => {
  const root = path.join(__dirname, '..');
  const dataDir = path.join(root, 'data');
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  const embedUrl = process.argv.includes('--no-embed') ? '' : String((cfg.group && cfg.group.embedUrl) || '');
  const casesFile = (process.argv.find((a) => a.startsWith('--cases=')) || '').slice('--cases='.length)
    || path.join(root, 'evals', 'memory', 'cases.local.jsonl');
  const sourceFilter = (process.argv.find((a) => a.startsWith('--source=')) || '').slice('--source='.length);
  const cases = fs.readFileSync(casesFile, 'utf8').split(/\r?\n/).filter(Boolean).map((x) => JSON.parse(x))
    .filter((c) => c.scope && c.query && Array.isArray(c.expectAny) && c.expectAny.length)
    .filter((c) => !sourceFilter || String(c.source || '') === sourceFilter);
  const modes = process.argv.includes('--no-embed') ? ['keyword', 'hybrid'] : ['keyword', 'embedding', 'hybrid'];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-metrics-'));
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  const rows = [];
  const unanswerable = [];
  try {
    fs.copyFileSync(path.join(dataDir, 'memories.json'), path.join(tmp, 'memories.json'));
    memories.setDataDir(tmp);
    for (const c of cases) {
      const texts = (((raw.sessions || {})[c.scope] || {}).items || [])
        .filter((x) => (x.state || 'active') === 'active')
        .map((x) => String(x.text || ''));
      const answerable = texts.some((t) => c.expectAny.some((w) => t.includes(String(w))));
      if (!answerable) { unanswerable.push(c.id); continue; }
      const out = { id: c.id, scope: c.scope, modes: {} };
      for (const mode of modes) {
        const hits = await memories.search(c.scope, c.query, { topK: 5, embedUrl, mode, minScore: 0, cutoffFactor: 0 });
        out.modes[mode] = scoreRanks((hits || []).map((x) => String(x.text)), c.expectAny, 5);
      }
      if (!process.argv.includes('--no-embed')) {
        for (const lw of [0.25, 0.50]) {
          const hits = await memories.search(c.scope, c.query, { topK: 5, embedUrl, mode: 'hybrid', minScore: 0, cutoffFactor: 0, lexicalWeight: lw });
          out.modes['hybrid_lw' + String(lw).replace('.', '')] = scoreRanks((hits || []).map((x) => String(x.text)), c.expectAny, 5);
        }
        const kw = await memories.search(c.scope, c.query, { topK: 10, embedUrl: '', mode: 'keyword', minScore: 0, cutoffFactor: 0 });
        const emb = await memories.search(c.scope, c.query, { topK: 10, embedUrl, mode: 'embedding', minScore: 0, cutoffFactor: 0 });
        out.modes.rrf = scoreRanks(rrf([kw, emb], 5).map((x) => String(x.text)), c.expectAny, 5);
      }
      rows.push(out);
    }
  } finally {
    memories.setDataDir(dataDir);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
  const report = { cases: rows.length, skippedUnanswerable: unanswerable.length, unanswerable, modes: {} };
  const reportModes = [...new Set(rows.flatMap((r) => Object.keys(r.modes)))];
  for (const mode of reportModes) report.modes[mode] = aggregate(rows.map((r) => r.modes[mode]));
  const outFile = path.join(dataDir, 'eval-metrics.json');
  fs.writeFileSync(outFile, JSON.stringify({ report, rows }, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  console.log('report:', outFile);
})();

module.exports = { scoreRanks, aggregate, relevant, rrf };
