/**
 * 终态上下文边界：规矩/自省属于系统提示，记忆由 memory_recall 工具按需召回。
 * headless 用 env 传入；GUI 只给 targetSessionId 注入，不污染其它会话。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { resolveTarget, resolveMemoryToken } from '../lib/runtime.js';
import { resolveScope as resolveSharedScope } from '../lib/scope.js';
import { getSessionKind } from '../lib/session-kinds.js';
import { selfFactsBlock } from '../lib/self-memory.js';
import { prefsBlock, selfnoteBlock } from '../lib/context-data.js';
import { textOf, isInjectedContext } from '../whale-memory-core/index.js';
import identityModule from '../../src/identity.js';

const require = createRequire(import.meta.url);
const { parseAdapterContext } = require('../../src/episode-context');

export const name = 'whale-system-context';
export const inject = ['systemPrompt', 'agents'];

const dataDir = process.env.WHALE_DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const correctionsFile = path.join(dataDir, 'memory-corrections.json');
const digestFile = path.join(dataDir, 'memory-digest-state.json');
const promptContextDir = path.join(dataDir, 'prompt-context');

function consumeTransport(sid, { dir = promptContextDir, maxAgeMs = 5 * 60 * 1000 } = {}) {
  try {
    const safe = crypto.createHash('sha1').update(String(sid || '')).digest('hex');
    const file = path.join(dir, safe + '.json');
    const row = JSON.parse(fs.readFileSync(file, 'utf8'));
    try { fs.unlinkSync(file); } catch { /* consume best effort */ }
    if (!row || !row.text) return '';
    if (Number(row.at) && Date.now() - Number(row.at) > maxAgeMs) return '';
    return { text: String(row.text), recallQuery: row.recallQuery };
  } catch { return ''; }
}
export function consumePromptContext(sid, options) {
  return consumeTransport(sid, options)?.text || '';
}
const configFile = process.env.WHALE_CONFIG_FILE || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config.json');

function identityBlock() {
  try {
    const whaleCfg = JSON.parse(fs.readFileSync(configFile, 'utf8')) || {};
    const identity = identityModule.loadIdentity(whaleCfg);
    // 静态身份：不传 platform/userId，避免把“当前说话者”写进 session 级 system prompt。
    const age = Number(whaleCfg.persona?.age);
    const profile = Number.isInteger(age) && age > 0 && age < 120
      ? '【当前角色】你是哦鲸鲸，昵称鲸鲸，' + age + '岁。当前角色资料优先于聊天里提到的旧设定。不要根据记忆猜测配置文件、版本数量或检索过程。' : '';
    return [identityModule.identityPrompt(identity, {}), profile].filter(Boolean).join('\n');
  } catch (e) {
    console.error('[whale-context] identity config load failed:', e && e.message);
    return '';
  }
}

export function recentCorrections(file, scope, { now = Date.now(), maxAgeMs = 6 * 3600 * 1000, max = 2 } = {}) {
  try {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')) || [];
    const seen = new Set();
    return rows
      .filter((x) => x && String(x.scope) === String(scope) && String(x.text || '').trim())
      .filter((x) => Number(x.ts) > now - maxAgeMs)
      .filter((x) => { const t = String(x.text).trim(); if (seen.has(t)) return false; seen.add(t); return true; })
      .slice(-max)
      .map((x) => ({ text: String(x.text).trim(), oldText: String(x.oldText || '').trim() }));
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.error('[whale-context] corrections load failed:', e.message);
    return [];
  }
}

export function correctionsBlock(items) {
  const list = (Array.isArray(items) ? items : []).filter(Boolean);
  if (!list.length) return '';
  return '【近期已纠正】旧说法已经作废，不要复用；以新说法为准：\n' + list.map((x) => {
    const text = typeof x === 'string' ? x : String(x.text || '');
    const old = typeof x === 'string' ? '' : String(x.oldText || '');
    return old ? '- 旧：' + old + '\n  新：' + text : '- 新：' + text;
  }).join('\n');
}

