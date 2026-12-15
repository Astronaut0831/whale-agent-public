'use strict';

/** Batched M08 shadow extraction. Writes only data/modal-shadow-batch.jsonl; no active Claim writes. */

const fs = require('node:fs');
const path = require('node:path');
const { apiKey } = require('./memory-model-ab');

const MODALITIES = new Set(['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain']);

function parseBatch(text) {
  const raw = String(text || '');
  const m = raw.match(/\[[\s\S]*\]/);
  if (!m) return null;
  let arr;
  try { arr = JSON.parse(m[0]); } catch (e) { return null; }
  if (!Array.isArray(arr)) return null;
  const out = [];
  for (const x of arr) {
    const id = String(x && x.id || '');
    const modality = String(x && x.modality || '');
    if (!id || !MODALITIES.has(modality)) continue;
    const conditions = Array.isArray(x.conditions) ? x.conditions.map((c) => String(c).slice(0, 120)).slice(0, 5) : [];
    out.push({ claimId: id, modality, conditions });
  }
  return out.length ? out : null;
}

async function modelComplete(prompt) {
  const key = apiKey();
  if (!key) throw new Error('no model key');
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'deepseek-flash', temperature: 0, max_tokens: 8000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('model HTTP ' + r.status);
  return String(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').trim();
}

async function run({ claimsFile, outFile, limit = 1469, batchSize = 5, concurrency = 4, complete = modelComplete } = {}) {
  const cf = claimsFile || path.join(__dirname, '..', 'data', 'memory-claims.jsonl');
  const of = outFile || path.join(__dirname, '..', 'data', 'modal-shadow-batch.jsonl');
  const claims = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  const seen = new Set();
  try {
    for (const line of fs.readFileSync(of, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        const row = JSON.parse(line);
        if (!row.error) seen.add(String(row.claimId || ''));
      } catch (e) { console.error('[modal-batch] malformed shadow line:', e && e.message); }
    }
  } catch (e) { if (e && e.code !== 'ENOENT') console.error('[modal-batch] read failed:', e.message); }
  const todo = claims.filter((c) => !seen.has(String(c.id))).slice(0, Math.max(1, Number(limit) || 1469));
  fs.mkdirSync(path.dirname(of), { recursive: true });
  const result = { todo: todo.length, batches: 0, ok: 0, errors: 0, byModality: {}, withConditions: 0, outFile: of };
  const chunks = [];
  for (let i = 0; i < todo.length; i += batchSize) chunks.push(todo.slice(i, i + batchSize));
  let cursor = 0;
  async function worker() {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      const lines = chunk.map((c) => JSON.stringify({
        id: c.id,
        claim: String(c.value || '').slice(0, 180),
        evidence: (c.evidence || []).map((e) => String(e.quote || '')).filter(Boolean).slice(0, 2).join(' / ').slice(0, 240),
      }));
      const prompt = '判断每条主张的语气。只输出 JSON 数组，元素：{"id":"原 id","modality":"asserted|quoted|hypothetical|joking|uncertain","conditions":["..."]}。'
        + 'quoted=转述；hypothetical=如果/假设；joking=玩笑；uncertain=可能；无条件空数组。逐条判断：\n' + lines.join('\n');
      let rows = [];
      try {
        const parsed = parseBatch(await complete(prompt));
        if (!parsed) throw new Error('parse failed');
        const byId = new Map(parsed.map((x) => [x.claimId, x]));
        for (const c of chunk) {
          const v = byId.get(String(c.id));
          if (!v) { rows.push({ claimId: c.id, ok: false, error: 'missing_verdict' }); continue; }
          rows.push({ claimId: c.id, scope: c.originScope, modality: v.modality, conditions: v.conditions, status: 'shadow', at: Date.now(), extractorVersion: 'modal-shadow-batch-v1' });
        }
      } catch (e) {
        rows = chunk.map((c) => ({ claimId: c.id, ok: false, error: String(e && e.message || e).slice(0, 100) }));
      }
      fs.appendFileSync(of, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
      for (const x of rows) {
        if (x.error) result.errors += 1;
        else {
          result.ok += 1;
          result.byModality[x.modality] = (result.byModality[x.modality] || 0) + 1;
          if ((x.conditions || []).length) result.withConditions += 1;
        }
      }
      result.batches += 1;
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Number(concurrency) || 1) }, () => worker()));
  return result;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
  run({ claimsFile: arg('claims'), outFile: arg('out'), limit: Number(arg('limit', '1469')), batchSize: Number(arg('batch', '10')), concurrency: Number(arg('concurrency', '4')) })
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error('modal batch failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { parseBatch, run };
