'use strict';

/**
 * 从 adapter 的 user 前缀里取情境：
 *   [私聊 微信 wxid_x] 2026-11-17 19:31:07 Astronaut.：正文
 * 解析失败时退回 scope/chatType，不让记忆写入失败。
 */

const PREFIX_RE = /^\[([^\]]{1,100})\]\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+([^：:\n]{1,80})[：:]\s*/;

function platformFrom(text) {
  return /qq/i.test(String(text || '')) ? 'qq' : 'wechat';
}

function chatTypeFromScope(scope) {
  return String(scope || '').includes(':g:') ? 'group' : 'private';
}

function parseAdapterContext(text, scope = '', ts = 0) {
  const s = String(text || '');
  const m = s.match(PREFIX_RE);
  const bracket = m ? m[1] : '';
  const chatType = m ? (/群/.test(bracket) ? 'group' : 'private') : chatTypeFromScope(scope);
  return {
    platform: m ? platformFrom(bracket) : platformFrom(scope),
    chatType,
    session: String(scope || ''),
    sender: m ? String(m[4] || '').trim() : '',
    at: Number(ts) || 0,
    source: m ? 'adapter-prefix' : 'scope-fallback',
    preview: m ? s.slice(m[0].length).slice(0, 160) : s.slice(0, 160),
  };
}

function contextForEpisode(episode) {
  return parseAdapterContext(episode && episode.user, episode && episode.scope, episode && episode.ts);
}

function cleanAdapterPrefix(text) {
  return String(text || '').replace(PREFIX_RE, '').trim();
}

module.exports = { parseAdapterContext, contextForEpisode, cleanAdapterPrefix };
