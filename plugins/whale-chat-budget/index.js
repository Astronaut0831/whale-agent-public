import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isChatSession } from './lib/is-chat.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const name = 'whale-chat-budget';
export const inject = ['agents', 'tokenMeter', 'compaction'];

export function apply(ctx, config = {}) {
  const maxTokens = Math.max(8000, Number(config.maxTokens) || 32000);
  const chatSessionsFile = String(config.chatSessionsFile || path.join(root, 'data', 'chat-sessions.json'));
  const runtimeFile = String(config.runtimeFile || path.join(root, 'data', 'runtime.json'));
  const logFile = String(config.logFile || path.join(root, 'data', 'chat-budget.log'));
  const summaryMode = config.summaryMode === 'static' ? 'static' : 'native';
  const inFlight = new Set();
  const smallRangeSkip = new Map();
  const smallRangeCooldownMs = Math.max(60000, Number(config.smallRangeCooldownMs) || 300000);
  const writeLog = (entry) => {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, JSON.stringify({ ts: Date.now(), ...entry }) + '\n', 'utf8');
    } catch { /* diagnostics must not block chat */ }
  };
  writeLog({ kind: 'loaded', maxTokens, summaryMode, chatSessionsFile, runtimeFile });
  if (summaryMode === 'static' && ctx.compaction && typeof ctx.compaction.summarize === 'function') {
    const nativeSummarize = ctx.compaction.summarize.bind(ctx.compaction);
    ctx.compaction.summarize = async (input, agent, signal) => {
      const sid = agent && agent.session && agent.session.id;
      if (sid && isChatSession(sid, { chatSessionsFile, runtimeFile, sessionKindsFile: config.sessionKindsFile })) {
        return {
          summary: [{ type: 'text', text: '[Earlier chat context is archived. Use memory_recall for durable facts; this marker is not a user statement.]' }],
          rawOutput: '', llmStreamCall: false,
          provider: (agent.options && agent.options.provider) || '',
          model: (agent.options && agent.options.model) || '',
          maxTokens: 0,
        };
      }
      return nativeSummarize(input, agent, signal);
    };
  }

  ctx.on('agent/pre-step', async ({ agent, signal } = {}, next) => {
    const session = agent && agent.session;
    if (!session) return next();
    const sid = String(session.id || '');
    if (!sid || inFlight.has(sid)) return next();
    if (!isChatSession(sid, { chatSessionsFile, runtimeFile, sessionKindsFile: config.sessionKindsFile })) return next();

    const surfaceLen = Number(session.surface && session.surface.nodes && session.surface.nodes.length) || 0;
    const surfaceGen = Number(session.surface && session.surface.replaceGeneration) || 0;
    const skip = smallRangeSkip.get(sid);
    if (skip && skip.gen === surfaceGen && skip.len === surfaceLen && Date.now() < skip.until) return next();

    let measured;
    try {
      measured = ctx.tokenMeter.measure(session);
    } catch {
      return next();
    }
    if (!measured || Number(measured.totalTokens) < maxTokens) return next();

    const before = Number(measured.totalTokens) || 0;
    inFlight.add(sid);
    try {
      const result = await ctx.compaction.compactIfNeeded(agent, 'pressure', signal);
      let after = null;
      try { after = Number(ctx.tokenMeter.measure(session).totalTokens) || 0; } catch { /* best effort */ }
      writeLog({
        kind: result ? 'compacted' : 'no-compactable-range', sessionId: sid, before, after,
        shadowed: result && result.shadowedSeqs ? result.shadowedSeqs.length : null,
      });
    } catch (error) {
      const message = String((error && error.message) || error);
      if (/summary is not smaller than the shadowed content/i.test(message)) {
        smallRangeSkip.set(sid, { gen: surfaceGen, len: surfaceLen, until: Date.now() + smallRangeCooldownMs });
        writeLog({ kind: 'skipped-small-range', sessionId: sid, before, surfaceLen, cooldownMs: smallRangeCooldownMs, error: message });
      } else {
        writeLog({ kind: 'failed', sessionId: sid, before, error: message });
        try {
          ctx.logger.warn('[chat-budget] compaction failed: ' + message);
        } catch { /* ignore */ }
      }
    } finally {
      inFlight.delete(sid);
    }
    return next();
  });
}

export default { name, inject, apply };
