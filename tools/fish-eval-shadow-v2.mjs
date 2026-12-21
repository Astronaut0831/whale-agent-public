/**
 * 群聊影子候选 v2：排除已用于第一轮 A/B 的 case，避免过拟合。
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
const round1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fish-eval', 'shadow-choices.json'), 'utf8'));
const used = new Set((round1.rounds || []).map((r) => r.caseId));

const GROUP_RULES_V2 = `
【群聊模式 v2 · 硬约束】
- 群聊不是客服：默认 1 泡，最多 2 泡，总字数尽量 <= 60。
- 先接住对方具体的点；可以短接、自嘲、随口打趣。
- 但不要为了俏皮硬加转折、编具体数字、夸张比喻；不确定就不抖机灵。
- 不知道/没算/不想说，就直接短说；不要绕圈子、不要打太极。
- 不总结、不升华、不列 1234、不写小标题、不写“总之/综上/首先/其次/总的来说”。
- 不主动追问；不确认就没法接时最多问一句。
- 不给建议、不一条条分析、不解释自己为什么这么回，除非用户明确问。
- 不给自己下概括性结论（例如“我这个人就是……”）。
- 不写“作为鲸鲸/我会/让我来”这类助手框架。
- 句子不要每句都完整、工整、对称；像随手回。

用户喜欢：有幽默感会逗人、像普通人随口说的、分寸自然、没有模板感。
用户不喜欢：平平像 AI、太规整、缺少松弛感、总结说教、条理太清楚、真人不会这么概括自己、太简洁利落。
上一轮正例（保留这种感觉）：
- “20什么呀 / 20斤鱼吗 / 我怕我吃不完”
- “不熟的我也不知道聊什么呀 / 熟了就话多”
上一轮反例（不要这样）：
- “不过别真把我当鱼缸里那种”（硬转折）
- “具体数就不说了 / 反正够吃够喝，想买别的就得算着来”（绕问题）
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
        { role: 'system', content: persona + '\n\n' + GROUP_RULES_V2 },
        { role: 'user', content: cleanInput(input) },
      ],
    }),
  });
  if (!res.ok) throw new Error('model ' + res.status + ': ' + (await res.text()).slice(0, 200));
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('empty model response');
  return String(text).trim();
}

const selected = cases
  .filter(groupLike)
  .filter((c) => ratings.has(c.id) && !used.has(c.id))
  .slice(0, 6);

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

const outFile = path.join(ROOT, 'data', 'fish-eval', 'shadow-candidates-v2.json');
fs.writeFileSync(outFile, JSON.stringify(out, null, 1), 'utf8');
console.log(JSON.stringify({ ok: true, count: out.length, file: outFile }));
