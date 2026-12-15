'use strict';

/** Evaluate real cases from evals/memory/cases.local.jsonl. Read-only. */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

const root = path.join(__dirname, '..');
const dataDir = path.join(root, 'data');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const embedUrl = process.argv.includes('--no-embed') ? '' : String((cfg.group && cfg.group.embedUrl) || '');
const casesFile = (process.argv.find((a) => a.startsWith('--cases=')) || '').slice('--cases='.length)
  || path.join(root, 'evals', 'memory', 'cases.local.jsonl');

function loadCases() {
  return fs.readFileSync(casesFile, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

(async () => {
  const cases = loadCases();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-eval-local-'));
  try {
    fs.copyFileSync(path.join(dataDir, 'memories.json'), path.join(tmp, 'memories.json'));
    memories.setDataDir(tmp);
    const byScope = new Map();
    for (const c of cases) {
      if (!c.scope || !c.query) continue;
      if (!byScope.has(c.scope)) byScope.set(c.scope, []);
      byScope.get(c.scope).push(c);
    }
    let hit = 0;
    let total = 0;
    for (const [scope, rows] of byScope) {
      let scopeHit = 0;
      for (const c of rows) {
        const r = await memories.blockForWithItems(scope, c.query, { topK: 3, embedUrl });
        const texts = (r.items || []).map((x) => String(x.text));
        const wants = Array.isArray(c.expectAny) ? c.expectAny : [];
        const ok = wants.length ? texts.some((t) => wants.some((w) => t.includes(String(w)))) : false;
        total += 1;
        if (ok) { hit += 1; scopeHit += 1; }
        console.log((ok ? '✓' : '✗') + ' [' + c.id + '] ' + c.query + ' → ' + (texts.join('｜') || '（无召回）').slice(0, 180));
      }
      console.log('scope=' + scope + ' hit@3=' + scopeHit + '/' + rows.length);
    }
    console.log('TOTAL hit@3:', hit + '/' + total);
  } finally {
    memories.setDataDir(dataDir);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
})();
