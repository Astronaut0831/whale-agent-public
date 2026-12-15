/** 给 headless agent 注册 send_sticker 工具：入队后由桥接发送。 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveScope as resolveSharedScope } from '../lib/scope.js';
import { resolveTarget, repoRoot } from '../lib/runtime.js';
import { getSessionKind } from '../lib/session-kinds.js';

export const name = 'whale-sticker-tool';
export const inject = ['agents'];

function resolveAdapterToken(config = {}) {
  const direct = String(config.token || '');
  if (direct) return direct;
  const env = String(process.env.WHALE_GATEWAY_TOKEN || process.env.WHALE_MEMORY_TOKEN || '');
  if (env) return env;
  try {
    const c = JSON.parse(fs.readFileSync(path.join(repoRoot, 'config.json'), 'utf8'));
    return String(((((c.gateway || {}).wechat) || {}).inboundToken) || '');
  } catch { return ''; }
}

export function chatIdOfScope(scope) {
  return String(scope || '').replace(/^wechat:[ug]:/, '');
}

export function registerStickerTool(agentCtx, { adapterUrl, token = '', scope, fetchImpl = fetch } = {}) {
  if (!agentCtx || !agentCtx.tools || !scope) return false;
  const chatId = chatIdOfScope(scope);
  if (!chatId) return false;
  agentCtx.tools.register({
    name: 'send_sticker',
    description: 'Queue one sticker/emoji image from the local sticker library. Queueing is not delivery; the bridge may defer while the user is active or fail. Use only when a sticker truly fits; do not use for every message.',
    parameters: {
      type: 'object',
      properties: {
        emotion: { type: 'string', description: 'Emotion category, e.g. cute, angry, meh, happy' },
      },
      required: ['emotion'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, queued: { type: 'boolean' }, jobId: { type: 'string' }, note: { type: 'string' } },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/stickers/enqueue', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ chatId, emotion: String(args.emotion || 'meh') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'sticker enqueue failed');
      return { ok: true, queued: true, jobId: String((d.job && d.job.id) || ''), note: 'queued only; delivery is confirmed asynchronously' };
    },
  });
  return true;
}

export function apply(ctx, config = {}) {
  const registered = new Set();
  const attach = (agent) => {
    if (!agent || !agent.ctx) return;
    const sid = String(agent.session && agent.session.id || '');
    if (!sid || registered.has(sid)) return;
    const resolved = resolveSharedScope({
      sessionId: sid,
      targetSessionId: resolveTarget(config),
      scope: config.scope,
      kind: getSessionKind(sid, config),
      envScope: String(process.env.WHALE_SESSION_SCOPE || ''),
    }, config);
    if (!resolved) return;
    const ok = registerStickerTool(agent.ctx, {
      adapterUrl: String(process.env.WHALE_ADAPTER_URL || config.adapterUrl || 'http://127.0.0.1:8788'),
      token: resolveAdapterToken(config),
      scope: resolved,
    });
    if (ok) registered.add(sid);
  };
  ctx.on('agent/created', ({ agent } = {}) => attach(agent));
  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/start' || !session) return;
    const target = resolveTarget(config);
    if (!target || String(session.id) !== target) return;
    const agent = ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(session.id) : null;
    if (agent) attach(agent);
  });
}

export default { name, inject, apply };
