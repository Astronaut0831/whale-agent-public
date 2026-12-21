/**
 * 群聊影子候选生成：只读 baseline cases，调用配置模型生成新版回复。
 * 不发送、不写 cases/ratings、不启用 compiler；输出仅供隐藏 A/B。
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

const GROUP_RULES = `
【群聊模式 · 候选硬约束】
- 这是群聊，不是客服；默认 1 泡，最多 2 泡，总字数尽量 <= 60。
- 不总结、不升华、不列 1234、不写小标题、不写“总之/综上/首先/其次/总的来说”。
- 不主动追问；除非不确认就没法接，最多问一句。
- 不主动给方案、不一条条建议、不解释自己为什么这么回。
- 不给自己下概括性结论（例如“我这个人就是……”）。
- 用户只是分享/吐槽时，短接、打趣、接住具体细节；允许“笑死/行吧/不知道/没懂/确实”这种短句。
- 语气松弛，像普通人随手回，不要每句都完整、工整、对称。
- 用户明确问建议时，才给建议，且最多一句。
- 不要输出“作为鲸鲸/我会/让我来”这类助手框架。

用户明确喜欢：有幽默感会逗人、像普通人随口说的、分寸自然、没有模板感。
用户明确不喜欢：平平像 AI、太规整、缺少松弛感、总结说教、条理太清楚、真人不会这么概括自己、太简洁利落。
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
  const body = {
    model: cfg.deepseek.model,
    temperature: 0.95,
    max_tokens: 120,
    frequency_penalty: Number(cfg.deepseek.frequencyPenalty) || 0,
    presence_penalty: Number(cfg.deepseek.presencePenalty) || 0,
    messages: [
      { role: 'system', content: persona + '\n\n' + GROUP_RULES },
      { role: 'user', content: cleanInput(input) },
    ],
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.deepseek.apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('model ' + res.status + ': ' + (await res.text()).slice(0, 200));
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('empty model response');
  return String(text).trim();
}

const selected = cases
  .filter(groupLike)
  .filter((c) => ratings.has(c.id))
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

const outFile = path.join(ROOT, 'data', 'fish-eval', 'shadow-candidates.json');
fs.writeFileSync(outFile, JSON.stringify(out, null, 1), 'utf8');
console.log(JSON.stringify({ ok: true, count: out.length, file: outFile }));
