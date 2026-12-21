'use strict';

/**
 * 长期记忆库（检索式，混合打分）
 *
 * 设计对齐"结构化记忆 + 按需检索"：
 * - 原子事实存储，带时间戳与来源
 * - 召回 = 0.65 * 向量相似度 + 0.35 * 关键词命中（名字、黑话靠后者）
 * - 再乘时间衰减（越久远权重越低，但没有硬过期）
 * - 同一主体出现新说法时，旧条目标记 superseded（保留 provenance，不再召回）
 */

const fs = require('node:fs');
const path = require('node:path');
const { writeFileAtomic } = require('./atomic-write.js');

function shadowWarn(where, e) {
  if (process.env.WHALE_DEBUG_SHADOW === '1') console.error('[memories] shadow ' + where + ' failed:', e && e.message);
}
const embed = require('./embed');
const entityMap = require('./entity-map');
const { stateChange } = require('./memory-change');
const memoryWrite = require('./memory-write');
const correctionWrite = require('./memory-correction');
const tombstones = require('./tombstones');
const ledger = require('./fact-ledger');
const contractWriter = require('./contract-writer');

let FILE = path.join(__dirname, '..', 'data', 'memories.json');
let SHADOW_FILE = path.join(__dirname, '..', 'data', 'memory-shadow.jsonl');
let RETRIEVAL_SHADOW_FILE = path.join(__dirname, '..', 'data', 'retrieval-shadow.jsonl');

const DEDUPE_COS = 0.82;
const DAY = 24 * 3600 * 1000;

// 向量压成 base64 Float32（JSON 数字太占地方：单条 512 维约 10KB → 2.7KB）
const B64 = 'b64:';
function packVec(v) {
  if (!v || !v.length) return null;
  try {
    const arr = v instanceof Float32Array ? v : Float32Array.from(v);
    return B64 + Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
  } catch (e) {
    console.error('[memories] vector pack failed:', e && e.message);
    return null;
  }
}

function unpackVec(x) {
  if (!x) return null;
  if (x instanceof Float32Array) return x;
  if (Array.isArray(x)) return Float32Array.from(x);
  if (typeof x === 'string' && x.startsWith(B64)) {
    const buf = Buffer.from(x.slice(B64.length), 'base64');
    const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    return new Float32Array(copy);
  }
  return null;
}

function setDataDir(dir) {
  if (dir) {
    FILE = path.join(String(dir), 'memories.json');
    SHADOW_FILE = path.join(String(dir), 'memory-shadow.jsonl');
    RETRIEVAL_SHADOW_FILE = path.join(String(dir), 'retrieval-shadow.jsonl');
    tombstones.setDataDir(String(dir));
    ledger.setDataDir(String(dir));
    contractWriter.setDataDir(String(dir));
  }
}

/** P0 影子：只记录“如果不改行为会怎么处理”，不参与决策。 */
function shadow(kind, payload = {}) {
  if (process.env.WHALE_MEMORY_SHADOW === '0') return;
  try {
    const row = {
      ts: Date.now(),
      kind,
      scope: String(payload.scope || ''),
      oldText: String(payload.oldText || '').slice(0, 500),
      newText: String(payload.newText || '').slice(0, 500),
      cosine: Number(payload.cosine) || 0,
      source: String(payload.source || ''),
      action: String(payload.action || ''),
    };
    fs.mkdirSync(path.dirname(SHADOW_FILE), { recursive: true });
    fs.appendFileSync(SHADOW_FILE, JSON.stringify(row) + '\n', 'utf8');
  } catch (e) { shadowWarn('write', e); }
}

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    if (e && e.code === 'ENOENT') return { sessions: {}, updatedAt: 0 };
    console.error('[memories] load failed', FILE, String(e && e.message || e));
    try {
      const bad = FILE + '.corrupt-' + Date.now();
      fs.renameSync(FILE, bad);
      console.error('[memories] corrupt file preserved at', bad);
    } catch (renameError) {
      console.error('[memories] corrupt file could not be preserved', FILE, String(renameError && renameError.message || renameError));
    }
    return { sessions: {}, updatedAt: 0 };
  }
}

function save(data) {
  try {
    writeFileAtomic(FILE, JSON.stringify(data));
  } catch (e) {
    console.error('[memories] save failed', FILE, String(e && e.message || e));
  }
}

/** 中文按二元组 + 英文/数字按词，做关键词召回 */
function tokens(text) {
  const s = String(text || '').toLowerCase().replace(/[\s，,。.！!？?：:；;、~～…（）()【】\[\]"'“”‘’]/g, '');
  const out = new Set();
  for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2));
  if (s.length === 1) out.add(s);
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) out.add(w);
  return out;
}

function keywordScoreRaw(query, fact) {
  const q = tokens(query);
  const f = tokens(fact);
  if (!q.size || !f.size) return 0;
  let hit = 0;
  for (const t of q) if (f.has(t)) hit += 1;
  return hit / q.size;
}

function keywordScore(query, fact) {
  return keywordScoreRaw(query, fact);
}

/** 主体：冒号前的名字，用来做"新说法覆盖旧说法" */
const EMO_RE = /(喜欢|讨厌|爱|恨|害怕|怕|焦虑|失眠|难过|伤心|开心|高兴|生气|气死|烦|恶心|心痛|在乎|思念|想|哭|崩溃|压力|考试|期考)/g;
const COMMIT_RE = /(约定|答应|一定|必须|不能|别|禁|记住|承诺|保密|发誓|说好)/g;
const SELF_RE = /(我|主人|Astronaut|自己|本鲸)/g;

/** 情感/承诺/自我相关带来的显著性加成（0~1） */
function salienceBoost(text) {
  const t = String(text || '');
  const emo = Math.min(1, ((t.match(EMO_RE) || []).length) * 0.25 + (/[!！]/.test(t) ? 0.1 : 0));
  const commit = Math.min(1, ((t.match(COMMIT_RE) || []).length) * 0.3);
  const self = Math.min(1, ((t.match(SELF_RE) || []).length) * 0.2);
  return Math.max(emo, commit * 0.9, self * 0.6);
}

function clamp01(n) {
  return Math.max(0, Math.min(1, Number(n) || 0));
}

function affectIntensity(affect) {
  if (!affect) return 0;
  const valence = Math.abs(Number(affect.valence) || 0);
  const arousal = clamp01(affect.arousal);
  const self = clamp01(affect.selfRelevance);
  return clamp01(0.6 * valence * arousal + 0.4 * self);
}

function structuralSalience({ about = 'other', source = '', provenance = {} } = {}) {
  let s = 0.2;
  const a = String(about || '').toLowerCase();
  if (/identity|boundary/.test(a)) s = Math.max(s, 0.85);
  else if (/relation/.test(a)) s = Math.max(s, 0.7);
  else if (/preference/.test(a)) s = Math.max(s, 0.55);
  if (source === 'manual' || source === 'correction') s = Math.max(s, 0.95);
  const merged = Number(provenance && provenance.mergedTimes) || 0;
  s = Math.min(1, s + Math.min(0.15, 0.03 * merged));
  return clamp01(s);
}

function encodeSalience({ model = 0.5, affect = null, novelty = 0.5, structural = 0.2 } = {}) {
  const parts = {
    model: clamp01(model),
    affect: affectIntensity(affect),
    novelty: clamp01(novelty),
    structural: clamp01(structural),
  };
  const score = clamp01(0.50 * parts.model + 0.20 * parts.affect + 0.15 * parts.novelty + 0.15 * parts.structural);
  return { score, parts, version: 1 };
}

function kindOf(item) {
  return String((item && (item.factKind || item.kind)) || (item && item.provenance && item.provenance.factKind) || 'event');
}

function recencyOf(item, now) {
  const kind = kindOf(item);
  const halfLife = /identity|boundary|身份|边界|relation|关系/.test(kind) ? 365
    : /preference|偏好|习惯/.test(kind) ? 180 : 30;
  const anchor = Number((item && (item.ts || item.createdAt)) || now);
  const age = Math.max(0, (now - anchor) / DAY);
  return Math.exp(-Math.LN2 * age / halfLife);
}

function frequencyOf(item) {
  const seen = Number(item && item.provenance && item.provenance.count) || 0;
  const replays = Number(item && item.replayCount) || 0;
  const merged = Number(item && item.provenance && item.provenance.mergedTimes) || 0;
  return clamp01(Math.log1p(seen + 2 * replays + merged) / Math.log1p(10));
}

