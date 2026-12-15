import fs from 'node:fs';
import { getSessionKind } from '../../lib/session-kinds.js';

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {};
  } catch {
    return {};
  }
}

/** A GUI chat session is either the runtime main session or a mapped chat session. */
export function isChatSession(sessionId, { chatSessionsFile = '', runtimeFile = '', sessionKindsFile = '' } = {}) {
  const sid = String(sessionId || '');
  if (!sid) return false;
  const kind = getSessionKind(sid, { sessionKindsFile });
  if (kind) return kind === 'chat';
  // Transitional fallback for sessions created before the registry existed.
  const runtime = readJson(runtimeFile);
  if (String(runtime.guiSessionId || '') === sid) return true;
  const state = readJson(chatSessionsFile);
  const byChat = state && state.byChat && typeof state.byChat === 'object' ? state.byChat : {};
  return Object.values(byChat).some((value) => String(value) === sid);
}
