'use strict';

/**
 * Model-level memory A/B: same question with vs without recalled memory.
 * Uses DeepSeek API. Never prints the API key.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function apiKey() {
  if (process.env.WHALE_DEEPSEEK_API_KEY) return process.env.WHALE_DEEPSEEK_API_KEY;
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  try {
    const p = path.join(os.homedir(), '.dsh', '.credentials.yaml');
    const m = fs.readFileSync(p, 'utf8').match(/DEEPSEEK_API_KEY:\s*(sk-[A-Za-z0-9]+)/);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

async function recall(base, token, c) {
  const r = await fetch(base.replace(/\/$/, '') + '/recall', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': token },
    body: JSON.stringify({ scope: c.scope, query: c.query, limit: 3, isMaster: true, source: 'claim' }),
  });
  const d = await r.json();
  return (d.items || []).map((x) => String(x.text || '')).filter(Boolean);
}

async function answer(key, question, memoryTexts) {
  const sys = '你叫鲸鲸。只根据提供的记忆回答；没有依据就说不知道。回答不超过 40 字，不要解释。';
  const user = (memoryTexts && memoryTexts.length
    ? '记忆：\n' + memoryTexts.map((x) => '- ' + x).join('\n') + '\n\n'
    : '记忆：无\n\n') + '问题：' + question;
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'deepseek-flash',
      temperature: 0,
      max_tokens: 80,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('model HTTP ' + r.status + ' ' + String(d.error && d.error.message || '').slice(0, 80));
  return String(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').trim();
}

function hit(text, needles) {
  return (needles || []).some((n) => String(text).includes(String(n)));
}

async function run({ base = 'http://127.0.0.1:8791', limit = 10, outFile } = {}) {
  const key = apiKey();
  if (!key) throw new Error('no model key');
  const token = process.env.WHALE_WECHAT_INBOUND_TOKEN || '';
  const casesFile = path.join(__dirname, '..', 'evals', 'memory', 'cases.local.jsonl');
  const cases = fs.readFileSync(casesFile, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => JSON.parse(l)).filter((c) => !c.expectNone).slice(0, Math.max(1, Number(limit) || 10));
  const result = { cases: cases.length, withMemory: 0, withoutMemory: 0, both: 0, memoryOnly: 0, noMemoryOnly: 0, neither: 0, errors: [] };
  for (const c of cases) {
    try {
      const mem = await recall(base, token, c);
      const withM = await answer(key, c.query, mem);
      const withoutM = await answer(key, c.query, []);
      const wh = hit(withM, c.expectAny);
      const woh = hit(withoutM, c.expectAny);
      if (wh) result.withMemory += 1;
      if (woh) result.withoutMemory += 1;
      if (wh && woh) result.both += 1;
      else if (wh) result.memoryOnly += 1;
      else if (woh) result.noMemoryOnly += 1;
      else result.neither += 1;
      result[c.id || c.query] = { withMemory: wh, withoutMemory: woh };
    } catch (e) {
      result.errors.push(String(e && e.message || e).slice(0, 120));
    }
  }
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
  return result;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const eq = args.find((a) => a.startsWith('--' + name + '='));
    if (eq) return eq.slice(name.length + 3);
    const i = args.indexOf('--' + name);
    return i >= 0 ? args[i + 1] : fallback;
  };
  run({ base: arg('base', 'http://127.0.0.1:8791'), limit: Number(arg('limit', '10')), outFile: arg('out', undefined) })
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error('model A/B failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { hit, apiKey };
