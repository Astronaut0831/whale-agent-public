'use strict';

/**
 * Fact pass：从 episode 抽取长期事件/事实，写入 memories.json。
 * 与 digest 分离：digest 只做摘要，fact 负责长期记忆。
 */

const fs = require('node:fs');
const path = require('node:path');
const memories = require('./memories');
const { readFacts } = require('./memory-write');
const { writeFileAtomic } = require('./atomic-write');
const { evidenceMode } = require('./memory-evidence');
const { readEpisodes } = require('../tools/episode-runtime');
const { bestSpan } = require('./quoteSpan');
const { contextForEpisode } = require('./episode-context');
const { cleanUserText } = require('./clean-user-text');

const STATE_FILE = 'memory-fact-state.json';
const DEFAULT_BATCH = 12;

function readState(dataDir) {
  const state = require('./memory-restore').read(dataDir, STATE_FILE, { byScope: {} });
  if (!state?.byScope || typeof state.byScope !== 'object' || Array.isArray(state.byScope)) throw new Error('invalid fact cursor');
  return state;
}

function saveState(dataDir, state) {
  writeFileAtomic(path.join(dataDir, STATE_FILE), JSON.stringify(state, null, 1));
}

function clip(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function parseFacts(raw, strict = false) {
  const text = String(raw || '').trim();
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) {
    if (strict) throw new Error('invalid extraction');
    return [];
  }
  try {
    const arr = JSON.parse(m[0]);
    if (strict && arr.some(x => typeof x?.fact !== 'string' || clip(x.fact, 80).length < 4
      || !Number.isInteger(x.msg))) throw new Error('invalid fact row');
    return arr.map((x) => ({
      fact: clip(x && x.fact, 80),
      importance: Number(x && x.importance),
      about: ['user', 'her', 'relation', 'other'].includes(String(x && x.about)) ? String(x.about) : 'other',
      subject: ['owner', 'whale', 'relationship', 'group', 'other'].includes(String(x && x.subject)) ? String(x.subject) : '',
      audience: ['self', 'owner', 'scope'].includes(String(x && x.audience)) ? String(x.audience) : '',
      polarity: ['positive', 'negative'].includes(String(x && x.polarity)) ? String(x.polarity) : 'positive',
      modality: ['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain'].includes(String(x && x.modality)) ? String(x.modality) : 'asserted',
      speaker: ['owner', 'whale', 'member', 'unknown'].includes(String(x && x.speaker)) ? String(x.speaker) : 'unknown',
      sensitivity: ['normal', 'private', 'secret', 'third_party', 'explicit_no'].includes(String(x && x.sensitivity)) ? String(x.sensitivity) : '',
      kind: clip(x && x.kind, 24) || 'fact',
      msg: Number(x && x.msg) || 0,
      affect: (() => {
        const a = x && x.affect;
        if (!a || typeof a !== 'object') return null;
        const valence = Number(a.valence);
        const arousal = Number(a.arousal);
        const selfRelevance = Number(a.selfRelevance);
        if (!Number.isFinite(valence) && !Number.isFinite(arousal) && !Number.isFinite(selfRelevance)) return null;
        return {
          valence: Number.isFinite(valence) ? Math.max(-1, Math.min(1, valence)) : 0,
          arousal: Number.isFinite(arousal) ? Math.max(0, Math.min(1, arousal)) : 0,
          selfRelevance: Number.isFinite(selfRelevance) ? Math.max(0, Math.min(1, selfRelevance)) : 0,
        };
      })(),
    })).filter((x) => x.fact.length >= 4);
  } catch {
    if (strict) throw new Error('invalid extraction');
    return [];
  }
}

