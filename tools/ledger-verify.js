'use strict';

/** 比较 ledger 最新 revision 与 memories.json 物化状态；默认只报告。 */
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '..', 'data');
const ledgerFile = path.join(dataDir, 'fact-ledger.jsonl');
const apply = process.argv.includes('--apply');

try {
  const memory = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  const latest = new Map();
  if (fs.existsSync(ledgerFile)) {
    for (const line of fs.readFileSync(ledgerFile, 'utf8').trim().split(/\n/)) {
      try {
        const r = JSON.parse(line);
        if (r.factId) latest.set(String(r.factId), r);
      } catch { /* skip bad line */ }
    }
  }
  let missing = 0;
  let mismatch = 0;
  for (const [scope, sess] of Object.entries(memory.sessions || {})) {
    for (const it of sess.items || []) {
      const r = it && it.id && latest.get(String(it.id));
      if (!r) { missing += 1; continue; }
      const want = it.state || 'active';
      if (String(r.state || 'active') !== String(want)) {
        mismatch += 1;
        if (apply) {
          it.state = r.state || 'active';
          it.validTo = Number(r.validTo) || 0;
          it.supersededAt = Number(r.validTo) || 0;
        }
      }
    }
  }
  console.log(JSON.stringify({ ledgerRows: latest.size, missing, mismatch, rebuilt: false }, null, 2));
  if (apply && mismatch) {
    console.error('refusing --apply: ledger may lag materialized state; use tools/ledger-reconcile.js --apply');
    process.exit(2);
  }
} catch (e) {
  console.error('verify failed:', e.message);
  process.exit(1);
}