export function digestBlock(items, { max = 8, maxChars = 700, exclude = [] } = {}) {
  const seen = new Set();
  const list = [];
  let used = 0;
  for (const item of (Array.isArray(items) ? items : [])) {
    const text = String(item || '').replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) continue;
    if ((exclude || []).some((x) => x && text.includes(String(x)))) continue;
    if (list.length >= max) break;
    if (used + text.length > maxChars) break;
    seen.add(text);
    list.push(text);
    used += text.length;
  }
  if (!list.length) return '';
  return '【长期摘要】以下是已有长期记忆的精准摘要，只用于保持连贯；细节需要时调用 memory_recall：\n' + list.map((x) => '- ' + x).join('\n');
}

export function recentDigest(file, scope, options = {}) {
  if (!scope) return '';
  try {
    const state = JSON.parse(fs.readFileSync(String(file), 'utf8')) || {};
    const entry = state[String(scope)];
    return digestBlock(entry && entry.digest, options);
  } catch {
    return '';
  }
}

function recallSourceLabel(session) {
  const s = String(session || '');
  if (s === 'gui:whale') return '主会话';
  if (s.startsWith('wechat:g:')) return '微信群';
  if (s.startsWith('wechat:u:')) return '微信私聊';
  if (s.startsWith('qq:g:')) return 'QQ群';
  if (s.startsWith('qq:u:')) return 'QQ私聊';
  return '';
}

function recallMeta(item) {
  const bits = [];
  const src = recallSourceLabel(item && item.session);
  if (src) bits.push(src);
  const ts = Number(item && item.ts);
  if (ts > 0) bits.push(new Date(ts).toISOString().slice(5, 10));
  const status = String((item && item.sourceStatus) || '');
  if (status === 'legacy-missing') bits.push('来源缺失');
  else if (status === 'partial' || status === 'agent-unverified') bits.push('来源不完整');
  const conf = Number(item && item.confidence);
  if (Number.isFinite(conf) && conf < 0.65) bits.push('置信' + conf.toFixed(1));
  return bits;
}

export function autoRecallBlock(items, { max = 3, maxChars = 500 } = {}) {
  const seen = new Set();
  const lines = [];
  let used = 0;
  for (const item of (Array.isArray(items) ? items : [])) {
    const text = String((item && item.text) || item || '').replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) continue;
    if (lines.length >= max) break;
    const meta = recallMeta(item);
    const suffix = meta.length ? '（' + meta.join('·') + '）' : '';
    if (used + text.length + suffix.length > maxChars) break;
    seen.add(text);
    lines.push(text + suffix);
    used += text.length + suffix.length;
  }
  if (!lines.length) return '';
  return '【相关长期记忆】（自动召回，仅作参考；不要逐条复述）\n' + lines.map((x) => '- ' + x).join('\n');
}

export async function fetchAutoRecall({ memoryUrl, token = '', scope, query, context = null, isMaster = false, timeoutMs = 800, fetchImpl = fetch, limit = 3 } = {}) {
  try {
    const url = String(memoryUrl || '').replace(/\/+$/, '') + '/recall';
    const r = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
      body: JSON.stringify({ scope, query, limit, isMaster, ...(context ? { context } : {}) }),
      signal: AbortSignal.timeout(Math.max(100, Number(timeoutMs) || 800)),
    });
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data && data.items) ? data.items : [];
  } catch (e) {
    console.error('[system-context] recall failed:', e && e.message);
    return [];
  }
}

// 注入块剥离规则。顺序重要：adapter 会把 cycle marker 放在整个 prompt 最前面，
// 因此 marker 必须先剥掉，后面的【身份绑定】/【群聊连续性】/【图片对应】才可能
// 落到字符串开头重新命中。多遍循环与 src/clean-user-text.js 保持一致。
const RECALL_STRIP_RULES = [
  // cycle control marker：adapter 注入的投递状态，不是用户原话。
  // 与 src/clean-user-text.js 的规则保持一致（schema 见 session-watch.buildCycleControl）。
  /^【cycle 控制】[^\n]*(?:\n+|$)/,
  /^【身份绑定】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /^【群聊连续性】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /^【图片对应[^\n]*】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /（系统提示，不是主人发的消息）[\s\S]*$/,
  /^现在没人说话。[\s\S]*$/,
  /^你自己想主动给主人发一条微信[\s\S]*$/,
  /^\[[^\]]{1,100}\]\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^：:\n]{1,100}[：:]\s*/,
  /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^：:\n]{1,100}[：:]\s*/,
  /^\[[^\]]{1,100}\]\s*/,
];

