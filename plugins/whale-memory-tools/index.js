/** 给 headless 启动的 agent 注册记忆工具（scope 来自环境变量）。 */

import path from 'node:path';
import fs from 'node:fs';
import { projectTool } from '../platform-adapter/lib/project-tool.js';
import { registerMemoryTools } from '../platform-adapter/lib/memory-tools.js';
import { resolveTarget, resolveMemoryToken, repoRoot } from '../lib/runtime.js';
import { resolveScope as resolveSharedScope } from '../lib/scope.js';
import { getSessionKind } from '../lib/session-kinds.js';
import { isChatSession } from '../whale-chat-budget/lib/is-chat.js';

export const name = 'whale-memory-tools';
export const inject = ['agents'];

// Only global tools belong here. Scoped tools (memory_*, bili_watch) stay visible.
const CHAT_GLOBAL_TOOLS = [
  'web_search', 'web_fetch', 'present', 'read_image',
  'mcp__aimodels__comfy_status', 'mcp__aimodels__ensure_comfyui',
  'mcp__aimodels__generate_image', 'mcp__aimodels__edit_image',
  'mcp__aimodels__img2img', 'mcp__aimodels__face_swap',
  'mcp__aimodels__text_to_speech',
];
const HERMES_SECTIONS = new Set(['memory:notes', 'memory:profile', 'memory:onboarding']);

function chatFiles(config = {}) {
  return {
    chatSessionsFile: config.chatSessionsFile || path.join(repoRoot, 'data', 'chat-sessions.json'),
    runtimeFile: config.runtimeFile || path.join(repoRoot, 'data', 'runtime.json'),
    sessionKindsFile: config.sessionKindsFile || path.join(repoRoot, 'data', 'session-kinds.json'),
  };
}

export function isWhaleSession(agent, config = {}) {
  const sid = String(agent && agent.session && agent.session.id || '');
  if (!sid) return false;
  return isChatSession(sid, chatFiles(config));
}

export function resolveScope(agent, config = {}, envScope = '') {
  const sid = agent && agent.session && agent.session.id;
  return resolveSharedScope({
    sessionId: sid,
    targetSessionId: String(config.targetSessionId || ''),
    scope: config.scope,
    kind: getSessionKind(sid, config),
    envScope,
  }, config);
}

export function resolveIsMaster(config = {}, env = process.env) {
  if (config.isMaster !== undefined) {
    return config.isMaster === true || String(config.isMaster || '').toLowerCase() === 'true';
  }
  return String(env.WHALE_IS_MASTER || '') === '1';
}

export function apply(ctx, config = {}) {
  const registered = new Set();
  const guarded = new Set();
  const guardLogFile = String(config.guardLogFile || path.join(repoRoot, 'data', 'whale-guard.log'));
  const logGuard = (msg) => { try { fs.appendFileSync(guardLogFile, '[' + new Date().toISOString() + '] ' + msg + '\n'); } catch { /* best effort */ } };
  const guardHermes = (agent) => {
    if (!agent || !agent.ctx || !isWhaleSession(agent, config)) return false;
    const sid = String(agent.session && agent.session.id || '');
    if (!sid || guarded.has(sid)) return true;
    guarded.add(sid);
    logGuard('chat session guarded: ' + sid);
    try {
      agent.ctx.tools.restrict({ allow: CHAT_GLOBAL_TOOLS });
      logGuard('restrict ok: ' + sid);
    } catch (error) {
      logGuard('restrict failed: ' + String((error && error.message) || error));
      console.warn('[whale-memory-guard] restrict failed: ' + String((error && error.message) || error));
    }
    agent.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      const assembly = await next();
      return {
        ...assembly,
        sections: (assembly.sections || []).filter((s) => !HERMES_SECTIONS.has(s.name)),
      };
    });
    return true;
  };
  const attach = (agent) => {
    if (!agent || !agent.ctx) return;
    guardHermes(agent);
    const sid = agent.session && agent.session.id;
    if (!sid || registered.has(String(sid))) return;
    const effective = { ...config, targetSessionId: resolveTarget(config) };
    // 微信 headless：env scope 优先；GUI：只给目标 session 注册工具。
    const scope = resolveScope(agent, effective, process.env.WHALE_SESSION_SCOPE);
    if (!scope) return;
    const ok = registerMemoryTools(agent.ctx, {
      memoryUrl: String(process.env.WHALE_MEMORY_URL || config.memoryUrl || 'http://127.0.0.1:8791'),
      token: resolveMemoryToken(config) || String(process.env.WHALE_MEMORY_TOKEN || ''),
      scope,
      isMaster: resolveIsMaster(config, process.env),
      adapterUrl: String(process.env.WHALE_ADAPTER_URL || config.adapterUrl || 'http://127.0.0.1:8788'),
    });
    if (ok && scope === 'gui:whale' && String(sid) === String(effective.targetSessionId)) {
      agent.ctx.tools.register(projectTool(repoRoot));
    }
    if (ok) registered.add(String(sid));
  };
  ctx.on('agent/created', ({ agent } = {}) => attach(agent));
  // Resumed target agents can predate this plugin; attach before their next turn.
  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/start' || !session) return;
    const target = resolveTarget(config);
    if (!target || String(session.id) !== target) return;
    const agent = ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(session.id) : null;
    if (agent) attach(agent);
  });
}

export default { name, inject, apply };
