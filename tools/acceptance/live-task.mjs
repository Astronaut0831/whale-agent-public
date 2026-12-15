/** 真实 task 验收：临时 adapter/outbox，生产 GUI + memory。 */
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { apply } from '../../plugins/platform-adapter/index.js';
import { createGuiBroker, extractTokenFromLog } from '../../plugins/platform-adapter/lib/gui-broker.js';
import { removeSessionKind } from '../../plugins/lib/session-kinds.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const runtimeFile = path.join(root, 'data', 'runtime.json');
const kindsFile = path.join(root, 'data', 'session-kinds.json');
const memoryFiles = ['memory-episodes.jsonl', 'memories.json', 'memory-digest-state.json']
  .map((f) => path.join(root, 'data', f));
const marker = 'ACCEPT_TASK_' + Date.now();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-accept-task-'));
const rt = JSON.parse(fs.readFileSync(runtimeFile, 'utf8'));
const token = extractTokenFromLog(fs.readFileSync(String(rt.guiTokenFile || ''), 'utf8'));
const workspace = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dsh', 'storages', 'workspace.json'), 'utf8'));
const whaleEntry = Object.entries(workspace.tables.workspaces || {}).find(([, w]) => w.title === 'whale');
if (!whaleEntry) throw new Error('whale workspace not found');
const whaleId = whaleEntry[0];

const whaleCfg = path.join(dir, 'config.json');
fs.writeFileSync(whaleCfg, JSON.stringify({
  persona: { master: { wxids: ['wxid_master'] } },
  gateway: { wechat: { inboundToken: 't' } },
  wechat: { listen: { enabled: false, groups: [], privates: [] } },
}));
fs.writeFileSync(path.join(dir, 'bot-online.json'), JSON.stringify({ wechat: true, at: Date.now(), atByPlatform: { wechat: Date.now() } }));

const server = apply({ agents: {}, systemPrompt: { section: () => {} }, effect: () => {} }, {
  host: '127.0.0.1', port: 0, token: 't',
  whaleConfigPath: whaleCfg,
  runtimeFile,
  sessionKindsFile: kindsFile,
  taskSessionsFile: path.join(dir, 'task-sessions.json'),
  chatSessionsFile: path.join(dir, 'chat-sessions.json'),
  seenFile: path.join(dir, 'inbound-seen.json'),
  outboxFile: path.join(dir, 'outbox.json'),
  dataDir: dir,
  workspace: path.resolve(root, '..', 'whale'),
  workspaceId: whaleId,
  taskWorkspaceId: whaleId,
  taskTimeoutMs: 120000,
  logFile: path.join(dir, 'adapter.log'),
  memoryUrl: 'http://127.0.0.1:8791',
  guiBroker: {
    enabled: true, url: 'http://127.0.0.1:3080', token,
    tokenFile: rt.guiTokenFile, routes: ['master'], timeoutMs: 120000,
  },
});
const port = await new Promise((resolve) => server.once('listening', () => resolve(server.address().port)));
const base = 'http://127.0.0.1:' + port;
let taskSession = '';
try {
  const r = await fetch(base + '/webhook/wechat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
    body: JSON.stringify({
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      msg_id: 'accept-task-' + Date.now(), text: '/task ' + marker + ' 只回复 OK',
    }),
  });
  if (r.status !== 200) throw new Error('task webhook status ' + r.status);
  let result = '';
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const taskState = JSON.parse(fs.readFileSync(path.join(dir, 'task-sessions.json'), 'utf8'));
      const hit = Object.values(taskState.byScope || {})[0];
      if (hit && hit.sessionId) taskSession = String(hit.sessionId);
    } catch { /* not created yet */ }
    try {
      const box = JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8'));
      result = (box.items || []).map((x) => String(x.text || '')).join('\n');
    } catch { /* no outbox yet */ }
    if (result.includes('任务完成') || result.includes('任务失败')) break;
  }
  if (!taskSession) throw new Error('task session was not created');
  if (!result.includes('任务完成')) throw new Error('task did not complete: ' + result.slice(0, 200));
  for (const file of memoryFiles) {
    if (!fs.existsSync(file)) continue;
    if (fs.readFileSync(file, 'utf8').includes(marker)) throw new Error('task marker leaked into ' + path.basename(file));
  }
  console.log('PASS task session completed and did not write memory');
} finally {
  server.close();
  try {
    if (taskSession) {
      const b = createGuiBroker({ baseUrl: 'http://127.0.0.1:3080', token, sessionId: String(rt.guiSessionId || 'bootstrap') });
      await b.call('workspace/archiveSession', { request: { sessionId: taskSession } });
      removeSessionKind(taskSession, kindsFile);
    }
  } catch (e) {
    console.error('cleanup warning: ' + String(e && e.message || e));
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
