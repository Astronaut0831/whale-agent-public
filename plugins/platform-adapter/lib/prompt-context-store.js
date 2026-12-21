import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function contextFile(dir, sessionId) {
  const safe = crypto.createHash('sha1').update(String(sessionId || '')).digest('hex');
  return path.join(dir, safe + '.json');
}

export function writePromptContext(dataDir, sessionId, text, { maxChars = 12000, recallQuery, log = () => {} } = {}) {
  try {
    if (!sessionId) return false;
    if (!fs.existsSync(path.join(dataDir, 'prompt-context-ready'))) return false;
    const dir = path.join(dataDir, 'prompt-context');
    fs.mkdirSync(dir, { recursive: true });
    const file = contextFile(dir, sessionId);
    fs.writeFileSync(file + '.tmp', JSON.stringify({ recallQuery: typeof recallQuery === 'string' ? recallQuery.slice(-1000) : undefined, text: String(text || '').slice(0, maxChars), at: Date.now() }), 'utf8');
    fs.renameSync(file + '.tmp', file);
    return true;
  } catch (e) {
    log({ kind: 'prompt-context-write-fail', error: String(e && e.message || e).slice(0, 200) });
    return false;
  }
}

export function appendPromptContext(dataDir, sessionId, text, opts = {}) {
  try {
    const file = contextFile(path.join(dataDir, 'prompt-context'), sessionId);
    const row = JSON.parse(fs.readFileSync(file, 'utf8'));
    return writePromptContext(dataDir, sessionId, [String(row.text || ''), String(text || '')].filter(Boolean).join('\n\n'), { recallQuery: row.recallQuery, ...opts });
  } catch {
    return false;
  }
}
