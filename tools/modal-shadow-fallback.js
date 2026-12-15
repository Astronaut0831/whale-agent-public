'use strict';

/** Per-claim fallback for modal shadow gaps. Shadow-only. */

const fs = require('node:fs');
const path = require('node:path');
const { apiKey } = require('./memory-model-ab');
const { parseVerdict } = require('./modal-shadow');

async function complete(prompt) {
  const key = apiKey();
  if (!key) throw new Error('no model key');
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: 'deepseek-flash', temperature: 0, max_tokens: 2500, messages: [{ role: 'user', content: prompt }] }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('model HTTP ' + r.status);
  return String(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').trim();
}

async function run({ claimsFile, successFile, outFile, limit = 401, concurrency = 4, completeFn = complete } = {}) {
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const sf = successFile || path.join(__dirname, '..', 'data', 'modal-shadow-final.jsonl');
  const of = outFile || path.join(__dirname, '..', 'data', 'modal-shadow-fallback.jsonl');
  const claims = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => JSON.parse(l));
  const done = new Set();
  try {
    for (const line of fs.readFileSync(sf, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try { done.add(String(JSON.parse(line).claimId)); } catch (e) { console.error('[modal-fallback] bad success line:', e && e.message); }
    }
  } catch (e) { if (e && e.code !== 'ENOENT') console.error('[modal-fallback] success read failed:', e.message); }
  const todo = claims.filter((c) => !done.has(String(c.id))).slice(0, limit);
  fs.mkdirSync(path.dirname(of), { recursive: true });
  const result = { todo: todo.length, ok: 0, errors: 0, byModality: {}, withConditions: 0, outFile: of };
  let cursor = 0;
  async function worker() {
    while (cursor < todo.length) {
      const c = todo[cursor++];
      const evidence = (c.evidence || []).map((e) => String(e.quote || '')).filter(Boolean).slice(0, 3).join('\n');
      const prompt = '判断这条主张的语气。只输出 JSON：{"modality":"asserted|quoted|hypothetical|joking|uncertain","conditions":["..."]}。'
        + 'quoted=转述；hypothetical=如果/假设；joking=玩笑；uncertain=可能；无条件空数组。\n\n主张：' + String(c.value || '').slice(0, 300) + '\n证据：' + evidence.slice(0, 400);
      let row;
      try {
        const v = parseVerdict(await completeFn(prompt));
        if (!v) throw new Error('parse failed');
        row = { claimId: c.id, scope: c.originScope, modality: v.modality, conditions: v.conditions, status: 'shadow', at: Date.now(), extractorVersion: 'modal-shadow-fallback-v1' };
      } catch (e) {
        row = { claimId: c.id, ok: false, error: String(e && e.message || e).slice(0, 100) };
      }
      fs.appendFileSync(of, JSON.stringify(row) + '\n', 'utf8');
      if (row.error) result.errors += 1;
      else {
        result.ok += 1;
        result.byModality[row.modality] = (result.byModality[row.modality] || 0) + 1;
        if ((row.conditions || []).length) result.withConditions += 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  return result;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
  run({ claimsFile: arg('claims'), successFile: arg('success'), outFile: arg('out'), limit: Number(arg('limit', '401')), concurrency: Number(arg('concurrency', '4')) })
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error('modal fallback failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { run };