function emotionOf(item) {
  const a = item && item.affect;
  if (a && Number.isFinite(Number(a.arousal))) {
    const valence = Math.abs(Number(a.valence) || 0);
    const arousal = clamp01(a.arousal);
    const self = clamp01(a.selfRelevance);
    return clamp01(0.5 * valence * arousal + 0.3 * self + 0.2 * salienceBoost(item.text));
  }
  return clamp01(salienceBoost(item && item.text));
}

function contextOf(item, key, query, queryContext = {}) {
  const c = (item && item.context) || (item && item.episode ? {
    session: item.episode.session || '', chatType: item.episode.chatType || '', at: item.episode.at || 0,
  } : {});
  const stored = String(c.session || (item && (item._session || (item.origin && item.origin.session))) || '');
  const sameSession = stored === key || (!stored && item) ? 1 : 0;
  const q = queryContext || {};
  const sameSender = c.sender && q.sender && String(c.sender) === String(q.sender) ? 1 : 0;
  const sameChat = c.chatType && q.chatType && String(c.chatType) === String(q.chatType) ? 1 : 0;
  const samePlatform = c.platform && q.platform && String(c.platform) === String(q.platform) ? 1 : 0;
  const subject = String((item && item.subject) || '');
  const entity = subject ? keywordScoreRaw(query, subject) : 0;
  return clamp01(0.35 * sameSession + 0.35 * sameSender + 0.15 * sameChat + 0.10 * samePlatform + 0.05 * entity);
}

function sourceFactorOf(item) {
  const status = sourceStatusOf(item);
  let factor = status === 'complete' ? 1
    : status === 'partial' ? 0.85
      : status === 'agent-unverified' ? 0.75 : 0.55;
  if (item && item.quoteVerified === false) factor *= 0.8;
  return factor;
}

function timeWindowOf(query, now) {
  const q = String(query || '');
  const d = new Date(Number(now) || Date.now());
  const midnight = offset => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
  const window = (a, b) => ({ from: midnight(a), to: midnight(b) });
  const dates = [...q.matchAll(/(?<!\d)(\d{4})(?:-(\d{1,2})-(\d{1,2})|年(\d{1,2})月(\d{1,2})日)(?!\d)/g)];
  if (dates.length > 1) return null;
  if (dates.length) {
    const [, y, m, day, monthZh, dayZh] = dates[0];
    const year = Number(y);
    const month = Number(m ?? monthZh);
    const date = Number(day ?? dayZh);
    const start = new Date(year, month - 1, date);
    if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) return null;
    return { from: start.getTime(), to: new Date(year, month - 1, date + 1).getTime() };
  }
  if (/前天/.test(q)) return window(-2, -1);
  if (/昨天|昨日/.test(q)) return window(-1, 0);
  if (/今天|今日/.test(q)) return window(0, 1);
  if (/上周|上星期/.test(q)) {
    const monday = -((d.getDay() + 6) % 7);
    return window(monday - 7, monday);
  }
  if (/最近|这几天/.test(q)) return window(-3, 1);
  if (/熬夜|凌晨|半夜|没睡|几点睡/.test(q)) return { hours: [0, 6] };
  return null;
}

function timeMatchOf(item, now, win) {
  if (!win) return 0;
  const ts = Number(item?.validFrom || item?.episode?.at || item?.ts || item?.createdAt || 0);
  if (!ts) return 0;
  if (win.hours) {
    const h = new Date(ts).getHours();
    return h >= win.hours[0] && h < win.hours[1] ? 1 : 0;
  }
  return ts >= Number(win.from) && ts < Number(win.to) ? 1 : 0;
}

function scoreItem(item, { query, key, qv, now, context = null, mode = 'hybrid', ignoreSource = false, ignorePenalty = false, relaxLegacy = false, relaxKw = 0.65, lexicalWeight = 0.10, timeWindow = null }) {
  const xv = unpackVec(item.vector);
  const hasVec = Boolean(qv && xv);
  const cos = hasVec ? embed.cosine(qv, xv) : 0;
  const kw = keywordScore(query, item.text);
  const semantic = hasVec
    ? (mode === 'keyword' ? kw : (mode === 'embedding' ? cos : (0.7 * cos + 0.3 * kw)))
    : kw;
  const contextScore = contextOf(item, key, query, context);
  const frequency = frequencyOf(item);
  const emotion = emotionOf(item);
  const recency = recencyOf(item, now);
  const importance = clamp01(item.salience && Number.isFinite(Number(item.salience.score))
    ? item.salience.score
    : (item.importance == null ? 0.5 : item.importance));
  const penalty = ignorePenalty ? 0 : clamp01(item.recallPenalty);
  const conf = clamp01(item.confidence == null ? 0.5 : item.confidence);
  const lexicalBoost = mode === 'embedding' ? 0 : Number(lexicalWeight) * kw;
  const sourceStatus = sourceStatusOf(item);
  const relaxLegacyFactor = relaxLegacy && sourceStatus === 'legacy-missing' && kw >= Number(relaxKw || 0.65);
  const sourceFactor = ignoreSource ? 1 : (relaxLegacyFactor ? 0.9 : sourceFactorOf(item));
  const timeMatch = timeMatchOf(item, now, timeWindow);
  const score = (0.50 * semantic + 0.15 * contextScore + 0.05 * frequency
    + 0.10 * emotion + 0.10 * recency + 0.10 * importance
    + lexicalBoost - 0.15 * penalty) * (0.9 + 0.1 * conf) * sourceFactor + 0.15 * timeMatch;
  return { ...item, score, semantic, context: contextScore, frequency, emotion, recency, importance, penalty, conf, sourceFactor, cos, kw, hasVec, timeMatch };
}

function nearDuplicate(a, b) {
  if (!a || !b) return false;
  const ab = keywordScore(a, b);
  const ba = keywordScore(b, a);
  if (ab >= 0.6 && ba >= 0.6) return true;
  const na = normText(a);
  const nb = normText(b);
  if (!na || !nb) return false;
  return (na.includes(nb) || nb.includes(na)) && Math.min(na.length, nb.length) / Math.max(na.length, nb.length) >= 0.5;
}

function itemSimilarity(a, b) {
  const av = unpackVec(a && a.vector);
  const bv = unpackVec(b && b.vector);
  if (av && bv) return embed.cosine(av, bv);
  return keywordScore(a && a.text, b && b.text);
}

function shadowMmr(scored, topK) {
  const pool = [...(scored || [])];
  const picked = [];
  while (pool.length && picked.length < topK) {
    let best = null;
    for (const x of pool) {
      const maxSim = picked.reduce((m, p) => Math.max(m, itemSimilarity(x, p)), 0);
      const mmr = 0.75 * Number(x.score || 0) - 0.25 * maxSim;
      if (!best || mmr > best.mmr) best = { x, mmr };
    }
    if (!best) break;
    picked.push(best.x);
    pool.splice(pool.indexOf(best.x), 1);
  }
  return picked;
}

function logRetrievalShadow(scope, query, baseline, mmr) {
  if (process.env.WHALE_RETRIEVAL_SHADOW === '0') return;
  try {
    fs.mkdirSync(path.dirname(RETRIEVAL_SHADOW_FILE), { recursive: true });
    fs.appendFileSync(RETRIEVAL_SHADOW_FILE, JSON.stringify({
      ts: Date.now(), scope, query: String(query || '').slice(0, 300),
      baseline: (baseline || []).map((x) => ({ id: x.id, text: String(x.text || '').slice(0, 200) })),
      mmr: (mmr || []).map((x) => ({ id: x.id, text: String(x.text || '').slice(0, 200) })),
    }) + '\n', 'utf8');
  } catch (e) { shadowWarn('retrieval', e); }
}

function supersedeById(key, id, reason = 'consolidation', mergedInto = '') {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return null;
  const it = sess.items.find((x) => x.id === id && (x.state || 'active') === 'active');
  if (!it) return null;
  ledger.transition(it, { state: 'superseded', scope: key, reason, op: 'supersede', invalidatedBy: mergedInto });
  if (mergedInto) it.mergedInto = mergedInto;
  data.updatedAt = Date.now();
  save(data);
  return it;
}

function updateTextById(key, id, text) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return null;
  const it = sess.items.find((x) => x.id === id && (x.state || 'active') === 'active');
  const t = String(text || '').trim();
  if (!it || t.length < 4) return null;
  it.text = t;
  it.subject = subjectOf(t);
  it.vector = null;
  it.ts = Date.now();
  it.confidence = Math.max(Number(it.confidence) || 0.5, 0.7);
  data.updatedAt = Date.now();
  save(data);
  return it;
}

function correctionTargets(session, hint) {
  if (!hint) return [];
  const rows = (session?.items || []).filter(it => (it.state || 'active') === 'active' && !it.redactedText && !it.purgedAt);
  const exact = rows.filter(it => it.text === hint);
  if (exact.length) return exact;
  return rows.filter(it => it.text.includes(hint));
}

