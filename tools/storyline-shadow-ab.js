'use strict';

/** 不默认启用的 M07 shadow prompt A/B：只记录 with/without 答案，供人工判断。 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildContext } = require('./storyline-shadow');

const PROMPTS = [
  '你还记得我们十一月平时怎么聊天吗？',
  '你觉得我十二月和十一月有什么变化？',
  '如果我今天很累，你会怎么陪我？',
  '你记得我反复说过要早点睡吗？',
  '你还记得我们之间最固定的相处方式吗？',
  '你觉得自己最近说话有什么变化？',
];

function apiKey() {
  if (process.env.WHALE_DEEPSEEK_API_KEY) return process.env.WHALE_DEEPSEEK_API_KEY;
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  try {
    const m = fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8').match(/DEEPSEEK_API_KEY:\s*(sk-[A-Za-z0-9]+)/);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

async function answer(key, question, shadow) {
  const sys = '你叫鲸鲸。只根据提供的背景回答；没有依据就说不知道。回答不超过 60 字，不要解释。';
  const user = (shadow ? '成长背景：\n' + shadow + '\n\n' : '') + '问题：' + question;
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'deepseek-chat',
      temperature: 0,
      max_tokens: 300,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    }),
    signal: AbortSignal.timeout(60000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('model HTTP ' + r.status);
  return String(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').trim();
}

async function run({ outFile } = {}) {
  const key = apiKey();
  if (!key) throw new Error('no model key');
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'storyline-blocks.json'), 'utf8'));
  const shadow = buildContext(d.blocks);
  const rows = [];
  for (const q of PROMPTS) {
    const withShadow = await answer(key, q, shadow);
    const without = await answer(key, q, '');
    rows.push({ question: q, withShadow, without });
  }
  const result = { generatedAt: new Date().toISOString(), prompts: rows.length, shadowChars: shadow.length, injected: false, rows };
  const file = outFile || path.join(__dirname, '..', 'data', 'storyline-shadow-ab.json');
  fs.writeFileSync(file, JSON.stringify(result, null, 2), 'utf8');
  return result;
}

if (require.main === module) {
  run().then((r) => console.log(JSON.stringify({ prompts: r.prompts, shadowChars: r.shadowChars, sample: r.rows.slice(0, 2) }, null, 2)))
    .catch((e) => { console.error('storyline A/B failed:', e.message); process.exitCode = 1; });
}

module.exports = { run, PROMPTS };
