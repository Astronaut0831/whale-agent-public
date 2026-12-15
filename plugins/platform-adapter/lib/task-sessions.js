/** task scope → GUI task session 的持久映射。 */
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../../lib/runtime.js';

export function defaultTaskSessionsFile() {
  return path.join(repoRoot, 'data', 'task-sessions.json');
}

function normalize(raw) {
  const byScope = raw && raw.byScope && typeof raw.byScope === 'object'
    ? raw.byScope
    : (raw && typeof raw === 'object' ? raw : {});
  return { byScope };
}

export function loadTaskSessions(file = defaultTaskSessionsFile()) {
  try {
    return normalize(JSON.parse(fs.readFileSync(String(file), 'utf8')) || {});
  } catch {
    return { byScope: {} };
  }
}

export function getTaskSession(file, scope) {
  const store = loadTaskSessions(file);
  const hit = store.byScope[String(scope || '')];
  return hit && hit.sessionId ? String(hit.sessionId) : '';
}

export function saveTaskSession(file, scope, sessionId) {
  const key = String(scope || '');
  if (!key || !sessionId) throw new Error('task session scope/sessionId required');
  const store = loadTaskSessions(file);
  const now = Date.now();
  const prev = store.byScope[key] || {};
  store.byScope[key] = {
    ...prev,
    sessionId: String(sessionId),
    createdAt: Number(prev.createdAt) || now,
    lastUsedAt: now,
  };
  try {
    const target = String(file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 1), 'utf8');
    fs.renameSync(tmp, target);
  } catch { /* task session can still run if mapping write fails */ }
  return store.byScope[key];
}