function retireCorrection(key, former, newText, replacementId, ledgerRows) {
  if (!ledger.transition(former, { state: 'superseded', scope: key, reason: 'correction',
    op: 'correct', newText, invalidatedBy: replacementId }, ledgerRows)) throw new Error('correction ledger unavailable');
  former.correctedBy = newText.slice(0, 60);
}

// Retraction without a replacement (e.g. a meta correction).
function correct(key, { oldText = '', newText = '', episodeId, candidateId, allowFeedbackOnly = false } = {}) {
  const dir = path.dirname(FILE);
  const data = memoryWrite.readFacts(dir);
  const hint = oldText.trim();
  const targets = correctionTargets(data.sessions[key], hint);
  if (!newText.trim() || targets.length > 1 || (!targets.length && !allowFeedbackOnly))
    return { superseded: 0, applied: false };
  const [former] = targets;
  const ledgerRows = [];
  if (former) retireCorrection(key, former, newText, '', ledgerRows);
  data.updatedAt = Date.now();
  correctionWrite.commit(dir, { scope: key, data, ledgerRows, former, hint, text: newText, episodeId, candidateId });
  return { applied: true, superseded: targets.length, former, supersededTexts: targets.map(t => t.text) };
}

async function replaceFact(key, { oldText = '', newText = '', requireTarget = false, embedUrl,
  source = 'agent-correct', evidence = {}, candidateId } = {}) {
  const hint = oldText.trim();
  const targets = correctionTargets(memoryWrite.readFacts(path.dirname(FILE)).sessions[key], hint);
  if (targets.length > 1) return { applied: false, reason: 'ambiguous old fact' };
  const [former] = targets;
  if (requireTarget && !former) return { applied: false, reason: 'old fact not found' };
  if (former && normText(former.text) === normText(newText)) return { applied: false, reason: 'unchanged fact' };
  const subjectId = former?.subjectId || '';
  const audience = former?.audience || 'scope';
  const correction = { former, hint, ledgerRows: [], episodeId: evidence.episodeId, candidateId };
  const result = await addMany(key, [newText], {
    embedUrl, source, importances: [Number(former?.importance) || 0.7], subjects: [subjectId], audiences: [audience],
    evidences: [{ ...evidence, about: evidence.about || former?.about || 'user' }], correction,
  });
  if (!result.added && !result.merged) return { applied: false, reason: 'replacement blocked or target changed' };
  return { applied: true, superseded: former ? 1 : 0, subjectId, audience, oldText: hint,
    previousId: former?.id, replacementId: correction.replacementId };
}

const REVIEW_INTERVALS = [DAY, 3 * DAY, 7 * DAY, 30 * DAY];

function touchUsed(data, item) {
  const sk = item._session || (item.origin && item.origin.session);
  const sess = sk && data.sessions && data.sessions[sk];
  const orig = sess && Array.isArray(sess.items) ? sess.items.find((i) => i.id === item.id) : null;
  const now = Date.now();
  for (const t of [orig, item]) {
    if (!t) continue;
    t.useCount = (Number(t.useCount) || 0) + 1;
    t.lastUsedAt = now;
    const imp = Number(t.importance) || 0;
    if (imp >= 0.6) {
      const rc = (Number(t.reviewCount) || 0) + 1;
      t.reviewCount = rc;
      t.nextReviewAt = now + REVIEW_INTERVALS[Math.min(rc - 1, REVIEW_INTERVALS.length - 1)];
    }
  }
}

/** 到期需要复习的重要事实（按重要性排序） */
function dueForReview({ now = Date.now(), limit = 3, minImportance = 0.6 } = {}) {
  const data = load();
  const out = [];
  for (const [k, s] of Object.entries(data.sessions || {})) {
    for (const it of s.items || []) {
      if ((it.state || 'active') !== 'active') continue;
      if (Number(it.importance || 0) < minImportance) continue;
      if (!it.nextReviewAt || Number(it.nextReviewAt) > now) continue;
      out.push({ ...it, _session: k });
    }
  }
  out.sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0));
  return out.slice(0, limit);
}

/** 标记复习过：把下次复习时间往后推 */
function markReviewed(id, { now = Date.now(), extraDays = 7 } = {}) {
  const data = load();
  let hit = null;
  for (const s of Object.values(data.sessions || {})) {
    const it = (s.items || []).find((x) => x.id === id);
    if (it && (it.state || 'active') === 'active' && !it.purgedAt && !it.redactedText) { it.lastReviewedAt = now; it.nextReviewAt = now + extraDays * DAY; hit = it; break; }
  }
  if (hit) { data.updatedAt = now; save(data); }
  return hit;
}

function bumpPenalty(data, item, delta) {
  const sk = item._session || (item.origin && item.origin.session);
  const sess = sk && data.sessions && data.sessions[sk];
  const orig = sess && Array.isArray(sess.items) ? sess.items.find((i) => i.id === item.id) : null;
  const cur = Math.max(0, Math.min(1, Number((orig || item).recallPenalty) || 0));
  const next = Math.max(0, Math.min(1, cur + delta));
  if (orig) orig.recallPenalty = next;
  item.recallPenalty = next;
  return next;
}

function subjectOf(text) {
  const t = String(text || '').trim();
  const m = t.match(/^([^：:]{1,12})[：:]/) || t.match(/^([^，。！？\s]{1,12}?)(?:的|是)/);
  return m ? m[1].trim() : '';
}

/** 同主体、同谓词、不同数值 → 新值覆盖旧值 */
function shouldSupersede(a, b) {
  const sa = subjectOf(a);
  const sb = subjectOf(b);
  if (!sa || sa !== sb) return false;
  const na = numsOf(a);
  const nb = numsOf(b);
  if (!na || !nb || na === nb) return false;
  return keywordScore(a, b) >= 0.5;
}

