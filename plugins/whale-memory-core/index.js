/** 记忆核心：每轮结束把对话写进海马体，由记忆服务处理短/长期。 */

import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveTarget, resolveMemoryToken } from '../lib/runtime.js';
import { resolveScope as resolveSharedScope } from '../lib/scope.js';
import { getSessionKind } from '../lib/session-kinds.js';
import { createEpisodeSpool } from './lib/episode-spool.js';

const require = createRequire(import.meta.url);
const { cleanUserText } = require('../../src/clean-user-text');

export const name = 'whale-memory-core';

export function textOf(message) {
  const content = message && message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

export function isInjectedContext(text, message = null) {
  if (message && message.source && message.source.kind === 'compact-checkpoint') return true;
  const s = String(text || '');
  if (/^This is an automatically generated checkpoint condensing/i.test(s)) return true;
  if (/^Current runtime context\./i.test(s)) return true;
  if (/^Time sampled while preparing turn/i.test(s)) return true;
  if (/^Browser time zone for this request:/i.test(s)) return true;
  if (/^Elapsed since the preceding/i.test(s)) return true;
  if (/^<system-reminder>/i.test(s)) return true;
  if (s.includes('The following workspace instructions may be relevant')) return true;
  if (s.includes('Instructions from:') && s.includes('AGENTS.md')) return true;
  if (s.includes('Current working directory:') && s.includes('DSH file policy')) return true;
  return false;
}

export function lastTurn(messages) {
  const list = Array.isArray(messages) ? messages : [];
  let user = '';
  let assistant = '';
  for (let i = list.length - 1; i >= 0; i--) {
    const role = list[i] && list[i].role;
    const text = textOf(list[i]);
    if (!text) continue;
    if (role === 'user' && isInjectedContext(text, list[i])) continue;
    if (!assistant && role === 'assistant') assistant = text;
    if (assistant && role === 'user') { user = text; break; }
  }
  return { user, assistant };
}

export function resolveScope(sessionId, config = {}, envScope = '') {
  return resolveSharedScope({
    sessionId,
    targetSessionId: String(config.targetSessionId || ''),
    scope: config.scope,
    kind: getSessionKind(sessionId, config),
    envScope,
  }, config);
}

export function apply(ctx, config = {}) {
  const memoryUrl = String(config.memoryUrl || process.env.WHALE_MEMORY_URL || 'http://127.0.0.1:8791').replace(/\/+$/, '');
  const token = resolveMemoryToken(config) || String(process.env.WHALE_MEMORY_TOKEN || '');
  const dataDir = String(config.dataDir || process.env.WHALE_DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data'));
  const spool = createEpisodeSpool({
    dir: String(config.spoolDir || path.join(dataDir, 'memory-spool')),
    deadDir: String(config.spoolDeadDir || path.join(dataDir, 'memory-spool-dead')),
    memoryUrl,
    token,
    fetchImpl: config.fetchImpl || fetch,
    timeoutMs: Number(config.observeTimeoutMs) || 3000,
    maxAttempts: Number(config.spoolMaxAttempts) || 20,
    maxFiles: Number(config.spoolMaxFiles) || 1000,
  });
  const seen = new Set();
  spool.start();
  if (typeof ctx.effect === 'function') ctx.effect(() => () => spool.stop());
  else if (typeof ctx.on === 'function') ctx.on('dispose', () => spool.stop());

  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/end') return;
    const reason = event.data && event.data.reason;
    if (reason && reason.kind && reason.kind !== 'completed') return;
    // 微信 headless：环境变量 scope 优先，保持原行为。
    // GUI：没有 env 时只允许配置/ runtime state 里的目标 session。
    const effective = { ...config, targetSessionId: resolveTarget(config) };
    const scope = resolveScope(session && session.id, effective, process.env.WHALE_SESSION_SCOPE);
    if (!scope || !session) return;
    // 群消息由 adapter 在 judge 前逐条写 episode；这里只处理私聊 turn，避免重复和可见历史污染。
    if (/:g:/.test(scope)) return;
    const turn = event.data && event.data.turn;
    const key = String(session.id || scope) + ':' + String(turn || event.seq || '');
    if (seen.has(key)) return;
    if (seen.size >= 5000) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    seen.add(key);

    let messages;
    try { messages = session.deriveMessages(); } catch (e) { console.error('[memory-core] deriveMessages failed:', e && e.message); return; }
    const { user, assistant } = lastTurn(messages);
    const rawUser = String(process.env.WHALE_RAW_USER || '').trim();
    const observeUser = cleanUserText(rawUser || user);
    if (!observeUser) return;

    try {
      spool.enqueue({
        episodeId: key,
        scope,
        user: observeUser,
        assistant,
        ts: Date.now(),
      });
    } catch (e) {
      console.error('[memory-core] spool enqueue failed: ' + String((e && e.message) || e));
    }

  });
}

export default { name, apply };
