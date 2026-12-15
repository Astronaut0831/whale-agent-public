import fs from 'node:fs';
import { writeFileAtomic } from '../../../src/atomic-write.js';

/** Load chatId -> sessionId mapping; corrupt files are preserved, not silently replaced. */
export function loadChatSessions(file, { log = () => {} } = {}) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
    const byChat = raw && raw.byChat && typeof raw.byChat === 'object' ? raw.byChat : (raw && typeof raw === 'object' ? raw : {});
    return { byChat, meta: raw && raw.meta && typeof raw.meta === 'object' ? raw.meta : {} };
  } catch (e) {
    if (e && e.code !== 'ENOENT') {
      log({ kind: 'chat-sessions-load-fail', error: String(e.message || e).slice(0, 200) });
      try { fs.renameSync(file, file + '.corrupt-' + Date.now()); } catch { /* keep original */ }
    }
    return { byChat: {}, meta: {} };
  }
}

export function saveChatSessions(file, { byChat = {}, meta = {} } = {}, { log = () => {} } = {}) {
  try {
    writeFileAtomic(file, JSON.stringify({ byChat, meta }, null, 1));
    return true;
  } catch (e) {
    log({ kind: 'chat-sessions-write-fail', error: String(e && e.message || e).slice(0, 200) });
    return false;
  }
}
