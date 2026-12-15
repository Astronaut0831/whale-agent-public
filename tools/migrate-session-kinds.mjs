/** 给现有 session 补写显式 kind。dry-run by default; --apply 才写入。 */
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, readRuntime, scopeOfChatId, sessionToChat } from '../plugins/lib/runtime.js';
import { setSessionKind, sessionKindsFile, loadSessionKinds } from '../plugins/lib/session-kinds.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dataDir = path.join(repoRoot, 'data');
const config = { dataDir };
const rt = readRuntime({ runtimeFile: path.join(dataDir, 'runtime.json') });
const rows = [];

if (rt.guiSessionId) {
  rows.push({ sessionId: String(rt.guiSessionId), kind: 'chat', scope: 'gui:whale', title: '鲸鲸', source: 'migration:runtime' });
}
for (const [sid, chatId] of Object.entries(sessionToChat(config) || {})) {
  rows.push({ sessionId: sid, kind: 'chat', scope: scopeOfChatId(chatId), title: '', source: 'migration:chat-sessions' });
}
let taskState = { byScope: {} };
try { taskState = JSON.parse(fs.readFileSync(path.join(dataDir, 'task-sessions.json'), 'utf8')) || taskState; } catch { /* no tasks */ }
for (const [scope, item] of Object.entries(taskState.byScope || {})) {
  if (item && item.sessionId) rows.push({ sessionId: String(item.sessionId), kind: 'task', scope, title: '', source: 'migration:task-sessions' });
}

const file = sessionKindsFile(config);
console.log('target=' + file);
console.log('existing=' + Object.keys(loadSessionKinds(file).bySession).length);
for (const row of rows) {
  console.log((apply ? 'apply ' : 'dry   ') + row.kind + ' ' + row.sessionId.slice(-10) + ' ' + row.scope);
}
if (apply) {
  try { fs.copyFileSync(file, file + '.before-migration-' + Date.now()); } catch { /* first run */ }
  for (const row of rows) setSessionKind(row.sessionId, { kind: row.kind, scope: row.scope, title: row.title, source: row.source }, config);
  console.log('done');
}
