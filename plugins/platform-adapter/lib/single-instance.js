import fs from 'node:fs';
import path from 'node:path';

export function isProcessAlive(pid) {
  try { process.kill(Number(pid), 0); return true; } catch { return false; }
}

/**
 * Acquire a PID file for a single adapter instance.
 * A stale PID file (dead holder) is replaced; an alive holder returns ok:false.
 */
export function acquireSingleInstance(file, { pid = process.pid, isAlive = isProcessAlive } = {}) {
  let holder = 0;
  try { holder = Number(JSON.parse(fs.readFileSync(file, 'utf8')).pid) || 0; } catch { holder = 0; }
  if (holder && holder !== Number(pid) && isAlive(holder)) {
    return { ok: false, holder, release: () => {} };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify({ pid: Number(pid), at: Date.now() }), 'utf8');
  fs.renameSync(file + '.tmp', file);
  let held = true;
  return {
    ok: true,
    holder: Number(pid),
    release() {
      if (!held) return;
      held = false;
      try {
        const cur = Number(JSON.parse(fs.readFileSync(file, 'utf8')).pid) || 0;
        if (cur === Number(pid)) fs.unlinkSync(file);
      } catch (e) { console.error('[adapter] pid lock release failed:', e && e.message); }
    },
  };
}
