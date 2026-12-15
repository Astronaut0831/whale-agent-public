'use strict';

/** Compact fact-ledger by archiving all but the latest row per fact. Dry-run default. */

const fs = require('node:fs');
const path = require('node:path');

function plan(file) {
  const target = file || path.join(__dirname, '..', 'data', 'fact-ledger.jsonl');
  const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/).filter(Boolean);
  const byFact = new Map();
  const keep = [];
  const archive = [];
  for (const line of lines) {
    let row;
    try { row = JSON.parse(line); } catch (e) { keep.push(line); continue; }
    const key = String(row.factId || row.id || '');
    if (!key) { keep.push(line); continue; }
    const arr = byFact.get(key) || [];
    arr.push({ line, ts: Number(row.ts) || 0 });
    byFact.set(key, arr);
  }
  for (const arr of byFact.values()) {
    arr.sort((a, b) => b.ts - a.ts);
    keep.push(arr[0].line);
    for (const x of arr.slice(1)) archive.push(x.line);
  }
  return { target, lines: lines.length, keep, archive };
}

function apply(file, { backupDir } = {}) {
  const p = plan(file);
  if (!p.archive.length) return { applied: false, rows: p.lines, archiveRows: 0 };
  const dir = backupDir || path.join(path.dirname(p.target), 'backups', 'ledger-compact-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(p.target, path.join(dir, 'fact-ledger.jsonl.bak'));
  const archiveFile = path.join(dir, 'archived.jsonl');
  fs.writeFileSync(archiveFile, p.archive.join('\n') + '\n', 'utf8');
  const tmp = p.target + '.tmp';
  fs.writeFileSync(tmp, p.keep.join('\n') + '\n', 'utf8');
  fs.renameSync(tmp, p.target);
  fs.writeFileSync(path.join(dir, 'MANIFEST.json'), JSON.stringify({ rowsBefore: p.lines, rowsAfter: p.keep.length, archiveRows: p.archive.length, archiveFile, backup: dir, appliedAt: new Date().toISOString() }, null, 2), 'utf8');
  return { applied: true, rowsBefore: p.lines, rowsAfter: p.keep.length, archiveRows: p.archive.length, archiveFile, backup: dir };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--apply')) console.log(JSON.stringify(apply(args.includes('--file') ? args[args.indexOf('--file') + 1] : undefined), null, 2));
    else { const p = plan(args.includes('--file') ? args[args.indexOf('--file') + 1] : undefined); console.log(JSON.stringify({ rows: p.lines, keep: p.keep.length, archiveRows: p.archive.length }, null, 2)); }
  } catch (e) { console.error('ledger compact failed:', e.message); process.exitCode = 1; }
}

module.exports = { plan, apply };
