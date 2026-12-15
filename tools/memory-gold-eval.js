'use strict';

const fs = require('node:fs');
const path = require('node:path');

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((x) => JSON.parse(x));
}

async function modalityNegatives({ base, token, rows, claimsFile } = {}) {
  const claims = readJsonl(claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl'));
  const byId = new Map(claims.map((c) => [String(c.id), c]));
  const out = [];
  for (const r of rows) {
    const c = byId.get(String(r.claimId));
    const scope = c && c.originScope ? String(c.originScope) : '';
    if (!scope) { out.push({ id: r.id, status: 'skip_no_claim' }); continue; }
    const call = async (extra) => {
      const res = await fetch(base.replace(/\/$/, '') + '/recall', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bot-token': token },
        body: JSON.stringify({ scope, query: r.query, limit: 20, isMaster: true, source: 'claim', ...extra }),
      });
      return (await res.json()).items || [];
    };
    const baseline = await call({});
    const present = baseline.some((x) => String(x.id) === String(r.claimId));
    if (!present) { out.push({ id: r.id, status: 'skip_not_retrieved' }); continue; }
    const filtered = await call({ excludeModalities: [r.modality] });
    const still = filtered.some((x) => String(x.id) === String(r.claimId));
    out.push({ id: r.id, status: still ? 'fail' : 'pass', claimId: r.claimId, modality: r.modality });
  }
  return out;
}

if (require.main === module) {
  (async () => {
    const base = path.join(__dirname, '..');
    const negs = readJsonl(path.join(base, 'evals', 'memory', 'modality-negatives-draft.jsonl'));
    const token = process.env.WHALE_WECHAT_INBOUND_TOKEN || '';
    const m = await modalityNegatives({ base: 'http://127.0.0.1:8791', token, rows: negs });
    console.log(JSON.stringify({ modality: { pass: m.filter((x) => x.status === 'pass').length, fail: m.filter((x) => x.status === 'fail').length, skipped: m.filter((x) => x.status.startsWith('skip')).length, rows: m } }, null, 2));
  })().catch((e) => { console.error('gold eval failed:', e.message); process.exitCode = 1; });
}

module.exports = { modalityNegatives };