export function cleanRecallQuery(text) {
  let s = String(text || '').trim();
  // Strip adapter-injected blocks before treating the rest as a recall query.
  // 多遍直到稳定：marker 剥离后可能露出另一层注入块。
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of RECALL_STRIP_RULES) {
      const next = s.replace(re, '').trim();
      if (next !== s) { s = next; changed = true; }
    }
  }
  return s;
}

function lastUserRaw(agent) {
  try {
    const list = agent && agent.session && agent.session.deriveMessages();
    for (let i = (Array.isArray(list) ? list.length : 0) - 1; i >= 0; i -= 1) {
      const message = list[i];
      if (!message || message.role !== 'user') continue;
      const text = textOf(message);
      if (!text || isInjectedContext(text, message)) continue;
      return String(text).trim();
    }
    return '';
  } catch {
    return '';
  }
}

function lastUserText(agent) {
  return cleanRecallQuery(lastUserRaw(agent));
}

export function buildContextText(env = process.env) {
  const prefs = String(env.WHALE_PREFS_BLOCK || '').trim();
  const self = String(env.WHALE_SELFNOTE_BLOCK || '').trim();
  const parts = [];
  if (prefs) parts.push(prefs);
  if (self) parts.push(self);
  parts.push('【记忆使用】需要回忆主人或本会话的长期事实时，调用 memory_recall；不要把记忆内容当作用户本轮原话，也不要逐条复述规矩。');
  return parts.join('\n\n');
}

function legacyContextText(env) {
  let prefs = String(env.WHALE_PREFS_BLOCK || '').trim();
  let self = String(env.WHALE_SELFNOTE_BLOCK || '').trim();
  if (!prefs) prefs = prefsBlock({ max: 12 });
  if (!self) self = selfnoteBlock({ n: 5 });
  return buildContextText({ WHALE_PREFS_BLOCK: prefs, WHALE_SELFNOTE_BLOCK: self });
}

export function projectionDelta(items, { scope = '', isMaster = false } = {}) {
  const before = Array.isArray(items) ? items : [];
  const kept = filterProjectedRecall(before, { scope, isMaster });
  const keptSet = new Set(kept);
  const dropped = before.filter((x) => !keptSet.has(x)).map((x) => ({
    id: x && (x.id || x.factId) || '',
    sensitivity: x && x.sensitivity || '',
    audience: x && x.audience || '',
    origin: x && (x.origin && x.origin.session) || x.originScope || '',
  }));
  return { before: before.length, after: kept.length, dropped };
}

export function appendAutoRecallLog(entry, file = path.join(dataDir, 'auto-recall.log')) {
  try {
    const line = JSON.stringify({ ts: Date.now(), ...entry }) + '\n';
    try {
      if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + '.1');
    } catch { /* file may not exist */ }
    fs.appendFileSync(file, line, 'utf8');
  } catch { /* logging must not block chat */ }
}

function addSection(systemPrompt, text) {
  if (text && systemPrompt && typeof systemPrompt.section === 'function') {
    systemPrompt.section({ name: 'whale-context', order: 110, text });
  }
}

export function filterProjectedRecall(items, { scope = '', isMaster = false } = {}) {
  const hard = new Set(['secret', 'third_party', 'explicit_no']);
  return (Array.isArray(items) ? items : []).filter((it) => {
    if (!it) return false;
    if (hard.has(String(it.sensitivity || ''))) return false;
    if (String(it.audience || '') === 'owner' && !isMaster) return false;
    const origin = String((it.origin && it.origin.session) || it.originScope || '');
    if (origin && scope && origin !== scope && String(it.audience || '') === 'scope') return false;
    return true;
  });
}

function featureFlag(name) {
  try {
    const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8')) || {};
    return Boolean(cfg.features && cfg.features[name]);
  } catch { return false; }
}