const EXTRACT_SYSTEM = [
  '你是长期事件记忆抽取器。输入的是一段聊天 episode。',
  '只抽取以后仍值得记住的事实/事件，不要写寒暄、天气、重复玩笑或短期状态。',
  '重点：人物关系、承诺、请客/礼物、称呼、偏好、重要经历、边界。',
  '不要抽取开发流程、测试/验收规则、文档/提交要求、工具操作或架构讨论；这些是项目规则，不是鲸鲸的个人事实。',
  '每条只讲一件事，不超过 50 字；必须能在输入里找到依据，不要编造。',
  'importance：9~10=关系定性/承诺/请客礼物；6~8=稳定偏好/重要经历；3~5=一般事件；1~2=闲聊。',
  'about：user=关于对方，her=关于你自己，relation=关系，other=其他人。',
  'subject：owner=主人，whale=你自己，relationship=两人关系，group=本群，other=其他人。',
  'audience：self=所有聊天可见；owner=主人私聊/主GUI可见；scope=只当前聊天。',
  'polarity：positive=肯定；negative=否定。modality：asserted=本人陈述，quoted=转述，hypothetical=假设，joking=玩笑，uncertain=不确定。',
  'speaker：owner=主人说的，whale=你自己说的，member=群友/他人说的，unknown=无法确认。',
  'sensitivity：normal=普通；private=私人但可转述；secret=秘密；third_party=第三方隐私；explicit_no=明确禁止外传。',
  '只把长期稳定、以后还会用到的核心事实标 subject=owner/whale/relationship；群内临时/第三人用 group/other + scope。',
  '群聊里来源不确定的内容不得标 owner；宁可 scope。',
  'msg 必须填写事实来源的消息编号。speaker 指实际说话的一方，转述他人时用 quoted。不要把她说的话当作用户自述。',
  '临时情绪和一时的喜好不代表稳定偏好。计划、已经完成和取消分别记录。没有值得记忆的事实返回 []。',
  'kind：gift / promise / relation / preference / event / boundary / fact。',
  '输出 JSON 数组，不要解释，字段示例：',
  '[{"fact":"一句能在输入中找到依据的事实","importance":9,"about":"relation","subject":"relationship","audience":"owner","polarity":"positive","modality":"asserted","speaker":"owner","sensitivity":"normal","kind":"gift","msg":1,"affect":{"valence":-1,"arousal":0.8,"selfRelevance":0.7}}]',
  'affect 可选：valence=-1~1，arousal=0~1，selfRelevance=0~1；不确定就省略。',
].join('\n');

function formatBatch(batch, offset) {
  return batch.map((e, i) => {
    const n = offset + i + 1;
    const when = new Date(Number(e.ts) || 0).toISOString();
    return `[${n}] ${when}\n用户：${clip(cleanUserText(e.user), 700)}\n她：${clip(e.assistant, 300)}`;
  }).join('\n\n');
}

async function extractBatch(llm, batch, offset) {
  const reply = await llm.complete({
    system: EXTRACT_SYSTEM,
    turns: [{ role: 'user', content: formatBatch(batch, offset) }],
    maxTokens: 3000,
    skipGovernor: true,
  });
  const parsed = parseFacts(reply, true);
  if (!parsed.length && !/^\s*(?:```(?:json)?\s*)?\[\s*\](?:\s*```)?\s*$/i.test(String(reply))) throw new Error('invalid extraction');
  return parsed.map(f => {
    const msg = f.msg - offset;
    if (!Number.isInteger(msg) || msg < 1 || msg > batch.length) throw new Error('invalid source message');
    return { ...f, msg };
  });
}

function isRetryableFactError(error) {
  const s = String((error && (error.message || error.code)) || error || '');
  return /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|socket hang up|fetch failed|network|timeout|429|5\d\d/i.test(s);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function extractBatchWithRetry(llm, batch, offset, {
  maxAttempts = 4, retryBaseMs = 500,
} = {}) {
  let lastError = null;
  let attempts = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      attempts++;
      const facts = await extractBatch(llm, batch, offset);
      return { facts, attempts: attempt + 1 };
    } catch (error) {
      lastError = error;
      // Back off only for transport/timeout/rate-limit failures. A permanent
      // parse/auth failure should not burn four retries.
      if (!isRetryableFactError(error)) break;
    }
    if (attempt + 1 < maxAttempts) {
      const jitter = retryBaseMs > 5 ? Math.floor(Math.random() * retryBaseMs * 0.25) : 0;
      await sleep(Math.min(8000, retryBaseMs * (2 ** attempt)) + jitter);
    }
  }
  return { facts: [], attempts, error: lastError };
}

