/** 只给指定 DSH session 注入一段开工检查 prompt。 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'session-doc-reminder';
export const inject = ['systemPrompt', 'agents'];

const DEFAULT_FILE = fileURLToPath(new URL('../../docs/prompts/session-doc-reminder.md', import.meta.url));

function readPrompt(file) {
  try { return String(fs.readFileSync(file, 'utf8')).trim(); } catch { return ''; }
}

export function apply(ctx, config = {}) {
  const target = String(config.sessionId || '');
  if (!target) return;
  const file = String(config.file || DEFAULT_FILE);
  const text = readPrompt(file);
  if (!text) return;
  const logFile = String(config.logFile || fileURLToPath(new URL('../../data/session-doc-reminder.log', import.meta.url)));
  const attached = new Set();
  const log = (line) => {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, '[' + new Date().toISOString() + '] ' + line + '\n');
    } catch { /* best effort */ }
  };
  const attach = (agent) => {
    if (!agent || !agent.ctx || !agent.ctx.systemPrompt) return false;
    const sid = String(agent.session && agent.session.id || '');
    if (sid !== target || attached.has(sid)) return false;
    try {
      agent.ctx.systemPrompt.section({
        name: 'session-doc-reminder',
        order: 95,
        text,
      });
      attached.add(sid);
      log('attached ' + sid);
      return true;
    } catch (e) {
      log('attach failed ' + sid + ' ' + String(e && e.message || e));
      return false;
    }
  };
  if (ctx.agents && typeof ctx.agents.get === 'function') attach(ctx.agents.get(target));
  ctx.on('agent/created', ({ agent } = {}) => attach(agent));
  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/start' || !session) return;
    if (String(session.id) !== target) return;
    const agent = ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(session.id) : null;
    if (agent) attach(agent);
  });
}

export default { name, inject, apply };