function newId() {
  return 'f_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

// 归一化：去标点空格，用于"严格子串"判断
function normText(x) {
  return String(x || '').replace(/[\s，。！？、；：""''（）()【】\[\]·…—]/g, '');
}

const NEG_RE = /(不|没|别|勿|无|未|禁|莫|停止|取消)/g;
function negCount(x) { return (String(x || '').match(NEG_RE) || []).length; }
const NUM_RE = /\d+(?:\.\d+)?|[一二三四五六七八九十百千万零两]+/g;
function numsOf(x) { return (String(x || '').match(NUM_RE) || []).join(','); }

function sourceStatusOf(it = {}) {
  if (it.sourceStatus) return String(it.sourceStatus);
  const quote = String(it.quote || '').trim();
  const ids = Array.isArray(it.msgIds) ? it.msgIds.filter(Boolean) : [];
  const provFrom = String((it.provenance || {}).from || '').trim();
  if (quote && ids.length && provFrom) return 'complete';
  if (quote || ids.length) return 'partial';
  if (String(it.source || '') === 'manual' || String(it.source || '') === 'agent') return 'agent-unverified';
  return 'legacy-missing';
}

/** 旧数据迁移：补 id / state / provenance */
function ensureSchema(sess, key = '') {
  let changed = false;
  (sess.items || []).forEach((it, i) => {
    if (!it.id) { it.id = 'f_legacy_' + i + '_' + String(it.ts || 0).slice(-6); changed = true; }
    if (!it.state) {
      it.state = it.superseded ? 'superseded' : 'active';
      if (it.superseded) { it.stateAt = Number(it.ts || Date.now()); it.reason = 'legacy'; }
      delete it.superseded;
      changed = true;
    }
    if (it.validFrom === undefined) { it.validFrom = Number(it.ts) || Date.now(); changed = true; }
    if (it.recordedAt === undefined) { it.recordedAt = Number(it.ts) || Date.now(); changed = true; }
    if (it.validTo === undefined) { it.validTo = it.state === 'active' ? 0 : (Number(it.stateAt) || it.validFrom); changed = true; }
    if (it.supersededAt === undefined) { it.supersededAt = it.state === 'active' ? 0 : (Number(it.stateAt) || it.validTo); changed = true; }
    if (it.invalidatedBy === undefined) { it.invalidatedBy = ''; changed = true; }
    if (!it.provenance) {
      it.provenance = { from: '', to: '', count: 0, kind: it.source || 'unknown', confidence: 0.5, speaker: '' };
      changed = true;
    }
    if (!it.about) { it.about = 'other'; changed = true; }
    if (it.quote === undefined) { it.quote = ''; changed = true; }
    if (it.quoteSpan === undefined) { it.quoteSpan = null; changed = true; }
    if (!it.episode) {
      it.episode = {
        session: (it.origin && it.origin.session) || '',
        chatType: (it.origin && it.origin.chatType) || 'private',
        at: Number(it.ts) || Date.now(),
      };
      changed = true;
    }
    if (!Array.isArray(it.msgIds)) { it.msgIds = []; changed = true; }
    if (!it.sourceStatus) { it.sourceStatus = sourceStatusOf(it); changed = true; }
    if (it.quoteVerified === undefined) {
      it.quoteVerified = Boolean(String(it.quote || '').trim() && Array.isArray(it.msgIds) && it.msgIds.length);
      changed = true;
    }
    if (it.confidence === undefined) {
      it.confidence = Number((it.provenance || {}).confidence) || 0.5;
      changed = true;
    }
    // 统一主体：每条事实都记录来自哪个会话/观众，检索时跨会话可及，披露时按观众过滤
    if (!it.origin) {
      const parts = String(key || '').split(':');
      const chatType = parts[1] === 'g' ? 'group' : 'private';
      it.origin = { session: key, chatType, speakerName: it.provenance.speaker || '', audience: key };
      it.privacy = chatType;
      changed = true;
    }
    if (it.useCount === undefined) { it.useCount = 0; changed = true; }
  });
  return changed;
}

function backfillSourceStatus() {
  const data = load();
  const counts = { complete: 0, partial: 0, 'legacy-missing': 0, 'agent-unverified': 0 };
  let changed = 0;
  for (const sess of Object.values(data.sessions || {})) {
    for (const it of (sess.items || [])) {
      if (!it.sourceStatus) { it.sourceStatus = sourceStatusOf(it); changed += 1; }
      if (it.quoteVerified === undefined) {
        it.quoteVerified = Boolean(String(it.quote || '').trim() && Array.isArray(it.msgIds) && it.msgIds.length);
        changed += 1;
      }
      const st = String(it.sourceStatus || 'unknown');
      counts[st] = (counts[st] || 0) + 1;
    }
  }
  if (changed) { data.updatedAt = Date.now(); save(data); }
  return { changed, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

function mergeLog(key, line) {
  try {
    const dir = require('node:path').dirname(FILE);
    require('./logfile').appendLine(
      require('node:path').join(dir, 'memory-merge.log'),
      '[' + new Date().toISOString() + '] ' + key + ' ' + line,
      { maxMB: 5 }
    );
  } catch { /* 日志失败不影响主流程 */ }
}

// A text match alone cannot transfer attribution, evidence or visibility.
function mergeBlock(a, b) {
  if ((a.origin?.session || '') !== (b.origin?.session || '')) return 'origin';
  if ((a.audience || 'scope') !== (b.audience || 'scope')) return 'audience';
  if ((a.sensitivity || 'normal') !== (b.sensitivity || 'normal')) return 'sensitivity';
  if ((a.subjectId || '') !== (b.subjectId || '') || (a.about || 'other') !== (b.about || 'other')) return 'subject';
  if ((a.speaker || '') !== (b.speaker || '') ||
      (a.origin?.speakerName || a.provenance?.speaker || '') !== (b.origin?.speakerName || b.provenance?.speaker || '')) return 'speaker';
  if ((a.modality || 'asserted') !== (b.modality || 'asserted')) return 'modality';
  if (a.polarity && b.polarity && a.polarity !== b.polarity) return 'polarity';
  if (JSON.stringify(a.conditions || []) !== JSON.stringify(b.conditions || [])) return 'conditions';
  if (a.text !== b.text) {
    if (negCount(a.text) !== negCount(b.text)) return 'negation';
    if (numsOf(a.text) !== numsOf(b.text)) return 'number';
    if (stateChange(a.text, b.text)) return 'state';
  }
  return '';
}

/** 两条能否合并：否定词/数字不一致一律拒绝；包含关系必须是严格子串 */
function mergeVerdict(a, b, threshold) {
  if (Math.abs(negCount(a) - negCount(b)) > 0) return { ok: false, why: 'negation' };
  const na = numsOf(a); const nb = numsOf(b);
  if (na !== nb && (na || nb)) return { ok: false, why: 'number' };
  const ab = keywordScore(a, b);
  const ba = keywordScore(b, a);
  if (ab >= threshold && ba >= threshold) return { ok: true, why: 'close', ab, ba };
  const sa = normText(a); const sb = normText(b);
  const strict = sa.includes(sb) || sb.includes(sa);
  const shortRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  if (strict && shortRatio <= 0.8) return { ok: true, why: 'containment', ab, ba };
  return { ok: false, why: 'weak', ab, ba };
}

async function addMany(key, texts, { embedUrl, source = 'digest', importances = null, provenances = null, provenance = null, evidences = null, affects = null, contexts = null, subjects = null, audiences = null, polarities = null, modalities = null, speakers = null, sensitivities = null, eventAt = 0, correction = null } = {}) {
  if (Array.isArray(subjects)) subjects = subjects.map((x) => entityMap.normalizeWrite({ subjectId: x }).subjectId);
  // Preserve source indexes when empty or suppressed inputs are removed.
  const dir = path.dirname(FILE);
  let allowed = memoryWrite.admission(dir, key);
  const rows = (texts || []).map((t, index) => ({ text: String(t || '').trim(), index }))
    .filter(({ text }) => text.length >= 4).slice(0, source === 'fact-pass' ? undefined : 20).filter(({ text }) => allowed(text));
  if (!rows.length) return { added: 0, merged: 0, superseded: 0 };
  const vecs = await embed.embedTexts(rows.map(({ text }) => text), { url: embedUrl, timeoutMs: 2000 });
  // No stale read/modify/write across the embedding await. A correction or
  // deletion may have arrived while the vectors were being computed.
  if (path.dirname(FILE) !== dir) throw new Error('memory directory changed');
  allowed = memoryWrite.admission(dir, key);
  const data = memoryWrite.readFacts(dir);
  const diagnostics = [];
  const recordShadow = (...args) => diagnostics.push(args);
  const ledgerRows = correction?.ledgerRows || [];
  const additions = [];
  const sess = data.sessions[key] || { items: [] };
  sess.items = sess.items || [];
  ensureSchema(sess, key);
  // Re-resolve after embedding. Reject a concurrent edit, deletion or new ambiguity.
  let target;
  if (correction) {
    const candidates = correctionTargets(sess, correction.hint);
    const before = correction.former;
    target = candidates[0];
    if (candidates.length !== (before ? 1 : 0) || target?.id !== before?.id || target?.text !== before?.text
      || target?.subjectId !== before?.subjectId || target?.audience !== before?.audience)
      return { added: 0, merged: 0, superseded: 0 };
  }
  let added = 0;
  let merged = 0;
  let superseded = 0;
  rows.forEach(({ text, index: i }, position) => {
    if (!allowed(text) || sess.items.some(it => it.state === 'superseded' && it.reason === 'correction'
      && normText(it.text) === normText(text))) return;
    const vec = vecs && vecs[position];
    const rawImp = Array.isArray(importances) ? Number(importances[i]) : NaN;
    const baseImp = Number.isFinite(rawImp) ? Math.max(0, Math.min(1, rawImp)) : 0.5;
    const prov = (Array.isArray(provenances) ? provenances[i] : null) || provenance
      || { from: '', to: '', count: 0, kind: source, confidence: source === 'manual' ? 1 : 0.7, speaker: '' };
    const ev = (Array.isArray(evidences) ? evidences[i] : null) || {};
    const about = String(ev.about || prov.about || 'other');
    const episode = { session: key, chatType: String(key).split(':')[1] === 'g' ? 'group' : 'private', at: Number(ev.eventAt) || Number(eventAt) || Date.now() };
    const quote = String(ev.quote || prov.quote || '').slice(0, 240);
    const quoteSpan = ev.quoteSpan || null;
    const msgIds = Array.isArray(ev.msgIds) ? ev.msgIds.map(String).filter(Boolean).slice(0, 8)
      : (Array.isArray(prov.msgIds) ? prov.msgIds.map(String).filter(Boolean).slice(0, 8) : []);
    const confRaw = ev.confidence != null ? ev.confidence : prov.confidence;
    const confidence = Number.isFinite(Number(confRaw)) ? Math.max(0, Math.min(1, Number(confRaw))) : (source === 'manual' ? 1 : 0.7);
    const sourceStatus = String(ev.sourceStatus || '').trim()
      || (quote && msgIds.length ? 'complete' : (source === 'manual' || source === 'agent' ? 'agent-unverified' : 'partial'));
    const quoteVerified = ev.quoteVerified !== undefined ? Boolean(ev.quoteVerified) : Boolean(quote && msgIds.length);
    const episodeId = String(ev.episodeId || msgIds[0] || '');
    const affect = (Array.isArray(affects) ? affects[i] : null) || null;
    const context = (Array.isArray(contexts) ? contexts[i] : null) || ev.context || null;
    const subjectId = String((Array.isArray(subjects) ? subjects[i] : '') || '').trim();
    const audience = ['self', 'owner', 'scope'].includes(String((Array.isArray(audiences) ? audiences[i] : '') || ''))
      ? String(audiences[i]) : 'scope';
    const polarity = ['positive', 'negative'].includes(String((Array.isArray(polarities) ? polarities[i] : '') || ''))
      ? String(polarities[i]) : '';
    const modality = ['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain'].includes(String((Array.isArray(modalities) ? modalities[i] : '') || ''))
      ? String(modalities[i]) : '';
    const speaker = ['owner', 'whale', 'member', 'unknown'].includes(String((Array.isArray(speakers) ? speakers[i] : '') || ''))
      ? String(speakers[i]) : '';
    const sensitivity = ['normal', 'private', 'secret', 'third_party', 'explicit_no'].includes(String((Array.isArray(sensitivities) ? sensitivities[i] : '') || ''))
      ? String(sensitivities[i]) : '';

    let near = -1;
    let maxCos = 0;
    // P1 模式分离：只有规范化后完全相同才合并；相似但不同先并存。
    const incoming = { text, audience, sensitivity, subjectId, about, speaker, modality, polarity,
      origin: { session: key, speakerName: prov.speaker } };
    const normalized = normText(text);
    const sameText = sess.items.filter(it => (it.state || 'active') === 'active' && normText(it.text) === normalized);
    const exact = sameText.find(it => !mergeBlock(it, incoming) &&
      (source !== 'fact-pass' || !episodeId || it.episodeId === episodeId));
    // Reuse a verified row without replacing its original evidence, timestamps
    // or text behind an already published Claim.
    if (correction && exact) {
      if (exact.corrects || exact.text !== text || exact.redactedText || exact.purgedAt || exact.validTo) return;
      if (contractWriter.enabled() && !exact.quote) return;
      correction.replacementId = exact.id;
      merged++;
      return;
    }
    // Do not create a less restricted copy or silently relabel a correction target.
    if (!exact && sameText.some(it => correction || ['origin', 'audience', 'sensitivity'].includes(mergeBlock(it, incoming)))) return;
    if (exact) {
      near = sess.items.indexOf(exact);
      maxCos = 1;
    }
    if (vec && near < 0) {
      sess.items.forEach((it) => {
        if (it.state !== 'active') return;
        const iv = unpackVec(it.vector);
        if (!iv) return;
        const cos = embed.cosine(vec, iv);
        if (cos > maxCos) maxCos = cos;
        if (!correction && cos > DEDUPE_COS) {
          recordShadow('would_merge', {
            scope: key, oldText: it.text, newText: text, cosine: cos,
            source, action: 'blocked-pattern-separation',
          });
        }
      });
    }
    const novelty = vec ? clamp01(1 - maxCos) : 0.5;
    const structural = structuralSalience({ about, source, provenance: prov });
    const salience = encodeSalience({ model: baseImp, affect, novelty, structural });
    const imp = salience.score;
    if (near >= 0) {
      if (!correction) recordShadow('would_merge', {
        scope: key, oldText: sess.items[near].text, newText: text,
        cosine: maxCos, source, action: 'overwrite-text',
      });
      sess.items[near] = {
        ...sess.items[near],
        text,
        ts: Date.now(),
        vector: vec ? packVec(vec) : sess.items[near].vector,
        embedStatus: vec ? 'done' : (sess.items[near].embedStatus || 'pending'),
        embedDim: vec ? vec.length : Number(sess.items[near].embedDim) || 0,
        embeddedAt: vec ? Date.now() : Number(sess.items[near].embeddedAt) || 0,
        source,
        importance: imp,
        salience,
        about: about || sess.items[near].about || 'other',
        episode: sess.items[near].episode || episode,
        quote: quote || sess.items[near].quote || '',
        ...(quote ? { episode, episodeId, quoteVerified, sourceStatus, evidenceSide: ev.evidenceSide || '', quoteSpan, msgIds } : {}),
        affect: affect || sess.items[near].affect || null,
        context: context || sess.items[near].context || null,
        confidence,
        provenance: { ...prov, mergedTimes: Number((sess.items[near].provenance || {}).mergedTimes || 0) + 1 },
        subjectId: subjectId || sess.items[near].subjectId || '',
        audience: audience === 'scope' ? (sess.items[near].audience || 'scope') : audience,
      };
      merged += 1;
      if (!ledger.append({ op: 'merge', scope: key, factId: sess.items[near].id, text, reason: 'exact-duplicate' }, ledgerRows)) throw new Error('merge ledger unavailable');
      return;
    }

    sess.items.forEach((it) => {
      if ((it.state || 'active') !== 'active') return;
      if (!correction && shouldSupersede(text, it.text)) {
        recordShadow('would_supersede', {
          scope: key, oldText: it.text, newText: text,
          cosine: maxCos, source, action: 'blocked-pattern-separation',
        });
        // P1/P2：不在写入阶段自动失效，等离线 Reconciler/review。
      }
    });
    const subj = subjectOf(text);
    const id = newId();
    // 不再用"同主体 + 相似度"自动覆盖：同一个人可以有多条互补事实，
    // 是否推翻交给摘要后的模型仲裁判断（它能看到来源原话）。
    const newItem = {
      id, text, ts: Date.now(), vector: vec ? packVec(vec) : null, source, subject: subj,
      subjectId: subjectId || '', audience, polarity, modality, speaker, sensitivity,
      embedStatus: vec ? 'done' : 'pending', embedDim: vec ? vec.length : 0, embeddedAt: vec ? Date.now() : 0,
      importance: imp, salience, useCount: 0, lastUsedAt: 0,
      about, quote, quoteSpan, msgIds, confidence, episode, episodeId, sourceStatus, quoteVerified, affect, context,
      evidenceSide: ev.evidenceSide || '',
      extractorVersion: 'memories-v1',
      state: 'active', provenance: prov, createdAt: Date.now(),
      validFrom: Number(episode.at) || Date.now(), validTo: 0, recordedAt: Date.now(), supersededAt: 0, invalidatedBy: '',
      origin: { session: key, chatType: String(key).split(':')[1] === 'g' ? 'group' : 'private', speakerName: String(prov.speaker || ''), audience: key },
      privacy: String(key).split(':')[1] === 'g' ? 'group' : 'private',
    };
    // Event-first：ledger 写成功才 materialize。
    const row = ledger.append({ op: 'add', scope: key, factId: id, text, source }, ledgerRows);
    if (!row) throw new Error('add ledger unavailable');
    sess.items.push(newItem);
    if (correction) correction.replacementId = id;
    else additions.push(newItem);
    added += 1;
  });
  // Retention belongs to explicit maintenance. Evicting rows here loses
  // deletion windows, historical intervals and the link to existing Claims.
  data.sessions[key] = sess;
  data.updatedAt = Date.now();
  if (correction) {
    if (!added && !merged) return { added, merged, superseded };
    const replacement = sess.items.find(it => it.id === correction.replacementId);
    if (target) {
      retireCorrection(key, target, replacement.text, replacement.id, correction.ledgerRows);
      replacement.corrects = target.id;
      if (added) replacement.validFrom = target.validTo;
      superseded++;
    }
    correctionWrite.commit(path.dirname(FILE), {
      scope: key, data, ledgerRows: correction.ledgerRows, former: target, replacement, added,
      hint: correction.hint, text: replacement.text, episodeId: correction.episodeId, candidateId: correction.candidateId,
    });
  } else if (ledgerRows.length) memoryWrite.commit(dir, { scope: key, data, ledgerRows, additions });
  for (const args of diagnostics) shadow(...args);
  return { added, merged, superseded };
}

async function backfillEmbeddings({ embedUrl, batchSize = 32, limit = 0, scope = '', dryRun = false, embedImpl = null } = {}) {
  const data = load();
  const target = String(scope || '');
  const rows = [];
  for (const [key, sess] of Object.entries(data.sessions || {})) {
    if (target && key !== target) continue;
    for (const it of (sess.items || [])) {
      if ((it.state || 'active') !== 'active') continue;
      if (it.vector && String(it.vector).startsWith(B64)) continue;
      rows.push({ key, it });
    }
  }
  const list = limit > 0 ? rows.slice(0, limit) : rows;
  const result = { candidates: rows.length, attempted: list.length, done: 0, failed: 0, dryRun: Boolean(dryRun) };
  if (dryRun) return result;
  const run = embedImpl || ((texts, opts) => embed.embedTexts(texts, opts));
  for (let i = 0; i < list.length; i += Math.max(1, batchSize)) {
    const batch = list.slice(i, i + Math.max(1, batchSize));
    const vecs = await run(batch.map((x) => String(x.it.text || '')), { url: embedUrl, timeoutMs: 5000 });
    // A batch can finish after an edit or deletion. Patch only the same
    // still-active revision, never write the pre-await snapshot back.
    const current = load();
    let dirty = false;
    batch.forEach((x, j) => {
      const items = current.sessions[x.key]?.items || [];
      const item = items.find((it) => it.id === x.it.id && it.text === x.it.text);
      if (!item || (item.state || 'active') !== 'active' || (typeof item.vector === 'string' && item.vector.startsWith(B64))) {
        result.skipped = (result.skipped || 0) + 1;
        return;
      }
      dirty = true;
      const v = vecs && vecs[j];
      if (!v || !v.length) { result.failed += 1; item.embedStatus = 'pending'; return; }
      item.vector = packVec(v);
      item.embedStatus = 'done';
      item.embedDim = v.length;
      item.embeddedAt = Date.now();
      result.done += 1;
    });
    if (dirty) { current.updatedAt = Date.now(); save(current); }
  }
  return result;
}

/** Historical validity uses a half-open interval. Deletion overrides history. */
function validAt(item, at) {
  if (!item || item.state === 'deleted' || item.redactedText || item.purgedAt) return false;
  const from = Number(item.validFrom ?? item.ts) || 0;
  const to = Number(item.validTo ?? (item.state === 'active' ? 0 : item.stateAt)) || 0;
  if ((item.state || 'active') !== 'active' && !to) return false;
  return (!from || from <= at) && (!to || to > at);
}

async function search(key, text, { topK = 4, embedUrl, minScore = 0.35, context = null, mode = 'hybrid', ignoreSource = false, ignorePenalty = false, relaxLegacy = false, relaxKw = 0.65, asOf = 0, cutoffFactor = 0.78, lexicalWeight = 0.10, timeCue = false } = {}) {
  const vecs = await embed.embedTexts([String(text || '')], { url: embedUrl, timeoutMs: 1500 });
  const qv = vecs && vecs[0];
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !sess.items.length) return [];
  const at = Number(asOf) || 0;
  const alive = at
    ? sess.items.filter((x) => validAt(x, at))
    : sess.items.filter((x) => (x.state || 'active') === 'active');
  if (!alive.length) return [];
  const now = at || Date.now();
  const timeWindow = timeCue ? timeWindowOf(text, now) : null;
  const scored = alive.map((x) => scoreItem({ ...x, _session: key }, { query: text, key, qv, now, context, mode, ignoreSource, ignorePenalty, relaxLegacy, relaxKw, lexicalWeight, timeWindow }))
    .sort((a, b) => b.score - a.score);
  const best = scored.length ? scored[0].score : 0;
  const floor = qv ? minScore : Math.min(minScore, 0.15);
  const cutoff = Math.max(floor, best * Number(cutoffFactor));
  const hit = [];
  let dirty = false;
  for (const x of scored) {
    if (x.score < cutoff || hit.length >= topK) break;
    if (hit.some((p) => nearDuplicate(p.text, x.text))) {
      if (!at) { bumpPenalty(data, x, 0.1); dirty = true; }
      continue;
    }
    hit.push(x);
    if (!at) { bumpPenalty(data, x, -0.05); touchUsed(data, x); dirty = true; }
  }
  if (dirty) save(data);
  if (!at) logRetrievalShadow(key, text, hit, shadowMmr(scored, topK));
  return hit;
}

/** 同 blockFor，但把命中的条目一起返回（观测用） */
async function blockForWithItems(key, text, { topK = 4, embedUrl } = {}) {
  const items = await search(key, text, { topK, embedUrl });
  const body = items.length ? '\n\n【你记得的事】（相关优先）\n' + items.map((x) => '- ' + x.text).join('\n') : '';
  return { text: body, items };
}

async function blockFor(key, text, { topK = 4, embedUrl } = {}) {
  const items = await search(key, text, { topK, embedUrl });
  if (!items.length) return '';
  return '\n\n【你记得的事】（相关优先）\n' + items.map((x) => '- ' + x.text).join('\n');
}

// ---- 管理接口 ----

function listFacts(key, { includeAll = false, readOnly = false } = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return [];
  if (!readOnly && ensureSchema(sess, key)) save(data);
  return sess.items
    .map((it, i) => ({ index: i, ...it }))
    .filter((it) => includeAll || it.state === 'active');
}

function findByRef(sess, ref) {
  const n = Number(ref);
  if (Number.isInteger(n) && n >= 0 && n < sess.items.length && String(ref).trim() !== '') {
    return { index: n, item: sess.items[n] };
  }
  const byId = sess.items.findIndex((x) => x.id === String(ref).trim());
  return byId >= 0 ? { index: byId, item: sess.items[byId] } : null;
}

/** 给历史 deleted fact 回填 tombstone；只写 tombstones，不改 memories。 */
function backfillTombstones({ by = 'master' } = {}) {
  const data = load();
  let n = 0;
  for (const [scope, sess] of Object.entries(data.sessions || {})) {
    for (const it of sess.items || []) {
      if ((it.state || 'active') !== 'deleted' || !it.text) continue;
      tombstones.add(it.text, { scope, by });
      n += 1;
    }
  }
  return n;
}

const DELETE_WINDOW_MS = 7 * 24 * 3600 * 1000;

function scrubItem(item) {
  if (!item) return;
  const text = String(item.text || '');
  if (text) item.textHash = ledger.hash(text);
  item.redactedText = true;
  item.text = '';
  item.vector = null;
  item.quote = '';
  item.msgIds = [];
  item.episodeId = '';
  item.episode = null;
  item.context = null;
  item.affect = null;
  if (item.origin) item.origin.speakerName = '';
  item.purgedAt = Date.now();
  item.purgeAt = 0;
}

function deleteFact(data, key, item, { by = 'member', hard = false } = {}) {
  if (!item || item.redactedText || item.purgedAt) return null;
  const removal = item.text;
  const ledgerRows = [];
  if (!ledger.transition(item, { state: 'deleted', scope: key, reason: hard ? 'hard-delete' : 'user',
    op: hard ? 'hard-delete' : 'delete' }, ledgerRows)) throw new Error('delete ledger unavailable');
  if (hard) scrubItem(item);
  else {
    item.deletedAt = Date.now();
    item.purgeAt = item.deletedAt + DELETE_WINDOW_MS;
  }
  data.updatedAt = Date.now();
  memoryWrite.commit(path.dirname(FILE), { scope: key, data, ledgerRows, removal, by });
  return item;
}

function removeAt(key, ref, options) {
  const data = memoryWrite.readFacts(path.dirname(FILE));
  const sess = data.sessions[key];
  if (!sess?.items) return null;
  return deleteFact(data, key, findByRef(sess, ref)?.item, options);
}

function removeByText(key, needle, options) {
  const n = String(needle || '').trim();
  if (!n) return null;
  const data = memoryWrite.readFacts(path.dirname(FILE));
  const item = data.sessions[key]?.items.find(x => x.state === 'active' && String(x.text || '').includes(n));
  return deleteFact(data, key, item, options);
}

/** 7 天窗口到期后硬删正文/vector；ledger 只留 hash。 */
function purgeExpiredDeletes({ now = Date.now() } = {}) {
  const data = memoryWrite.readFacts(path.dirname(FILE));
  const ledgerRows = [];
  let n = 0;
  for (const [key, sess] of Object.entries(data.sessions || {})) {
    for (const it of sess.items || []) {
      if ((it.state || 'active') !== 'deleted' || it.redactedText) continue;
      if (!it.purgeAt || Number(it.purgeAt) > now) continue;
      if (!ledger.transition(it, { state: 'deleted', scope: key, reason: 'retention-expired', op: 'purge' }, ledgerRows)) throw new Error('purge ledger unavailable');
      scrubItem(it);
      n += 1;
    }
  }
  if (n) { data.updatedAt = Date.now(); memoryWrite.commit(path.dirname(FILE), { data, ledgerRows }); }
  return n;
}

/** 恢复被删/被取代的条目 */
function restore(key, ref) {
  const data = memoryWrite.readFacts(path.dirname(FILE));
  const ledgerRows = [];
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return null;
  const hit = findByRef(sess, ref);
  if (!hit) return null;
  if (hit.item.redactedText) return null;
  if (!ledger.transition(hit.item, { state: 'active', scope: key, reason: 'restore', op: 'restore' }, ledgerRows)) throw new Error('restore ledger unavailable');
  hit.item.deletedAt = 0;
  hit.item.purgeAt = 0;
  delete hit.item.linkedTo;
  data.updatedAt = Date.now();
  memoryWrite.commit(path.dirname(FILE), { scope: key, data, ledgerRows, restored: hit.item });
  return hit.item;
}

/** 一条事实的完整档案 */
function detail(key, ref) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return null;
  if (ensureSchema(sess, key)) save(data);
  const hit = findByRef(sess, ref);
  if (!hit) return null;
  return { index: hit.index, ...hit.item };
}

function updateFactById(key, id, patch = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return null;
  const it = sess.items.find((x) => x.id === id && (x.state || 'active') === 'active');
  if (!it) return null;
  if (patch.text !== undefined) {
    const t = String(patch.text || '').trim();
    if (t.length < 4) return null;
    it.text = t;
    it.subject = subjectOf(t);
    it.vector = null;
  }
  if (patch.subjectId !== undefined) it.subjectId = String(patch.subjectId || '');
  if (patch.audience !== undefined && ['self', 'owner', 'scope'].includes(String(patch.audience))) it.audience = String(patch.audience);
  if (patch.about !== undefined && ['user', 'her', 'relation', 'other'].includes(String(patch.about))) it.about = String(patch.about);
  it.ts = Date.now();
  it.confidence = Math.max(Number(it.confidence) || 0.5, 0.7);
  data.updatedAt = Date.now();
  save(data);
  ledger.append({ op: 'update', scope: key, factId: it.id, text: it.text, reason: 'console-edit' });
  return it;
}

/** 清理：非 active 的旧条目，超过保留天数或条数就物理删 */
function pruneSuperseded(key, keep = 50, maxAgeDays = 30) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return 0;
  const now = Date.now();
  const dead = sess.items.filter((x) => x.state && x.state !== 'active'
    && !(x.state === 'deleted' && Number(x.purgeAt) > now));
  const tooOld = dead.filter((x) => now - Number(x.stateAt || x.ts || 0) > maxAgeDays * DAY);
  const remaining = dead.filter((x) => !tooOld.includes(x));
  const overflow = remaining.length > keep ? remaining.slice(0, remaining.length - keep) : [];
  const drop = new Set([...tooOld, ...overflow]);
  if (!drop.size) return 0;
  sess.items = sess.items.filter((x) => !drop.has(x));
  data.updatedAt = Date.now();
  save(data);
  return drop.size;
}