async function writeFacts({ dataDir, scope, facts, batch, embedUrl, isOwnerScope = null, config = {} }) {
  if (!facts.length) return { added: 0, merged: 0 };
  memories.setDataDir(dataDir);
  const isGroupScope = String(scope).includes(':g:');
  const ownerScope = !isGroupScope && (scope === 'gui:whale' || Boolean(isOwnerScope && isOwnerScope(scope)));
  const existing = readFacts(dataDir).sessions[scope]?.items || [];
  const identity = (text, episode, speaker, modality, subject) =>
    JSON.stringify([memories.normText(text), episode, speaker, modality, subject]);
  const known = new Set(existing.filter(f => (f.state || 'active') === 'active')
    .map(f => identity(f.text, f.episodeId, f.speaker, f.modality, f.subjectId)));
  facts = facts.filter(f => {
    const ep = batch[f.msg - 1];
    if (!ep || ep.scope !== scope) throw new Error('invalid evidence scope');
    if (f.speaker === 'owner' && !ownerScope) f.speaker = 'unknown';
    const source = f.speaker === 'whale' ? String(ep.assistant || '').trim() : cleanUserText(ep.user);
    if (!source) throw new Error('missing evidence side');
    f.modality = evidenceMode(source, f.modality);
    const subject = ownerScope && f.subject ? f.subject : f.about === 'her' ? 'whale'
      : ownerScope && f.about === 'user' ? 'owner' : ownerScope && f.about === 'relation' ? 'relationship'
        : isGroupScope ? 'group' : 'other';
    f.resolvedSubject = subject;
    const key = identity(f.fact, ep.id, f.speaker, f.modality, subject);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
  if (!facts.length) return { added: 0, merged: 0 };
  const texts = facts.map((f) => f.fact);
  const importances = facts.map((f) => Math.max(0, Math.min(1, Number(f.importance) / 10 || 0.5)));
  const provenances = facts.map((f) => {
    const ep = batch[f.msg - 1];
    return {
      from: String(ep.id || ''),
      to: String(ep.id || ''),
      fromTs: Number(ep.ts) || 0,
      toTs: Number(ep.ts) || 0,
      count: 1,
      kind: 'fact-pass',
      confidence: 0.8,
      speaker: 'fact-pass',
      factKind: f.kind,
    };
  });
  const evidences = facts.map((f) => {
    const ep = batch[f.msg - 1];
    const epUser = f.speaker === 'whale' ? String(ep.assistant || '').trim() : cleanUserText(ep.user);
    const span = bestSpan(f.fact, epUser);
    const quote = span.text || clip(epUser, 240);
    const quoteVerified = Boolean(span.text && span.score > 0);
    const ids = ep.id ? [String(ep.id)] : [];
    return {
      quote,
      eventAt: Number(ep.ts) || 0,
      evidenceSide: f.speaker === 'whale' ? 'assistant' : 'user',
      quoteSpan: span.text ? { start: span.start, end: span.end } : null,
      msgIds: ids,
      confidence: 0.8,
      about: f.about,
      episodeId: ids[0] || '',
      sourceStatus: quote && ids.length ? 'complete' : 'partial',
      quoteVerified,
    };
  });
  const contexts = facts.map(f => contextForEpisode(batch[f.msg - 1]));
  const subjects = facts.map(f => f.resolvedSubject);
  const polarities = facts.map((f) => f.polarity || 'positive');
  const modalities = facts.map((f) => f.modality || 'asserted');
  const speakers = facts.map((f) => f.speaker || 'unknown');
  const sensitivities = facts.map((f) => f.sensitivity || '');
  const audiences = facts.map((f) => {
    if (isGroupScope) return 'scope';
    if (f.about === 'her') return 'self';
    if (ownerScope && f.audience) return f.audience;
    if (f.about === 'user' || f.about === 'relation') return 'owner';
    return 'scope';
  });
  const wrote = await memories.addMany(scope, texts, {
    embedUrl,
    source: 'fact-pass',
    importances,
    provenances,
    evidences,
    affects: facts.map((f) => f.affect || null),
    contexts,
    subjects,
    audiences,
    polarities,
    modalities,
    speakers,
    sensitivities,
  });
  return wrote;
}

/**
 * 从 episode 抽取 fact。
 * selectedEpisodes 非空时做定向回填；否则按 cursor 处理 pending。
 */
const activePasses = new Set();

async function runFactPass(options = {}) {
  const dir = path.resolve(options.dataDir || '.');
  const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
  if (activePasses.has(key)) return { busy: true, scopes: [], facts: 0, added: 0, merged: 0 };
  activePasses.add(key);
  try {
    return await extractPending(options);
  } finally {
    activePasses.delete(key);
  }
}

async function extractPending({
  dataDir,
  llm,
  config = {},
  embedUrl = '',
  selectedEpisodes = null,
  scopes = null,
  batchSize = DEFAULT_BATCH,
  maxBatches = Infinity,
  updateCursor = false,
  isOwnerScope = null,
  maxAttempts = Number((config.memory || {}).factMaxAttempts) || 4,
  retryBaseMs = Number((config.memory || {}).factRetryBaseMs) || 500,
} = {}) {
  if (!llm || llm.isMock) return { scopes: [], facts: 0, added: 0, merged: 0 };
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error('invalid batch size');
  const episodes = selectedEpisodes || readEpisodes(path.join(dataDir, 'memory-episodes.jsonl'));
  const state = readState(dataDir);
  const byScope = new Map();
  for (const e of episodes) {
    if (!e || !e.scope || (!e.user && !e.assistant)) continue;
    if (e.episodeOnly || e.extractionStatus === 'skipped') continue;
    if (scopes && !scopes.includes(e.scope)) continue;
    if (!byScope.has(e.scope)) byScope.set(e.scope, []);
    byScope.get(e.scope).push(e);
  }
  const result = { scopes: [], facts: 0, added: 0, merged: 0 };
  let batches = 0;
  // Give untouched scopes a turn even if earlier batches keep failing.
  const lastRun = scope => Math.max(state.byScope[scope]?.lastFailAt || 0, state.byScope[scope]?.lastOkAt || 0);
  for (const [scope, list] of [...byScope].sort(([a], [b]) => lastRun(a) - lastRun(b))) {
    if (batches >= maxBatches) break;
    const entry = state.byScope[scope] || {};
    const cursor = Number(entry.factUpTo) || 0;
    const seen = new Set(entry.factAtIds || []);
    const pending = (selectedEpisodes ? list : list.filter(e => Number(e.ts) > cursor ||
      (Number(e.ts) === cursor && seen.size && !seen.has(e.id)))).sort((a, b) => a.ts - b.ts);
    if (!pending.length) continue;
    let failed = 0;
    for (let i = 0; i < pending.length && batches < maxBatches; i += batchSize) {
      const batch = pending.slice(i, i + batchSize);
      const extracted = await extractBatchWithRetry(llm, batch, i, { maxAttempts, retryBaseMs });
      const facts = extracted.facts;
      if (extracted.error) {
        failed += 1;
        const errorText = String((extracted.error && (extracted.error.message || extracted.error.code)) || 'empty extraction');
        state.byScope[scope] = {
          ...state.byScope[scope],
          factUpTo: state.byScope[scope]?.factUpTo || cursor,
          lastError: errorText.slice(0, 160),
          lastFailAt: Date.now(),
          failedBatches: Number(entry.failedBatches || 0) + 1,
        };
        if (updateCursor) saveState(dataDir, state);
        console.error('[fact-pass] extract failed after ' + extracted.attempts + ' attempts: ' + errorText);
        batches += 1;
        break;
      }
      const wrote = await writeFacts({ dataDir, scope, facts, batch, embedUrl, isOwnerScope, config });
      result.facts += facts.length;
      result.added += wrote.added || 0;
      result.merged += wrote.merged || 0;
      if (updateCursor) {
        const last = batch[batch.length - 1];
        const previous = state.byScope[scope] || {};
        const until = Math.max(Number(previous.factUpTo) || 0, Number(last.ts) || 0);
        const ids = Number(previous.factUpTo) === until ? previous.factAtIds || [] : [];
        state.byScope[scope] = {
          ...entry,
          factUpTo: until,
          factAtIds: [...new Set([...ids, ...batch.filter(e => Number(e.ts) === until).map(e => e.id)])],
          factAt: Date.now(),
          lastError: '',
          lastOkAt: Date.now(),
        };
        saveState(dataDir, state);
      }
      batches += 1;
      if (batches >= maxBatches) break;
    }
    result.scopes.push({ scope, pending: pending.length, failed, state: state.byScope[scope] || null });
  }
  return result;
}

function initializeFactCursors(dataDir) {
  const episodes = readEpisodes(path.join(dataDir, 'memory-episodes.jsonl'));
  const byScope = new Map();
  for (const e of episodes) {
    if (!e || !e.scope || (!e.user && !e.assistant)) continue;
    const ts = Number(e.ts) || 0;
    if (!byScope.has(e.scope) || ts > byScope.get(e.scope)) byScope.set(e.scope, ts);
  }
  const state = readState(dataDir);
  let changed = false;
  for (const [scope, latest] of byScope) {
    const entry = state.byScope[scope] || {};
    // A failed first batch owns a zero cursor. Restart must retry it.
    if (entry.factUpTo != null || entry.lastFailAt) continue;
    state.byScope[scope] = { factUpTo: latest, factAt: Date.now(), initialized: true };
    changed = true;
  }
  if (changed) saveState(dataDir, state);
  return state;
}

module.exports = { runFactPass, initializeFactCursors, parseFacts, EXTRACT_SYSTEM };
