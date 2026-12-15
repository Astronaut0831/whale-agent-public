'use strict';

/** 从 memories.json 建立 ledger 基线；默认 dry-run。 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const dataDir = path.join(__dirname, '..', 'data');
const apply = process.argv.includes('--apply');
const hash = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex');
const ledgerFile = path.join(dataDir, 'fact-ledger.jsonl');

try {
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  let n = 0;
  const rows = [];
  for (const [scope, sess] of Object.entries(raw.sessions || {})) {
    for (const it of sess.items || []) {
      if (!it || !it.id) continue;
      const terminal = (it.state || 'active') !== 'active';
      rows.push({
        v: 1, ts: Number(it.recordedAt) || Number(it.ts) || Date.now(),
        op: 'bootstrap', scope, factId: it.id,
        text: terminal ? '' : String(it.text || ''),
        textHash: terminal ? hash(it.text) : '',
        redacted: terminal, state: it.state || 'active',
        validFrom: Number(it.validFrom) || Number(it.ts) || 0,
        validTo: Number(it.validTo) || 0,
        reason: 'bootstrap',
      });
      n += 1;
    }
  }
  console.log('bootstrap rows:', n);
  if (!apply) {
    console.log('dry-run; rerun with --apply');
    process.exit(0);
  }
  if (fs.existsSync(ledgerFile)) {
    console.error('ledger already exists; refusing to overwrite');
    process.exit(1);
  }
  fs.writeFileSync(ledgerFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  console.log('written:', ledgerFile);
} catch (e) {
  console.error('bootstrap failed:', e.message);
  process.exit(1);
}
