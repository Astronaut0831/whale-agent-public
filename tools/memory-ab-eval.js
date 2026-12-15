'use strict';

/**
 * Memory A/B retrieval eval: fact vs Claim on the local gold set.
 * Read-only; does not write memory. Requires a running memory-server.
 */

const fs = require('node:fs');
const path = require('node:path');

async function recall(base, token, { scope, query, source }) {
  const r = await fetch(base.replace(/\/$/, '') + '/recall', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': token },
    body: JSON.stringify({ scope, query, source, limit: 3, isMaster: true }),
  });
  const d = await r.json();
  if (!r.ok || d.ok === false) throw new Error(d.error || 'recall HTTP ' + r.status);
  return d.items || [];
}

function hit(items, needles) {
  const text = items.map((x) => String(x.text || '')).join('\n');
  return (needles || []).some((n) => text.includes(String(n)));
}

async function run({ base = 'http://127.0.0.1:8791', token, casesFile, outFile } = {}) {
  const file = casesFile || path.join(__dirname, '..', 'evals', 'memory', 'cases.local.jsonl');
  const cases = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const positives = cases.filter((c) => !c.expectNone);
  const result = { cases: positives.length, fact: 0, claim: 0, both: 0, factOnly: 0, claimOnly: 0, neither: 0 };
  for (const c of positives) {
    const fh = hit(await recall(base, token, { scope: c.scope, query: c.query, source: 'fact' }), c.expectAny);
    const ch = hit(await recall(base, token, { scope: c.scope, query: c.query, source: 'claim' }), c.expectAny);
    if (fh) result.fact += 1;
    if (ch) result.claim += 1;
    if (fh && ch) result.both += 1;
    else if (fh) result.factOnly += 1;
    else if (ch) result.claimOnly += 1;
    else result.neither += 1;
  }
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
  return result;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf('--' + name);
    return i >= 0 ? args[i + 1] : fallback;
  };
  run({
    base: arg('base', 'http://127.0.0.1:8791'),
    token: process.env.WHALE_WECHAT_INBOUND_TOKEN || '',
    casesFile: arg('cases', undefined),
    outFile: arg('out', undefined),
  }).then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error('memory A/B failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { run, hit };