function dedupeSession(key, { threshold = 0.8 } = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return { marked: 0, skipped: 0, before: 0, after: 0 };
  if (ensureSchema(sess, key)) save(data);
  const items = sess.items;
  const before = items.length;
  let marked = 0;
  let skipped = 0;
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].state !== 'active') continue;
    for (let j = i + 1; j < items.length; j += 1) {
      if (items[j].state !== 'active') continue;
      const a = String(items[i].text || '');
      const b = String(items[j].text || '');
      if (!a || !b) continue;
      if (mergeBlock(items[i], items[j])) continue;
      const v = mergeVerdict(a, b, threshold);
      if (!v.ok) {
        if (v.why !== 'weak' && Math.min(v.ab, v.ba) >= 0.55) {
          skipped += 1;
          mergeLog(key, '跳过合并(' + v.why + ')：' + a.slice(0, 30) + ' ｜ ' + b.slice(0, 30));
        }
        continue;
      }
      const keepJ = (b.length > a.length) || (b.length === a.length && Number(items[j].ts || 0) >= Number(items[i].ts || 0));
      const olderIdx = keepJ ? i : j;
      const newerIdx = keepJ ? j : i;
      if (items[olderIdx].state === 'active') {
        if (!ledger.transition(items[olderIdx], { state: 'merged', scope: key, reason: 'dedupe:' + v.why, op: 'dedupe', invalidatedBy: items[newerIdx].id })) continue;
        items[olderIdx].linkedTo = items[newerIdx].id;
        marked += 1;
        mergeLog(key, '合并(' + v.why + ')：' + items[olderIdx].text.slice(0, 40) + ' → ' + items[newerIdx].text.slice(0, 40));
        if (olderIdx === i) break;
      }
    }
  }
  if (marked) { data.updatedAt = Date.now(); save(data); }
  return { marked, skipped, before, after: items.length };
}

