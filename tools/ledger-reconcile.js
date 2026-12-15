'use strict';

/**
 * Reconcile memory materialization with an incomplete ledger.
 * Default dry-run. --apply only appends ledger rows; never changes memories.
 */
const fs = require('node:fs');
const path = require('node:path');
const ledger = require('../src/fact-ledger');

const dataDir = path.join(__dirname, '..', 'data');
const apply = process.argv.includes('--apply');
const memory = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
const ledgerFile = path.join(dataDir, 'fact-ledger.jsonl');
const rows = fs.existsSync(ledgerFile)
  ? fs.readFileSync(ledgerFile, 'utf8').split(/\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : [];
const latest = new Map();
for (const r of rows) if (r.factId) latest.set(String(r.factId), r);

const missing = [];
const mismatch = [];
for (const [scope, sess] of Object.entries(memory.sessions || {})) {
  for (const it of sess.items || []) {
    if (!it || !it.id) continue;
    const r = latest.get(String(it.id));
    if (!r) missing.push({ scope, item: it });
    else if (String(r.state || 'active') !== String(it.state || 'active')) mismatch.push({ scope, item: it, ledger: r });
  }
}

if (!apply) {
  console.log(JSON.stringify({ dryRun: true, missing: missing.length, mismatch: mismatch.length }, null, 2));
  process.exit(0);
}

const backup = ledgerFile + '.before-reconcile-' + Date.now();
fs.copyFileSync(ledgerFile, backup);
ledger.setDataDir(dataDir);
let added = 0;
for (const { scope, item } of missing) {
  const text = String(item.text || '');
  ledger.append({ op: 'reconcile-backfill', scope, factId: item.id, text, textHash: '', redacted: false, state: item.state || 'active', reason: 'missing-ledger-backfill', source: item.source || '' });
  added += 1;
}
for (const { scope, item, ledger: row } of mismatch) {
  const terminal = String(item.state || 'active') !== 'active';
  ledger.append({ op: 'reconcile-state', scope, factId: item.id, text: '', textHash: ledger.hash(String(item.text || '')), redacted: terminal, state: item.state || 'active', reason: 'materialized-newer-than-ledger', ledgerState: row.state || 'active', source: item.source || '' });
  added += 1;
}
console.log(JSON.stringify({ dryRun: false, added, backup }, null, 2));
