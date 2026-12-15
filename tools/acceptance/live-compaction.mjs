/** Live compaction acceptance: disposable GUI chat session, temp chat mapping. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGuiBroker, extractTokenFromLog } from '../../plugins/platform-adapter/lib/gui-broker.js';
import { setSessionKind, removeSessionKind } from '../../plugins/lib/session-kinds.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const runtimeFile = path.join(root, 'data', 'runtime.json');
const chatSessionsFile = path.join(root, 'data', 'chat-sessions.json');
const kindsFile = path.join(root, 'data', 'session-kinds.json');
const rt = JSON.parse(fs.readFileSync(runtimeFile, 'utf8'));
const token = extractTokenFromLog(fs.readFileSync(String(rt.guiTokenFile || ''), 'utf8'));
if (!token) throw new Error('GUI token missing');
const registry = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dsh', 'storages', 'workspace.json'), 'utf8'));
const whaleEntry = Object.entries(registry.tables.workspaces || {}).find(([, w]) => w.title === 'whale');
if (!whaleEntry) throw new Error('whale workspace not found');
const whaleId = whaleEntry[0];
const boot = createGuiBroker({ baseUrl: 'http://127.0.0.1:3080', token, sessionId: String(rt.guiSessionId || 'bootstrap') });
const chatKey = 'accept:compact:' + Date.now();
let sid = '';
let originalChat = '';
try {
  const created = await boot.call('session/create', { request: { workspaceId: whaleId } });
  sid = String(created && created.sessionId || '');
  if (!sid) throw new Error('session create failed');
  try { await boot.call('session/rename', { request: { sessionId: sid, title: 'accept-compact' } }); } catch { /* best effort */ }
  originalChat = fs.readFileSync(chatSessionsFile, 'utf8');
  const state = JSON.parse(originalChat) || {};
  state.byChat = state.byChat || {};
  state.byChat[chatKey] = sid;
  fs.writeFileSync(chatSessionsFile, JSON.stringify(state, null, 1), 'utf8');
  setSessionKind(sid, { kind: 'chat', scope: 'wechat:g:' + chatKey, title: 'accept-compact', source: 'acceptance' }, kindsFile);

  const broker = createGuiBroker({ baseUrl: 'http://127.0.0.1:3080', token, sessionId: sid, timeoutMs: 180000 });
  const hasSuccessfulCompaction = async () => {
    const list = await boot.call('session/list', { _request: {} });
    const item = ((list && list.items) || []).find((x) => x && x.sessionId === sid);
    const asOf = Number(item && item.projections && item.projections.asOfSeq) || 0;
    if (!asOf) return false;
    const page = await boot.call('session/page', { request: {
      address: { kind: 'session', sessionId: sid }, throughSeq: asOf, beforeSeq: asOf + 1, maxMessages: 500,
    } });
    const events = (page.records || []).map((r) => r.event).filter(Boolean);
    const summaries = new Set(events
      .filter((e) => e.type === 'compaction/summary' && e.data && Array.isArray(e.data.shadowedSeqs) && e.data.shadowedSeqs.length)
      .map((e) => String(e.data.compactionId)));
    return events.some((e) => e.type === 'compaction/end' && e.data && !e.data.error && summaries.has(String(e.data.compactionId)));
  };
  const filler = '这是一段用于验收的填充文本。'.repeat(1200);
  let compacted = false;
  for (let i = 0; i < 6 && !compacted; i += 1) {
    await broker.prompt('[验收] 只回复 OK。\n\n' + filler, []);
    compacted = await hasSuccessfulCompaction();
  }
  if (!compacted) throw new Error('no successful compaction event for disposable chat session');
  console.log('PASS live compacted event for ' + sid.slice(-10));
} finally {
  try {
    if (sid) await boot.call('workspace/archiveSession', { request: { sessionId: sid } });
  } catch { /* best effort */ }
  try { removeSessionKind(sid, kindsFile); } catch { /* best effort */ }
  try {
    if (originalChat) {
      const now = JSON.parse(fs.readFileSync(chatSessionsFile, 'utf8')) || {};
      if (now.byChat) {
        delete now.byChat[chatKey];
        fs.writeFileSync(chatSessionsFile, JSON.stringify(now, null, 1), 'utf8');
      }
    }
  } catch { /* best effort */ }
}
