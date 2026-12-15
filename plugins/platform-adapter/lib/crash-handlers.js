import fs from 'node:fs';
import path from 'node:path';

export function appendCrashRecord(file, { kind, stack }, { maxBytes = 8 * 1024 * 1024 } = {}) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.statSync(file).size > maxBytes) fs.writeFileSync(file, '', 'utf8');
    } catch { /* missing file is normal */ }
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), kind, stack }) + '\n', 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function installCrashHandlers({ repoRoot } = {}) {
  const profileRuntime = process.argv.some((x) => x === '--profile') || Boolean(process.env.DSH_PROFILE);
  if (!profileRuntime || process.env.NODE_TEST_CONTEXT || process.env.WHALE_NO_CRASH_HANDLER === '1') return false;
  if (globalThis.__whaleAdapterCrashHandlers) return false;
  if (!repoRoot) return false;
  globalThis.__whaleAdapterCrashHandlers = true;
  const file = path.join(repoRoot, 'data', 'adapter-crash.log');
  const record = (kind, err) => {
    const stack = String((err && (err.stack || err.message)) || err || '').slice(0, 4000)
      .replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***')
      .replace(/Bearer\s+\S+/gi, 'Bearer ***');
    appendCrashRecord(file, { kind, stack });
    console.error('[adapter]', kind, stack);
  };
  process.on('uncaughtException', (err) => { record('uncaughtException', err); process.exit(1); });
  process.on('unhandledRejection', (err) => { record('unhandledRejection', err); process.exit(1); });
  return true;
}
