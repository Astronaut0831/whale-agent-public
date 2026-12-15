import fs from 'node:fs';
import { writeFileAtomic } from '../../../src/atomic-write.js';

export function rememberSlangSession(file, { sessionId, platform = '', chatId = '', chatType = '' } = {}, { log = () => {} } = {}) {
  const sid = String(sessionId || '');
  if (!sid || !chatId) return false;
  let store = {};
  try {
    store = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) {
    if (e && e.code !== 'ENOENT') {
      log({ kind: 'slang-sessions-load-fail', error: String(e.message || e).slice(0, 200) });
      try { fs.renameSync(file, file + '.corrupt-' + Date.now()); } catch { /* keep original */ }
    }
    store = {};
  }
  store[sid] = {
    platform: String(platform || '').toLowerCase(),
    scope: (chatType === 'group' ? 'group:' : 'private:') + String(chatId),
    at: Date.now(),
  };
  try {
    writeFileAtomic(file, JSON.stringify(store, null, 1));
    return true;
  } catch (e) {
    log({ kind: 'slang-sessions-write-fail', error: String(e && e.message || e).slice(0, 200) });
    return false;
  }
}
