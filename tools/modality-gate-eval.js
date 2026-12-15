'use strict';

/** Check excludeModalities against active claim labels. Read-only. */

const fs = require('node:fs');
const path = require('node:path');
const { latestByFact } = require('../src/claim-versioning');

(async () => {
  const base = path.join(__dirname, '..');
  const rows = fs.readFileSync(path.join(base, 'data', 'memory-claims.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const active = latestByFact(rows).filter((c) => c.status === 'active' && ['quoted', 'hypothetical', 'uncertain'].includes(String(c.modality || '')) && c.originScope && String(c.value || '').trim());
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = Math.max(1, Number(limitArg ? limitArg.slice(8) : 30) || 30);
  const step = active.length / Math.min(limit, active.length);
  const sample = Array.from({ length: Math.min(limit, active.length) }, (_, i) => active[Math.floor(i * step)]);
  const token = process.env.WHALE_WECHAT_INBOUND_TOKEN || '';
  const call = async (c, extra = {}) => {
    const r = await fetch('http://127.0.0.1:8791/recall', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bot-token': token },
      body: JSON.stringify({ scope: c.originScope, query: String(c.value).slice(0, 80), limit: 20, isMaster: true, source: 'claim', ...extra }),
    });
    return (await r.json()).items || [];
  };
  const results = [];
  for (const c of sample) {
    const baseline = await call(c);
    const present = baseline.some((x) => String(x.id) === String(c.id));
    if (!present) { results.push({ id: c.id, modality: c.modality, status: 'skip_not_retrieved' }); continue; }
    const filtered = await call(c, { excludeModalities: [c.modality] });
    const still = filtered.some((x) => String(x.id) === String(c.id));
    results.push({ id: c.id, modality: c.modality, status: still ? 'fail' : 'pass' });
  }
  const report = { sampled: sample.length, pass: results.filter((x) => x.status === 'pass').length, fail: results.filter((x) => x.status === 'fail').length, skipped: results.filter((x) => x.status.startsWith('skip')).length, results };
  fs.writeFileSync(path.join(base, 'data', 'modality-gate-eval.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({ sampled: report.sampled, pass: report.pass, fail: report.fail, skipped: report.skipped }, null, 2));
})().catch((e) => { console.error('modality gate eval failed:', e.message); process.exitCode = 1; });
