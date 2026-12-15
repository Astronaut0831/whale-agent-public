'use strict';

/** Draft storyline blocks. Model-generated, citation-validated; never injected into prompt. */

const fs = require('node:fs');
const path = require('node:path');
const { build } = require('./storyline');
const { apiKey } = require('./memory-model-ab');

function monthOf(ts) {
  const d = new Date(Number(ts) || 0);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}

function groupByMonth(entries) {
  const groups = new Map();
  for (const e of (entries || [])) {
    if (!e.at || !e.ref) continue;
    const key = monthOf(e.at);
    const arr = groups.get(key) || [];
    arr.push(e);
    groups.set(key, arr);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function refsOf(text) {
  return [...String(text || '').matchAll(/\[([a-z]+:[^\]\s]+)\]/g)].map((m) => m[1]);
}

function validateBlock(text, allowed) {
  if (allowed instanceof Map) {
    const aliases = [...String(text || '').matchAll(/\[(E\d+)\]/g)].map((m) => m[1]);
    const invalid = aliases.filter((a) => !allowed.has(a));
    const citations = [...new Set(aliases.filter((a) => allowed.has(a)).map((a) => allowed.get(a)))];
    return { citations, invalidCitations: [...new Set(invalid)], valid: aliases.length > 0 && invalid.length === 0 };
  }
  const refs = refsOf(text);
  const invalid = refs.filter((r) => !allowed.has(r));
  return { citations: [...new Set(refs)], invalidCitations: [...new Set(invalid)], valid: refs.length > 0 && invalid.length === 0 };
}

async function generate({ dataDir, complete, outFile, maxMonths = 24 } = {}) {
  const timeline = build({ dataDir });
  const groups = groupByMonth(timeline.entries).slice(-Math.max(1, Number(maxMonths) || 24));
  const blocks = [];
  for (const [month, entries] of groups) {
    const aliasMap = new Map(entries.slice(0, 80).map((e, i) => ['E' + (i + 1), e.ref]));
    const evidence = entries.slice(0, 80).map((e, i) => '[E' + (i + 1) + '] ' + String(e.text || e.title || '').slice(0, 120)).join('\n');
    const prompt = '你是鲸鲸记忆的成长块编辑。只根据给定证据写 3-6 句中文，描述这一段她的状态/关系/习惯变化。'
      + '每条结论末尾必须标一个证据 [E数字]，只能使用给出的 E 编号；没有证据就不写；禁止编造。只输出正文。\n\n'
      + '时间块：' + month + '\n证据：\n' + evidence;
    const text = String(await complete(prompt) || '').trim();
    const checked = validateBlock(text, aliasMap);
    blocks.push({ month, from: entries[entries.length - 1].at, to: entries[0].at, sourceCount: entries.length, text, ...checked });
  }
  const result = { generatedAt: new Date().toISOString(), draftOnly: true, months: blocks.length, valid: blocks.filter((b) => b.valid).length, blocks };
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
  return result;
}

async function modelComplete(prompt) {
  const key = apiKey();
  if (!key) throw new Error('no model key');
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'deepseek-flash', temperature: 0.2, max_tokens: 1500,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('model HTTP ' + r.status);
  return String(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').trim();
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  generate({ dataDir: arg('data-dir'), complete: modelComplete, outFile: arg('out') })
    .then((r) => console.log(JSON.stringify({ months: r.months, valid: r.valid, out: arg('out') }, null, 2)))
    .catch((e) => { console.error('storyline blocks failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { monthOf, groupByMonth, refsOf, validateBlock, generate };
