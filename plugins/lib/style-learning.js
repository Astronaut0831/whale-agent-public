/** 说话风格学习：反馈、语料、候选规则、显式 apply/undo。 */

import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../lib/runtime.js';

let DATA_DIR = path.join(repoRoot, 'data');
const FEEDBACK_MAX = 300;
const CORPUS_MAX = 300;
const RULES_MAX = 8;
const NOTES_MAX = 600;

export function setStyleDataDir(dir) {
  if (dir) DATA_DIR = String(dir);
}

const file = (name) => path.join(DATA_DIR, name);
function load(name, fallback) {
  try {
    const x = JSON.parse(fs.readFileSync(file(name), 'utf8'));
    return x && typeof x === 'object' ? x : fallback;
  } catch {
    return fallback;
  }
}
function save(name, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file(name) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { encoding: 'utf8', flush: true });
  fs.renameSync(tmp, file(name));
}
function clip(text, n) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, n);
}

/** 从本地 episode 反查回复前的用户消息；找不到不阻塞记录。 */
export function findContext(reply, { ts = Date.now(), limit = 3000 } = {}) {
  const target = String(reply || '').replace(/\s+/g, ' ').trim();
  const injected = (text) => /^(?:【身份绑定】|Current runtime context\.|<system-reminder>|The following workspace instructions|Instructions from:)/i.test(String(text || '').trim())
    || /【身份绑定】|Current runtime context\./i.test(String(text || ''));
  if (!target) return { context: '', contextRef: '', pairing: 'missing' };
  try {
    const p = file('memory-episodes.jsonl');
    if (!fs.existsSync(p)) return { context: '', contextRef: '', pairing: 'missing' };
    const lines = fs.readFileSync(p, 'utf8').trim().split(/\n/).slice(-limit).reverse();
    const now = Number(ts) || Date.now();
    let best = null;
    for (const line of lines) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const assistant = String((e && e.assistant) || '').replace(/\s+/g, ' ').trim();
      if (!assistant || !assistant.includes(target)) continue;
      const et = Number(e.ts) || 0;
      const age = Math.abs(now - et);
      if (!best || age < best.age) best = { e, age };
      if (age < 60 * 1000) break;
    }
    if (!best || best.age > 24 * 3600 * 1000) return { context: '', contextRef: '', pairing: 'missing' };
    if (injected(best.e.user)) return { context: '', contextRef: '', pairing: 'missing' };
    return {
      context: clip(best.e.user, 600),
      contextRef: String(best.e.rawRef || best.e.id || ''),
      pairing: 'matched',
    };
  } catch {
    return { context: '', contextRef: '', pairing: 'missing' };
  }
}

export function recordFeedback({ score, reason = '', text = '', chatId = '', chatType = '', msgId = '', context, contextRef, pairing, replyKey, replaceId } = {}) {
  if (!clip(text, 500)) throw Error('请填写回复内容');
  const n = Number(score);
  if (!Number.isFinite(n) || n < 1 || n > 5) throw new Error('score must be 1-5');
  const d = fs.existsSync(file('style-feedback.json')) ? JSON.parse(fs.readFileSync(file('style-feedback.json'), 'utf8')) : { items: [] };
  if (!Array.isArray(d?.items)) throw Error('反馈文件格式错误，已停止写入');
  const prior = replaceId && d.items.find(x => x.id === replaceId);
  if (replaceId && !prior) throw Error('原评分已失效');
  const auto = context === undefined ? findContext(text) : { context: String(context || ''), contextRef: String(contextRef || ''), pairing: String(pairing || (context ? 'matched' : 'missing')) };
  const item = {
    ...(replyKey ? { replyKey } : {}),
    id: replaceId || 'f_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
    score: Math.round(n), reason: clip(reason, 300), text: clip(text, 500),
    context: clip(auto.context, 600), contextRef: String(auto.contextRef || ''), pairing: auto.pairing,
    chatId: String(chatId || ''), chatType: String(chatType || ''), msgId: String(msgId || ''),
    ts: Math.max(Date.now(), (prior?.ts || 0) + 1),
  };
  if (prior) d.items.splice(d.items.indexOf(prior), 1);
  d.items.push(item);
  if (d.items.length > FEEDBACK_MAX) d.items = d.items.slice(-FEEDBACK_MAX);
  save('style-feedback.json', d);
  return item;
}

