'use strict';

/**
 * Memory A/B retrieval eval: fact vs Claim on the local gold set.
 * --offline-claim runs the production Claim scorer without embedding or writes.
 * The original A/B mode calls a server and may update usage and review data.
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

function offlineClaim(cases, sessions, claims, select = null) {
  const { recallClaimsScored } = require('../src/claim-recall');
  const factsById = new Map();
  for (const session of Object.values(sessions)) {
    for (const fact of session.items || []) if (fact.id) factsById.set(String(fact.id), fact);
  }
  const result = { cases: cases.length, positives: 0, hitAt3: 0, negatives: 0, falseReturns: 0,
    forbiddenCases: 0, forbiddenHits: 0, skipped: 0 };
  for (const c of cases) {
    if (!c.scope || !c.query || c.asOf || (!c.expectNone && !c.expectAny?.length && !c.forbiddenAny?.length)) {
      result.skipped += 1;
      continue;
    }
    const options = {
      scope: c.scope, query: c.query, factsById, limit: 3,
      isMaster: c.isMaster ?? (c.scope === 'gui:whale'),
    };
    const items = select ? select(claims, options, c) : recallClaimsScored(claims, options);
    if (c.expectNone) {
      result.negatives += 1;
      if (items.length) result.falseReturns += 1;
    } else if (c.expectAny?.length) {
      result.positives += 1;
      if (hit(items, c.expectAny)) result.hitAt3 += 1;
    }
    if (c.forbiddenAny?.length) {
      result.forbiddenCases += 1;
      if (hit(items, c.forbiddenAny)) result.forbiddenHits += 1;
    }
  }
  return result;
}

async function run({ base = 'http://127.0.0.1:8791', token, casesFile, outFile, offline = false, dataDir = path.join(__dirname, '..', 'data') } = {}) {
  const file = casesFile || path.join(__dirname, '..', 'evals', 'memory', 'cases.local.jsonl');
  const cases = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  if (offline) {
    const { sessions } = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
    const claims = fs.readFileSync(path.join(dataDir, 'memory-claims.jsonl'), 'utf8')
      .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    return offlineClaim(cases, sessions, claims);
  }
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
    offline: args.includes('--offline-claim'),
    dataDir: arg('data-dir', undefined),
    base: arg('base', 'http://127.0.0.1:8791'),
    token: process.env.WHALE_WECHAT_INBOUND_TOKEN || '',
    casesFile: arg('cases', undefined),
    outFile: arg('out', undefined),
  }).then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error('memory A/B failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { run, hit, offlineClaim };
