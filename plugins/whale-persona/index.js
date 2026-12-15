/** 把人格文件注入 DSH 系统提示。 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveTarget, scopeForSession, repoRoot } from '../lib/runtime.js';
import { getSessionKind } from '../lib/session-kinds.js';
import * as styleLearning from '../lib/style-learning.js';
import buildPersonaModule from '../../src/voice/build-persona.js';
import { createSlangStore } from '../lib/slang-store.js';

const { buildPersonaPrompt: buildVoicePrompt } = buildPersonaModule;

export const name = 'whale-persona';
export const inject = ['systemPrompt', 'agents'];

export function readPersona(filePath) {
  try {
    const text = String(fs.readFileSync(filePath, 'utf8')).trim();
    if (!text) {
      console.error('[whale-persona] persona file is empty', filePath);
      appendPersonaError(filePath, 'empty');
    }
    return text;
  } catch (e) {
    console.error('[whale-persona] persona read failed', filePath, String(e && e.message || e));
    appendPersonaError(filePath, String(e && e.message || e));
    return '';
  }
}

function appendPersonaError(filePath, error) {
  try {
    const dir = path.join(repoRoot, 'data');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'persona-read-errors.log'), JSON.stringify({
      at: new Date().toISOString(), file: String(filePath || ''), error: String(error || '').slice(0, 300),
    }) + '\n', 'utf8');
  } catch { /* diagnostics must not block persona */ }
}

function slangContextForSession(sessionId, config = {}) {
  if (config.slang && config.slang.enabled === false) return '';
  try {
    const dataDir = path.join(repoRoot, 'data');
    let map = {};
    try { map = JSON.parse(fs.readFileSync(path.join(dataDir, 'slang-sessions.json'), 'utf8')) || {}; } catch { map = {}; }
    const entry = map[String(sessionId || '')] || {};
    const store = createSlangStore({ dataDir });
    return store.context({
      platform: entry.platform || 'global',
      scope: entry.scope || 'global',
      max: Number(config.slang?.injectMax) || 8,
    });
  } catch {
    return '';
  }
}

/**
 * 默认路径保持旧行为：markdown persona + style notes。
 * 只有 voice.compiler.enabled=true 时才切换到角色卡/策略/示例 compiler。
 * 编译失败必须抛出，不能静默回退或发送半截 prompt。
 */
export function buildPersonaPrompt(file, config = {}, sessionId = '', query = '') {
  const built = buildVoicePrompt({
    file,
    config,
    readPersona,
    notes: (q) => styleLearning.notes(q || query),
    repoRoot,
    query,
  });
  const slang = slangContextForSession(sessionId, config);
  return { ...built, text: [built.text, slang].filter(Boolean).join('\n\n') };
}

export function buildPersonaText(file, config = {}, sessionId = '', query = '') {
  return buildPersonaPrompt(file, config, sessionId, query).text;
}

function lastUserText(agent) {
  try {
    const list = agent && agent.session && agent.session.deriveMessages();
    for (let i = (Array.isArray(list) ? list.length : 0) - 1; i >= 0; i -= 1) {
      const m = list[i];
      if (!m || m.role !== 'user') continue;
      const text = typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content) ? m.content.map((x) => (x && x.text) || '').join(' ') : '';
      return String(text || '').slice(0, 500);
    }
  } catch { /* best effort */ }
  return '';
}

export function apply(ctx, config = {}) {
  const file = String(config.personaFile || path.join(repoRoot, 'personas', 'whale-agent.md'));
  const explicitTarget = Object.prototype.hasOwnProperty.call(config, 'targetSessionId');
  const envScope = String(process.env.WHALE_SESSION_SCOPE || '');

  const attach = (systemPrompt, sessionId = '', query = '') => {
    if (!systemPrompt) return;
    const built = buildPersonaPrompt(file, config, sessionId, query || '');
    if (built.enabled && ctx.logger && typeof ctx.logger.info === 'function') {
      try { ctx.logger.info('[whale-persona] voice compiler ' + built.version); } catch { /* best effort */ }
    }
    if (built.text) systemPrompt.section({ name: 'whale-persona', order: 100, text: built.text });
  };

  // 微信 headless：有 env scope 时沿用 profile 级 persona。
  // GUI：只给配置/ runtime state 里的目标 session 挂 section，其他 GUI 会话不注入。
  if (envScope || (!explicitTarget && !resolveTarget(config))) {
    attach(ctx.systemPrompt);
    return;
  }

  const addFor = (agent) => {
    if (!agent || !agent.ctx || !agent.ctx.systemPrompt) return;
    attach(agent.ctx.systemPrompt, agent.session && agent.session.id, lastUserText(agent));
  };
  // 只给鲸鲸自己的会话挂人设：GUI 主会话（target）或 chat-sessions 映射的
  // 微信/QQ 会话。不要 Boolean(sid)，否则 coding/工具 session 也会被注入。
  const allowSession = (sid) => {
    const kind = getSessionKind(sid, config);
    if (kind) return kind === 'chat';
    // Transitional fallback only for sessions created before the registry existed.
    const target = resolveTarget(config);
    if (target && sid && String(sid) === target) return true;
    return Boolean(sid && scopeForSession(sid, config));
  };
  ctx.on('agent/created', ({ agent } = {}) => {
    const sid = agent && agent.session && agent.session.id;
    if (!allowSession(sid)) return;
    addFor(agent);
  });
  // Resumed target/scoped agents can predate this plugin; reattach on the next turn.
  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/start') return;
    const sid = session && session.id;
    if (!allowSession(sid)) return;
    const agent = ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(sid) : null;
    if (agent) addFor(agent);
  });
}

export default { name, inject, apply };
