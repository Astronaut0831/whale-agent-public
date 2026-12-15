/** 唯一 scope resolver：所有层只调用这里，不再各自拼 scope。 */
import { scopeForSession } from './runtime.js';

export function resolveScope(input = {}, config = {}) {
  const sessionId = String(input.sessionId || '');
  const target = String(input.targetSessionId || '');
  const platform = String(input.platform || '');
  const chatType = String(input.chatType || '');
  const chatId = String(input.chatId || '');
  const scope = String(input.scope || '');
  const envScope = String(input.envScope || '');
  const isMaster = input.isMaster === true || String(input.isMaster || '').toLowerCase() === 'true';
  const kind = String(input.kind || '');

  // 显式非 chat session 不进入聊天记忆。
  if (kind && kind !== 'chat') return '';

  // 显式 headless scope 仍保留给旧路径；B 的 GUI task session 不会传 envScope。
  if (envScope) return envScope;

  // 主 GUI session，以及复用主 session 的主人私聊。
  if (target && sessionId && sessionId === target) return scope;

  // 群/非主人私聊的独立 session，按 chat-sessions.json 反查。
  const mapped = scopeForSession(sessionId, config);
  if (mapped) return mapped;

  // 群聊即使发送者是主人，也属于这个群的 scope。
  if (platform && chatId && chatType === 'group') return platform + ':g:' + chatId;

  // 主人私聊复用主 session → 主人主记忆。
  if (isMaster && (!chatType || chatType === 'private')) return scope;

  // 没有 session 映射时按平台路由（adapter 命令/摘要用）。
  if (platform && chatId && chatType === 'private') return platform + ':u:' + chatId;

  // task / coding / 未知 session：不写鲸鲸长期记忆。
  return '';
}
