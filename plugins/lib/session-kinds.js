/** 显式 session kind registry：chat / task / coding。 */
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, resolveTarget } from './runtime.js';

export const SESSION_KINDS = ['chat', 'task', 'coding'];

export function defaultSessionKindsFile() {
  return path.join(repoRoot, 'data', 'session-kinds.json');
}

export function sessionKindsFile(config = {}) {
  if (config && config.sessionKindsFile) return path.resolve(String(config.sessionKindsFile));
  if (process.env.WHALE_SESSION_KINDS_FILE) return path.resolve(process.env.WHALE_SESSION_KINDS_FILE);
  return defaultSessionKindsFile();
}

function normalize(raw) {
  const bySession = raw && raw.bySession && typeof raw.bySession === 'object'
    ? raw.bySession
    : (raw && typeof raw === 'object' ? raw : {});
  return { bySession };
}

export function loadSessionKinds(file) {
  try {
    return normalize(JSON.parse(fs.readFileSync(String(file), 'utf8')) || {});
  } catch {
    return { bySession: {} };
  }
}

export function getSessionKind(sessionId, fileOrConfig = {}) {
  if (!sessionId) return '';
  const file = typeof fileOrConfig === 'string' ? fileOrConfig : sessionKindsFile(fileOrConfig);
  const store = loadSessionKinds(file);
  const hit = store.bySession[String(sessionId)];
  return hit && SESSION_KINDS.includes(hit.kind) ? hit.kind : '';
}

export function getSessionRecord(sessionId, fileOrConfig = {}) {
  if (!sessionId) return null;
  const file = typeof fileOrConfig === 'string' ? fileOrConfig : sessionKindsFile(fileOrConfig);
  const store = loadSessionKinds(file);
  const hit = store.bySession[String(sessionId)];
  if (!hit || !SESSION_KINDS.includes(hit.kind)) return null;
  return { ...hit, sessionId: String(sessionId) };
}

export function setSessionKind(sessionId, { kind, scope = '', title = '', source = '' } = {}, fileOrConfig = {}) {
  const sid = String(sessionId || '');
  if (!sid) throw new Error('sessionId required');
  if (!SESSION_KINDS.includes(kind)) throw new Error('invalid session kind: ' + kind);
  const cfg = typeof fileOrConfig === 'string' ? {} : (fileOrConfig || {});
  const nextScope = String(scope || '');
  if (kind === 'chat' && nextScope === 'gui:whale') {
    const target = String(cfg.targetSessionId || resolveTarget(cfg) || '');
    if (!target || String(target) !== sid) {
      throw new Error('gui:whale chat is only allowed for runtime target session');
    }
  }
  const file = typeof fileOrConfig === 'string' ? fileOrConfig : sessionKindsFile(fileOrConfig);
  const store = loadSessionKinds(file);
  const now = Date.now();
  const prev = store.bySession[sid] || {};
  store.bySession[sid] = {
    ...prev,
    kind,
    scope: String(scope || prev.scope || ''),
    title: String(title || prev.title || ''),
    source: String(source || prev.source || ''),
    createdAt: Number(prev.createdAt) || now,
    updatedAt: now,
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 1), 'utf8');
    fs.renameSync(tmp, file);
  } catch { /* kind registry must not block a turn */ }
  return store.bySession[sid];
}

export function removeSessionKind(sessionId, fileOrConfig = {}) {
  const sid = String(sessionId || '');
  const file = typeof fileOrConfig === 'string' ? fileOrConfig : sessionKindsFile(fileOrConfig);
  const store = loadSessionKinds(file);
  if (!store.bySession[sid]) return false;
  delete store.bySession[sid];
  try { fs.writeFileSync(file, JSON.stringify(store, null, 1), 'utf8'); } catch { /* ignore */ }
  return true;
}
