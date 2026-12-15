'use strict';

/** M08 shadow-only modal extraction. Never mutates active Claims. */

const fs = require('node:fs');
const path = require('node:path');
const { apiKey } = require('./memory-model-ab');

const MODALITIES = new Set(['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain']);

function parseVerdict(text) {
  const raw = String(text || '');
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj;
  try { obj = JSON.parse(m[0]); } catch (e) { return null; }
  const modality = String(obj.modality || '');
  if (!MODALITIES.has(modality)) return null;
  const conditions = Array.isArray(obj.conditions) ? obj.conditions.map((x) => String(x).slice(0, 120)).slice(0, 5) : [];
  return { modality, conditions };
}

async function modelComplete(prompt) {
  const key = apiKey();
  if (!key) throw new Error('no model key');
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'deepseek-flash', temperature: 0, max_tokens: 1200,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('model HTTP ' + r.status);
  return String(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').trim();
}

async function run({ claimsFile, outFile, limit = 20, complete = modelComplete } = {}) {
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const of = outFile || path.join(__dirname, '..', 'data', 'modal-shadow.jsonl');
  const claims = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  const seen = new Set();
  try {
    for (const line of fs.readFileSync(of, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try { seen.add(String(JSON.parse(line).claimId || '')); } catch (e) { console.error('[modal-shadow] skip malformed shadow line:', e && e.message); }
    }
  } catch (e) { if (e && e.code !== 'ENOENT') console.error('[modal-shadow] shadow read failed:', e.message); }
  const todo = claims.filter((c) => !seen.has(String(c.id))).slice(-Math.max(1, Number(limit) || 20));
  const rows = [];
  for (const c of todo) {
    const evidence = (c.evidence || []).map((e) => String(e.quote || '')).filter(Boolean).slice(0, 3).join('\n');
    const prompt = '判断下面这条主张的语气。只输出 JSON：{"modality":"asserted|quoted|hypothetical|joking|uncertain","conditions":["..."]}。'
      + 'quoted=转述别人的话；hypothetical=如果/假设；joking=玩笑；uncertain=可能/也许；没有条件就空数组。\n\n'
      + '主张：' + String(c.value || '').slice(0, 300) + '\n证据：' + evidence.slice(0, 400);
    try {
      const verdict = parseVerdict(await complete(prompt));
      if (!verdict) { rows.push({ claimId: c.id, ok: false, error: 'invalid_verdict' }); continue; }
      rows.push({ claimId: c.id, scope: c.originScope, modality: verdict.modality, conditions: verdict.conditions, status: 'shadow', at: Date.now(), extractorVersion: 'modal-shadow-v1' });
    } catch (e) {
      rows.push({ claimId: c.id, ok: false, error: String(e && e.message || e).slice(0, 100) });
    }
  }
  if (rows.length) {
    fs.mkdirSync(path.dirname(of), { recursive: true });
    fs.appendFileSync(of, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  }
  const ok = rows.filter((x) => !x.error);
  const byModality = ok.reduce((acc, x) => { acc[x.modality] = (acc[x.modality] || 0) + 1; return acc; }, {});
  const withConditions = ok.filter((x) => (x.conditions || []).length).length;
  return { processed: rows.length, ok: ok.length, errors: rows.length - ok.length, byModality, withConditions, outFile: of };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
  run({ claimsFile: arg('claims'), outFile: arg('out'), limit: Number(arg('limit', '20')) })
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error('modal shadow failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { parseVerdict, run };