/** 模型仲裁：标为被新说法取代 */
function markObsolete(key, texts, linkedTo = '') {
  const list = (texts || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (!list.length) return 0;
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return 0;
  if (ensureSchema(sess, key)) save(data);
  let n = 0;
  for (const it of sess.items) {
    if (it.state !== 'active') continue;
    if (list.some((t) => String(it.text || '').includes(t) || t.includes(String(it.text || '')))) {
      ledger.transition(it, { state: 'superseded', scope: key, reason: 'arbiter', op: 'arbiter', invalidatedBy: linkedTo || '' });
      if (linkedTo) it.linkedTo = linkedTo;
      n += 1;
    }
  }
  if (n) { data.updatedAt = Date.now(); save(data); }
  return n;
}

function markUsed(key, texts) {
  const list = (texts || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (!list.length) return 0;
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return 0;
  let n = 0;
  for (const it of sess.items) {
    if (list.includes(String(it.text || ''))) {
      it.lastUsedAt = Date.now();
      it.useCount = Number(it.useCount || 0) + 1;
      n += 1;
    }
  }
  if (n) { data.updatedAt = Date.now(); save(data); }
  return n;
}

/** 跨会话标记"被用到"（用于全局检索的衰减锚点） */
function markUsedGlobal(texts) {
  const list = (texts || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (!list.length) return 0;
  const data = load();
  let n = 0;
  for (const sess of Object.values(data.sessions || {})) {
    for (const it of sess.items || []) {
      if (list.includes(String(it.text || ''))) {
        it.lastUsedAt = Date.now();
        it.useCount = Number(it.useCount || 0) + 1;
        n += 1;
      }
    }
  }
  if (n) { data.updatedAt = Date.now(); save(data); }
  return n;
}

function stats(key) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return { count: 0, active: 0, superseded: 0, merged: 0, deleted: 0 };
  const by = (st) => sess.items.filter((x) => (x.state || 'active') === st).length;
  return { count: sess.items.length, active: by('active'), superseded: by('superseded'), merged: by('merged'), deleted: by('deleted') };
}

/** 观众过滤：self 全部可看；owner 仅主人私聊/主 GUI；其余仅本 scope。 */
function audienceAllows(item, key, chatType, isMaster, isOwnerScope) {
  const o = item.origin || {};
  const audience = String(item.audience || '');
  if (audience === 'self') return true;
  if (audience === 'owner') return chatType === 'private' && (isMaster === true || isOwnerScope === true);
  if (o.session === key) return true;
  if (chatType === 'private' && isMaster) return true;
  return false;
}

/** 审核通过后，把候选成员关联的 fact 重绑到 canonical identity；不改 audience。 */
function rebindIdentity({ keys = [], target = 'owner' } = {}) {
  const wanted = new Set((keys || []).map(String).filter(Boolean));
  if (!wanted.size || !target) return 0;
  const data = load();
  let n = 0;
  for (const [skey, sess] of Object.entries(data.sessions || {})) {
    for (const it of sess.items || []) {
      if (!it || (it.state || 'active') !== 'active') continue;
      const sid = String(it.subjectId || '');
      const origin = String((it.origin || {}).session || '');
      if (['owner', 'whale', 'relationship:owner'].includes(sid)) continue;
      if (!wanted.has(sid) && !wanted.has(origin)) continue;
      it.subjectId = target;
      it.identityBoundAt = Date.now();
      ledger.append({ op: 'rebind', scope: skey, factId: it.id, subjectId: target, reason: 'identity-rebind' });
      n += 1;
    }
  }
  if (n) save(data);
  return n;
}

// Pure ranking shared with offline replay. Callers must filter visibility first.
function rankAudiencePool(pool, { text, key, qv, now, context, topK }) {
  if (!pool.length) return { scored: [], hit: [], duplicates: [] };
  const scored = pool.map((x) => scoreItem(x, { query: text, key, qv, now, context }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0].score;
  const cutoff = Math.max(qv ? 0.35 : 0.15, best * 0.78);
  const hit = [];
  const duplicates = [];
  for (const x of scored) {
    if (x.score < cutoff || hit.length >= topK) break;
    if (hit.some((p) => nearDuplicate(p.text, x.text))) {
      duplicates.push(x);
      continue;
    }
    hit.push(x);
  }
  return { scored, hit, duplicates };
}

/** 跨会话检索：同一主体，但按观众过滤披露范围 */
async function blockForAudience(key, text, { topK = 4, embedUrl, isMaster = false, isOwnerScope = false, labelOf = null, context = null, poolOnly = false, asOf = 0 } = {}) {
  const chatType = String(key).split(':')[1] === 'g' ? 'group' : 'private';
  const at = Number(asOf) || 0;
  const vecs = poolOnly ? null : await embed.embedTexts([String(text || '')], { url: embedUrl, timeoutMs: 1500 });
  const qv = vecs && vecs[0];
  const data = load();
  const pool = [];
  for (const [skey, sess] of Object.entries(data.sessions || {})) {
    for (const it of sess.items || []) {
      if (at ? !validAt(it, at) : (it.state || 'active') !== 'active') continue;
      if (!audienceAllows(it, key, chatType, isMaster, isOwnerScope)) continue;
      pool.push({ ...it, _session: skey });
    }
  }
  if (!pool.length) return { text: '', items: [] };
  if (poolOnly) return { text: '', items: pool };
  const now = at || Date.now();
  const { hit, duplicates, scored } = rankAudiencePool(pool, { text, key, qv, now, context, topK });
  if (!at && (hit.length || duplicates.length)) {
    for (const x of duplicates) bumpPenalty(data, x, 0.1);
    for (const x of hit) { bumpPenalty(data, x, -0.05); touchUsed(data, x); }
    save(data);
  }
  if (!at) logRetrievalShadow(key, text, hit, shadowMmr(scored, topK));
  const label = (it) => {
    const o = it.origin || {};
    if (o.session === key) return '';
    if (labelOf) {
      try { const v = labelOf(o.session); if (v) return '来自「' + v + '」：'; } catch { /* ignore */ }
    }
    return '来自另一个会话：';
  };
  const meta = (it) => {
    const bits = [];
    const d = new Date(Number(it.ts) || Date.now());
    bits.push((d.getMonth() + 1) + '-' + d.getDate());
    const conf = Number(it.confidence);
    if (Number.isFinite(conf) && conf < 0.65) bits.push('置信' + conf.toFixed(1));
    return '（' + bits.join('·') + '）';
  };
  const body = hit.length
    ? '\n\n【你记得的事】（相关优先）\n' + hit.map((it) => '- ' + label(it) + it.text + meta(it)).join('\n')
    : '';
  return { text: body, items: hit };
}

function consolidate(key, { simThreshold = 0.55, staleDays = 180, minImportance = 0.25, numberRule = true } = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return { merged: 0, pruned: 0, kept: 0 };
  const active = sess.items.filter((x) => (x.state || 'active') === 'active' && x.text);
  const sim = (a, b) => {
    const ab = keywordScore(a, b);
    const ba = keywordScore(b, a);
    if (ab >= simThreshold && ba >= simThreshold) return true;
    // 同主体 + 同数值组合：即使措辞差异大也视为同一件事
    const sa = subjectOf(a);
    const sb = subjectOf(b);
    if (numberRule && sa && sa === sb) {
      const na = numsOf(a);
      const nb = numsOf(b);
      if (na && nb) {
        const A = new Set(na.split(','));
        const B = new Set(nb.split(','));
        let inter = 0;
        for (const t of A) if (B.has(t)) inter += 1;
        if (inter >= 2) return true;
      }
    }
    return false;
  };
  const kept = [];
  let merged = 0;
  for (const x of [...active].sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0))) {
    const dup = kept.find((k) => !mergeBlock(k, x) && sim(k.text, x.text));
    if (dup) {
      shadow('would_consolidate', {
        scope: key, oldText: x.text, newText: dup.text, action: 'state-superseded',
      });
      if (!ledger.transition(x, { state: 'superseded', scope: key, reason: 'consolidation', op: 'consolidate', invalidatedBy: dup.id })) {
        kept.push(x);
        continue;
      }
      x.mergedInto = dup.id;
      merged += 1;
      continue;
    }
    kept.push(x);
  }
  const now = Date.now();
  let pruned = 0;
  for (const x of kept) {
    const ageDays = (now - Number(x.lastUsedAt || x.ts || now)) / DAY;
    if (ageDays > staleDays && Number(x.importance || 0.5) < minImportance && Number(x.useCount || 0) === 0) {
      ledger.transition(x, { state: 'deleted', scope: key, reason: 'stale', op: 'prune' });
      pruned += 1;
    }
  }
  if (merged || pruned) {
    data.updatedAt = now;
    save(data);
  }
  return { merged, pruned, kept: kept.length - pruned };
}

function timeline(key, { limit = 10 } = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return [];
  return sess.items
    .filter((x) => (x.state || 'active') === 'active')
    .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
    .slice(0, limit)
    .map((x) => ({
      ...x,
      when: new Date(Number(x.ts) || 0).toISOString(),
      where: (x.episode && x.episode.session) || '',
    }));
}

/** 适应性遗忘：按检索价值淘汰长期低价值事实 */
function applyForgetting(key, { now = Date.now(), minAgeDays = 60, threshold = 0.2 } = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return 0;
  let n = 0;
  for (const it of sess.items) {
    if ((it.state || 'active') !== 'active' || !it.text) continue;
    const ageDays = (now - Number(it.ts || now)) / DAY;
    if (ageDays <= minAgeDays) continue;
    const recency = Math.exp(-ageDays / 60);
    const useVal = Math.min(1, (Number(it.useCount) || 0) / 5);
    const value = 0.6 * (Number(it.importance) || 0.5) + 0.3 * useVal + 0.1 * recency;
    if (value < threshold) {
      ledger.transition(it, { state: 'deleted', scope: key, reason: 'forgotten', op: 'forget' });
      n += 1;
    }
  }
  if (n) { data.updatedAt = now; save(data); }
  return n;
}

function salientForReplay(key, { limit = 5, minImportance = 0.65 } = {}) {
  const data = load();
  const sess = data.sessions[key];
  if (!sess || !Array.isArray(sess.items)) return [];
  const now = Date.now();
  return sess.items
    .filter((x) => (x.state || 'active') === 'active' && x.text && Number(x.importance || 0) >= minImportance)
    .map((x) => {
      const ageDays = Math.max(0, (now - Number(x.ts || now)) / DAY);
      const freshness = Math.exp(-ageDays / 30);
      const bonus = (Number(x.replayCount) || 0) === 0 ? 0.1 : 0; // 优先重放还没重放过的
      return { ...x, _score: Number(x.importance || 0) * (0.7 + 0.3 * freshness) + bonus };
    })
    .sort((a, b) => b._score - a._score)
    .slice(0, limit);
}

/** 重放强化：小幅提升重要性并记录次数（上限 1） */
function reinforce(ids, { factor = 1.03, now = Date.now() } = {}) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!list.length) return 0;
  const set = new Set(list.map(String));
  const data = load();
  let n = 0;
  for (const s of Object.values(data.sessions || {})) {
    for (const it of s.items || []) {
      if (!set.has(String(it.id)) || (it.state || 'active') !== 'active' || it.redactedText || it.purgedAt) continue;
      it.importance = Math.min(1, (Number(it.importance) || 0.5) * factor);
      it.replayCount = (Number(it.replayCount) || 0) + 1;
      it.lastReplayAt = now;
      n += 1;
    }
  }
  if (n) { data.updatedAt = now; save(data); }
  return n;
}

function backfillTemporal() {
  const data = load();
  let n = 0;
  for (const [key, sess] of Object.entries(data.sessions || {})) {
    const before = (sess.items || []).filter((x) => x && x.validFrom === undefined).length;
    ensureSchema(sess, key);
    n += before;
  }
  if (n) { data.updatedAt = Date.now(); save(data); }
  return n;
}

module.exports = {
  validAt, blockForAudience, markUsedGlobal,
  audienceAllows, timeMatchOf, rankAudiencePool, mergeBlock, normText, tokens,
  blockForWithItems,
  addMany, search, blockFor, stats, setDataDir, load, subjectOf, keywordScore, correct, replaceFact,
  listFacts, removeAt, removeByText, restore, purgeExpiredDeletes, DELETE_WINDOW_MS, detail, pruneSuperseded, dedupeSession, markObsolete, markUsed, consolidate, supersedeById, updateTextById, updateFactById, dueForReview, markReviewed, salientForReplay, reinforce, timeline, applyForgetting, sourceStatusOf, backfillSourceStatus, backfillEmbeddings,
  rebindIdentity, backfillTombstones, backfillTemporal, timeWindowOf,
};