export function addCorpus({ text = '', kind = 'human-positive', source = 'manual' } = {}) {
  const t = clip(text, 1000);
  if (!t) throw new Error('empty corpus text');
  const d = load('style-corpus.json', { items: [] });
  const auto = findContext(t);
  const item = {
    id: 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
    text: t, kind: kind === 'bad' ? 'bad' : 'positive', source: String(source || 'manual'),
    context: auto.context, contextRef: auto.contextRef, pairing: auto.pairing,
    ts: Date.now(),
  };
  d.items.push(item);
  if (d.items.length > CORPUS_MAX) d.items = d.items.slice(-CORPUS_MAX);
  save('style-corpus.json', d);
  return item;
}

export function getFeedback() {
  return load('style-feedback.json', { items: [] }).items || [];
}
export function getCorpus() {
  return load('style-corpus.json', { items: [] }).items || [];
}
export function getLearnt() {
  return load('style-learnt.json', { version: 0, styleCard: [], exemplars: [], rules: [], negativeRules: [], updatedAt: 0 });
}
export function getCandidate() {
  const cand = load('style-candidate.json', null);
  return cand && cand.version === Number(getLearnt().version || 0) + 1 ? cand : null;
}

export function stats() {
  const fb = getFeedback().filter(x => clip(x.text, 500));
  return {
    feedback: fb.length,
    high: fb.filter((x) => x.score >= 4).length,
    low: fb.filter((x) => x.score <= 2).length,
    corpus: getCorpus().length,
    version: Number(getLearnt().version || 0),
    candidate: Boolean(getCandidate()),
    canUndo: Boolean(previousVersion()),
  };
}

function parseJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j < i) return null;
  try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
}