export function apply(ctx, config = {}) {
  const projectedRecall = config.projectedRecall === true || process.env.WHALE_PROJECTED_RECALL === '1' || featureFlag('projectedRecall');
  const projectedRecallShadow = config.projectedRecallShadow === true || process.env.WHALE_PROJECTED_RECALL_SHADOW === '1' || featureFlag('projectedRecallShadow');
  const hasTargetConfig = Object.prototype.hasOwnProperty.call(config, 'targetSessionId');
  if (!hasTargetConfig) {
    // headless profile: no target field, profile-wide system section.
    addSection(ctx.systemPrompt, buildContextText(config.env || process.env));
    return;
  }
  const correctionsPath = String(config.correctionsFile || correctionsFile);
  const digestPath = String(config.digestFile || digestFile);
  const selfMemoryPath = String(config.selfMemoryFile || path.join(dataDir, 'memories.json'));
  const mainScope = String(config.scope || 'gui:whale');
  const memoryUrl = String(config.memoryUrl || process.env.WHALE_MEMORY_URL || 'http://127.0.0.1:8791');
  const memoryToken = resolveMemoryToken(config) || String(process.env.WHALE_MEMORY_TOKEN || '');
  const autoCache = new Map();
  const pendingQuery = new WeakMap();
  const addFor = (agent) => {
    const sid = agent && agent.session && agent.session.id;
    const scope = resolveSharedScope({ sessionId: sid, targetSessionId: resolveTarget(config), scope: config.scope || 'gui:whale' }, config);
    const corrections = recentCorrections(correctionsPath, scope);
    const oldTexts = corrections.map((x) => x.oldText).filter(Boolean);
    const extra = [recentDigest(digestPath, scope, { max: 12, maxChars: 900, exclude: oldTexts }), selfFactsBlock(selfMemoryPath, { max: 5, maxChars: 700 }), correctionsBlock(corrections)].filter(Boolean).join('\n\n');
    const taskPolicy = '你负责理解主人意图、对话、记忆与最终答复。简单查询直接调用已有专用工具。本机鲸鲸项目用 whale_project，其他本地目标仅按指定路径查，禁止擅自改查 GitHub。多步排查、改代码、长任务才交给可用的 subagent，转交时明确目标、路径、权限、验收条件，要求带证据交回，不让它对外发言或改聊天记忆。工具不可用或执行失败时如实说明，未收到结果不要声称完成。';
    const text = [identityBlock(), taskPolicy, legacyContextText(config.env || process.env) + (extra ? '\n\n' + extra : '')].filter(Boolean).join('\n\n');
    addSection(agent && agent.ctx && agent.ctx.systemPrompt, text);
  };
  // 群/私聊独立会话：也给一段，但比主会话短（规矩少一点、自省少一点）。
  const addShortFor = (agent) => {
    const prefs = prefsBlock({ max: 4 });
    const self = selfnoteBlock({ n: 2 });
    const sid = agent && agent.session && agent.session.id;
    const scope = resolveSharedScope({ sessionId: sid, targetSessionId: resolveTarget(config), scope: config.scope || 'gui:whale' }, config);
    const corrections = recentCorrections(correctionsPath, scope);
    const oldTexts = corrections.map((x) => x.oldText).filter(Boolean);
    const extra = [recentDigest(digestPath, scope, { max: 4, maxChars: 400, exclude: oldTexts }), selfFactsBlock(selfMemoryPath, { max: 3, maxChars: 350 }), correctionsBlock(corrections)].filter(Boolean).join('\n\n');
    const text = [identityBlock(), buildContextText({ WHALE_PREFS_BLOCK: prefs, WHALE_SELFNOTE_BLOCK: self }) + (extra ? '\n\n' + extra : '')].filter(Boolean).join('\n\n');
    addSection(agent && agent.ctx && agent.ctx.systemPrompt, text);
  };
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    let assembly = await next();
    const agent = context && context.agent;
    const sid = String(agent && agent.session && agent.session.id || '');
    if (!sid || !allowSession(sid)) return assembly;
    const transport = consumeTransport(sid, { dir: config.promptContextDir || promptContextDir });
    if (transport?.text) {
      const contexts = (assembly.contexts || []).filter(x => x.name !== 'whale:transport-context');
      contexts.push({ name: 'whale:transport-context', text: transport.text, interpolate: false });
      assembly = { ...assembly, contexts };
    }
    const claimed = pendingQuery.get(agent);
    pendingQuery.delete(agent);
    if (config.autoRecall === false) return assembly;
    const scope = resolveSharedScope({ sessionId: sid, targetSessionId: resolveTarget(config), scope: config.scope || 'gui:whale' }, config);
    if (!scope) return assembly;
    const rawQuery = transport?.recallQuery ?? claimed ?? lastUserRaw(agent);
    const querySource = transport?.recallQuery != null ? 'transport' : claimed != null ? 'claimed' : 'history';
    const query = cleanRecallQuery(rawQuery);
    if (!query || query.length < 2 || /^(?:嗯+|哦+|好[的吧]?|哈哈+|晚安|早安|收到|谢谢|再见|明天再说吧)[。！~～]*$/.test(query)) return assembly;
    const queryContext = parseAdapterContext(transport?.text || rawQuery, scope);
    const cacheKey = sid + '\n' + scope + '\n' + query + '\n' + (queryContext.sender || '');
    const cached = autoCache.get(cacheKey);
    const cacheHit = Boolean(cached && Date.now() - cached.at < 15000);
    let block = cacheHit ? cached.text : '';
    const startedAt = Date.now();
    let items = cached?.items || [];
    if (!cacheHit) {
      items = await fetchAutoRecall({
        memoryUrl, token: memoryToken, scope, query, context: queryContext,
        isMaster: scope === mainScope,
        timeoutMs: Number(config.autoRecallTimeoutMs) || 800,
        fetchImpl: config.fetchImpl || fetch,
        limit: Number(config.autoRecallTopK) || 3,
      });
      if (projectedRecall || projectedRecallShadow) {
        const delta = projectionDelta(items, { scope, isMaster: scope === mainScope });
        if (projectedRecallShadow) {
          appendAutoRecallLog({ sid, scope, query: query.slice(0, 200), ...delta }, path.join(dataDir, 'projected-recall-shadow.jsonl'));
        }
        if (projectedRecall) {
          items = filterProjectedRecall(items, { scope, isMaster: scope === mainScope });
        }
      }
      block = autoRecallBlock(items, { max: Number(config.autoRecallTopK) || 3, maxChars: Number(config.autoRecallChars) || 500 });
      if (autoCache.size >= 100) autoCache.delete(autoCache.keys().next().value);
      if (block) autoCache.set(cacheKey, { text: block, items, at: Date.now() });
    }
    appendAutoRecallLog({
      sid, scope, query: query.slice(0, 200), querySource, count: items.length,
      chars: block.length, ms: Date.now() - startedAt, cache: cacheHit,
    });
    if (!block) return assembly;
    const contexts = (assembly.contexts || []).filter((x) => x.name !== 'whale:auto-facts');
    contexts.push({ name: 'whale:auto-facts', text: block, interpolate: false });
    return { ...assembly, contexts };
  });
  const allowSession = (sid) => {
    const target = resolveTarget(config);
    const kind = getSessionKind(sid, config);
    if (kind) {
      if (kind !== 'chat') return '';
      return target && sid && String(sid) === target ? 'full' : 'short';
    }
    // Transitional fallback only for sessions created before the registry existed.
    if (target && sid && String(sid) === target) return 'full';
    const scope = resolveSharedScope({ sessionId: sid, targetSessionId: target, scope: config.scope || 'gui:whale' }, config);
    if (scope) return 'short';
    return '';
  };
  // Subscribe once, including resumed agents whose session kind was bound after creation.
  ctx.on('agent/inbox/claimed', ({ agent, message } = {}) => {
    if (!agent) return;
    const text = textOf(message);
    pendingQuery.set(agent, isInjectedContext(text, message) ? '' : text);
  });
  ctx.on('agent/created', ({ agent } = {}) => {
    const sid = agent && agent.session && agent.session.id;
    const mode = allowSession(sid);
    if (!mode) return;
    if (mode === 'full') addFor(agent); else addShortFor(agent);
  });
  // A target can be resumed before the plugin was applied; add the section on
  // the next turn as well. Same section name replaces the previous layer.
  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/start') return;
    const sid = session && session.id;
    const mode = allowSession(sid);
    if (!mode) return;
    const agent = ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(sid) : null;
    if (!agent) return;
    if (mode === 'full') addFor(agent); else addShortFor(agent);
  });
  try {
    fs.mkdirSync(promptContextDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'prompt-context-ready'), String(Date.now()), 'utf8');
  } catch { /* best effort */ }
}

export default { name, inject, apply };
