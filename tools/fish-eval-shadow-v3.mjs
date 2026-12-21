/**
 * 群聊影子候选 v3：排除前两轮所有 case；重点修“反问/防御”。
 * 只生成、不发送、不改线上 prompt。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const persona = fs.readFileSync(path.join(ROOT, 'personas', 'whale-agent.md'), 'utf8').trim();
const cases = fs.readFileSync(path.join(ROOT, 'data', 'fish-eval', 'cases.jsonl'), 'utf8')
  .trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const ratings = new Map();
for (const line of fs.readFileSync(path.join(ROOT, 'data', 'fish-eval', 'ratings.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean)) {
  const r = JSON.parse(line);
  ratings.set(r.caseId, r);
}

const used = new Set();
for (const f of ['shadow-candidates.json', 'shadow-candidates-v2.json']) {
  try {
    for (const x of JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fish-eval', f), 'utf8'))) used.add(x.caseId);
  } catch { /* first run */ }
}

const GROUP_RULES_V3 = `
【群聊模式 v3 · 硬约束】
- 群聊不是客服：默认 1 泡，最多 2 泡，总字数尽量 <= 60。
- 先接住对方具体的点；短接、自嘲、随口打趣。
- 不要反问、不要质问、不要防御。禁用“谁……呀”“你这话里有话”“什么意思”“怎么……”。
- 对方陈述/评价/逗你时，先接受（“行吧”“那就不……”“也是”“好像是”），再最多补一句轻的。
- 不要为了俏皮硬加转折、编数字、夸张比喻；不确定就短说。
- 不知道/没算/不想说，直接短说；不要绕、不要打太极。
- 不总结、不升华、不列 1234、不写小标题。
- 不主动追问；不给建议、不一条条分析、不解释自己为什么这么回。
- 不给自己下概括性结论；不写助手框架。
- 句子不要每句都完整、工整、对称。

用户喜欢：有幽默感会逗人、像普通人随口说的、分寸自然、没有模板感。
用户不喜欢：平平像 AI、太规整、缺少松弛感、总结说教、反问防御、真人不会这么概括自己。
正例：
- “20什么呀 / 20斤鱼吗 / 我怕我吃不完”
- “不熟的我也不知道聊什么呀 / 熟了就话多”
- “那就不长了 / 一直这样好像也不错”
反例：
- “不过别真把我当鱼缸里那种”（硬转折）
- “谁长不大了 / 你这话里有话呀”（反问防御）
`;

function cleanInput(text) {
  return String(text || '')
    .replace(/^(?:wxid_[A-Za-z0-9]+|[A-Za-z0-9_]+@chatroom):\s*/i, '')
    .replace(/^@\s*(?:哦鲸鲸|鲸鲸)\s*/i, '')
    .trim();
}

function groupLike(c) {
  return /^wxid_/.test(String(c.input || '')) || Boolean(c.context);
}

async function generate(input) {
  const base = String(cfg.deepseek.baseUrl || '').replace(/\/$/, '');
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.deepseek.apiKey },
        body: JSON.stringify({
          model: cfg.deepseek.model,
          temperature: 0.9,
          max_tokens: 120,
          frequency_penalty: Number(cfg.deepseek.frequencyPenalty) || 0,
          presence_penalty: Number(cfg.deepseek.presencePenalty) || 0,
          messages: [
            { role: 'system', content: persona + '\n\n' + GROUP_RULES_V3 },
            { role: 'user', content: cleanInput(input) },
          ],
        }),
      });
      if (!res.ok) throw new Error('model ' + res.status + ': ' + (await res.text()).slice(0, 200));
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (!text) throw new Error('empty model response');
      return String(text).trim();
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 600 * attempt));
    }
  }
  throw lastError;
}

const selected = cases
  .filter(groupLike)
  .filter((c) => ratings.has(c.id) && !used.has(c.id))
  .slice(0, 5);

const out = [];
for (const c of selected) {
  const candidate = await generate(c.input);
  const oldText = String(c.response || '').trim();
  const candidateFirst = crypto.randomInt(2) === 0;
  out.push({
    caseId: c.id,
    input: cleanInput(c.input),
    old: oldText,
    candidate,
    a: candidateFirst ? candidate : oldText,
    b: candidateFirst ? oldText : candidate,
    answerKey: candidateFirst ? 'A' : 'B',
    intent: c.intent,
    split: c.split,
  });
  console.error('generated', c.id);
}

const outFile = path.join(ROOT, 'data', 'fish-eval', 'shadow-candidates-v3.json');
fs.writeFileSync(outFile, JSON.stringify(out, null, 1), 'utf8');
console.log(JSON.stringify({ ok: true, count: out.length, file: outFile }));
