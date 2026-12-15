'use strict';

/** Retention policy/report. Never deletes backups; apply only temp scratch. */

const fs = require('node:fs');
const path = require('node:path');

const POLICY = {
  version: 1,
  backups: { keepDays: 30, note: 'manual only; never auto-delete' },
  logs: { keepDays: 14, note: 'rotate/delete only with explicit apply' },
  shadows: { keepDays: 7, note: 'derived files' },
  mediaTemp: { keepDays: 1, note: 'safe scratch' },
  promptContext: { keepDays: 1, note: 'consumed scratch' },
};

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    let st;
    try { st = fs.statSync(p); } catch (e) { continue; }
    if (st.isDirectory()) out.push(...walk(p));
    else out.push({ path: p, size: st.size, mtimeMs: st.mtimeMs });
  }
  return out;
}

function report({ dataDir = path.join(__dirname, '..', 'data'), now = Date.now() } = {}) {
  const groups = {
    backups: path.join(dataDir, 'backups'),
    logs: dataDir,
    shadows: dataDir,
    mediaTemp: path.join(dataDir, 'media-temp'),
    promptContext: path.join(dataDir, 'prompt-context'),
  };
  const rows = {};
  for (const [name, dir] of Object.entries(groups)) {
    if (name === 'logs' || name === 'shadows') {
      const files = walk(dir).filter((f) => name === 'logs' ? /\.log$/i.test(f.path) : /shadow.*\.jsonl$|modal-shadow.*\.jsonl$|-shadow\.jsonl$/i.test(f.path));
      const old = files.filter((f) => now - f.mtimeMs > POLICY[name].keepDays * 86400000);
      rows[name] = { files: files.length, bytes: files.reduce((a, f) => a + f.size, 0), oldFiles: old.length, oldBytes: old.reduce((a, f) => a + f.size, 0) };
    } else {
      const files = walk(dir);
      const old = files.filter((f) => now - f.mtimeMs > POLICY[name].keepDays * 86400000);
      rows[name] = { files: files.length, bytes: files.reduce((a, f) => a + f.size, 0), oldFiles: old.length, oldBytes: old.reduce((a, f) => a + f.size, 0) };
    }
  }
  return { policy: POLICY, groups: rows };
}

function ensurePolicy(dataDir = path.join(__dirname, '..', 'data')) {
  const file = path.join(dataDir, 'retention.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(POLICY, null, 2), 'utf8');
  return file;
}

function applyScratch({ dataDir = path.join(__dirname, '..', 'data'), now = Date.now() } = {}) {
  const groups = [path.join(dataDir, 'media-temp'), path.join(dataDir, 'prompt-context')];
  let removed = 0;
  let bytes = 0;
  for (const dir of groups) {
    for (const f of walk(dir)) {
      if (now - f.mtimeMs <= POLICY.mediaTemp.keepDays * 86400000) continue;
      try { fs.unlinkSync(f.path); removed += 1; bytes += f.size; } catch (e) { console.error('[retention] unlink failed:', f.path, e.message); }
    }
  }
  return { removed, bytes };
}

if (require.main === module) {
  try {
    const dataDir = (process.argv.find((a) => a.startsWith('--data-dir=')) || '').slice('--data-dir='.length) || undefined;
    const file = ensurePolicy(dataDir);
    if (process.argv.includes('--apply-scratch')) console.log(JSON.stringify({ policyFile: file, applied: applyScratch({ dataDir }) }, null, 2));
    else console.log(JSON.stringify({ policyFile: file, ...report({ dataDir }) }, null, 2));
  } catch (e) { console.error('retention report failed:', e.message); process.exitCode = 1; }
}

module.exports = { POLICY, report, ensurePolicy, applyScratch };