export async function learn(complete, { minFeedback = 10, minHigh = 3, minLow = 3 } = {}) {
  const base = getLearnt();
  const pending = getCandidate()?.createdAt;
  const fb = getFeedback().filter(x => clip(x.text, 500));
  const high = fb.filter((x) => x.score >= 4);
  const low = fb.filter((x) => x.score <= 2);
  if (fb.length < minFeedback || high.length < minHigh || low.length < minLow) {
    throw new Error('样本不足：至少 ' + minFeedback + ' 条反馈，其中高分 ' + minHigh + '、低分 ' + minLow);
  }
  const corpus = getCorpus().slice(-40);
  const lines = [];
  lines.push('【高分反馈】');
  for (const x of high.slice(-20)) lines.push(JSON.stringify({ text: x.text, score: x.score, reason: x.reason, context: x.context || '' }));
  lines.push('【低分反馈】');
  for (const x of low.slice(-20)) lines.push(JSON.stringify({ text: x.text, score: x.score, reason: x.reason, context: x.context || '' }));
  lines.push('【语料】');
  for (const x of corpus) lines.push(JSON.stringify({ text: x.text, kind: x.kind, context: x.context || '' }));
  const system = [
    '你是鲸鲸的说话风格分析器。根据主人选出的高分/低分回复和语料，总结她该怎么说话、怎么接话。',
    '只输出 JSON：{"styleCard":["..."],"negativeRules":["..."],"evidence":["..."]}。',
    'styleCard 必须是可观察的具体行为，如“先回嘴再解释”“一句话能说完就不补总结”“用分行而不是列表”；不要写“要自然”“要像人”“有温度”这种空话。',
    '不要复制整句原文，不要把偶然一条当规律；styleCard 最多 8 条，negativeRules 最多 5 条。',
    '有 context 的例子优先；没有 context 的只能当语气证据，不能当接话证据。',
    '没有证据的规则不要写。',
  ].join('\n');
  const out = await complete({ system, turns: [{ role: 'user', content: lines.join('\n').slice(0, 12000) }], maxTokens: 900 });
  const parsed = parseJson(out);
  if (!parsed) throw new Error('归纳结果不是有效 JSON');
  const styleCard = (Array.isArray(parsed.styleCard) ? parsed.styleCard : (Array.isArray(parsed.rules) ? parsed.rules : []))
    .map((x) => clip(x, 120)).filter(Boolean).slice(0, RULES_MAX);
  const negativeRules = (Array.isArray(parsed.negativeRules) ? parsed.negativeRules : []).map((x) => clip(x, 120)).filter(Boolean).slice(0, 5);
  if (!styleCard.length && !negativeRules.length) throw new Error('归纳结果为空');
  const exemplarSource = [
    ...high.filter((x) => x.context).slice(-5).map((x) => ({ context: clip(x.context, 300), reply: clip(x.text, 300), why: clip(x.reason, 100) })),
    ...corpus.filter((x) => x.kind === 'positive' && x.context).slice(-3).map((x) => ({ context: clip(x.context, 300), reply: clip(x.text, 300), why: '' })),
  ];
  const seen = new Set();
  const exemplars = exemplarSource.filter((x) => {
    const k = x.context + '\n' + x.reply;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(-5);
  if (getLearnt().updatedAt !== base.updatedAt || pending !== getCandidate()?.createdAt)
    throw Error('归纳期间风格版本已变化，请刷新后重试');
  const candidate = {
    version: Number(base.version || 0) + 1,
    styleCard, negativeRules, exemplars,
    evidence: (Array.isArray(parsed.evidence) ? parsed.evidence : []).map(String).slice(0, 20),
    createdAt: Date.now(),
  };
  save('style-candidate.json', candidate);
  return candidate;
}

export function diff() {
  const cur = getLearnt();
  const cand = getCandidate();
  if (!cand) return '还没有候选；先 /style learn。';
  const oldCard = new Set(cur.styleCard || cur.rules || []);
  const lines = ['候选 v' + cand.version + '：'];
  for (const r of cand.styleCard || []) lines.push((oldCard.has(r) ? '  = ' : '  + ') + r);
  for (const r of cand.negativeRules || []) lines.push('  - ' + r);
  if (cand.exemplars?.length) lines.push('  例子 ' + cand.exemplars.length + ' 组');
  if (!cand.styleCard?.length && !cand.negativeRules?.length) lines.push('（空）');
  return lines.join('\n').slice(0, 1200);
}

export function apply({ createdAt, includeExamples = false } = {}) {
  const cand = getCandidate();
  if (!cand) throw new Error('没有候选；先 /style learn');
  if (createdAt !== undefined && createdAt !== cand.createdAt) throw Error('候选已更新，请重新预览');
  const cur = getLearnt();
  save('style-learnt.prev.json', cur);
  save('style-learnt.json', {
    version: Number(cand.version) || Number(cur.version || 0) + 1,
    styleCard: cand.styleCard || [],
    exemplars: includeExamples === true ? cand.exemplars || [] : [],
    negativeRules: cand.negativeRules || [],
    rules: [],
    evidence: cand.evidence || [], updatedAt: Date.now(),
  });
  return getLearnt();
}

function previousVersion() {
  const prev = load('style-learnt.prev.json', null);
  return prev && Number(prev.version) + 1 === Number(getLearnt().version) ? prev : null;
}

export function undo({ updatedAt } = {}) {
  if (updatedAt !== undefined && updatedAt !== getLearnt().updatedAt) throw Error('当前版本已变化，请先刷新');
  const prev = previousVersion();
  if (!prev) throw new Error('没有可回滚的版本');
  save('style-candidate.json', null);
  save('style-learnt.json', prev);
  return prev;
}

function overlapScore(query, text) {
  const q = String(query || '').replace(/\s+/g, '');
  const t = String(text || '').replace(/\s+/g, '');
  if (!q || !t) return 0;
  let n = 0;
  const seen = new Set();
  for (let i = 0; i < q.length - 1; i += 1) {
    const g = q.slice(i, i + 2);
    if (seen.has(g) || !t.includes(g)) continue;
    seen.add(g);
    n += 1;
  }
  return n;
}

export function pickExemplars(exemplars, query = '', n = 3) {
  const list = (Array.isArray(exemplars) ? exemplars : []).filter((x) => x && x.context && x.reply);
  const want = Math.max(0, Number(n) || 3);
  if (!list.length || !want) return [];
  if (!query || list.length <= want) return list.slice(0, want);
  const fixed = list.slice(0, Math.min(2, want));
  const rest = list.filter((x) => !fixed.includes(x));
  rest.sort((a, b) => overlapScore(query, b.context + b.reply) - overlapScore(query, a.context + a.reply));
  return fixed.concat(rest.slice(0, want - fixed.length));
}

export function notes(query = '') {
  const cur = getLearnt();
  const card = (cur.styleCard || cur.rules || []).slice(0, RULES_MAX);
  const neg = (cur.negativeRules || []).slice(0, 5);
  const examples = pickExemplars(cur.exemplars, query, 3);
  if (!card.length && !neg.length && !examples.length) return '';
  const out = [];
  if (card.length || neg.length) {
    out.push('【学到的说话方式】');
    for (const x of card) out.push('- ' + x);
    for (const x of neg) out.push('- 避免：' + x);
  }
  if (examples.length) {
    out.push('【像这样接】');
    for (const x of examples) {
      out.push('对方：' + clip(x.context, 100));
      out.push('她：' + clip(x.reply, 100));
    }
  }
  return out.join('\n').slice(0, NOTES_MAX);
}

export function clearCandidate() {
  try { fs.rmSync(file('style-candidate.json'), { force: true }); } catch { /* ignore */ }
}
