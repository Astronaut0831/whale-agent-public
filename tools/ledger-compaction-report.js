'use strict';

/** Read-only ledger compaction report. Never rewrites or deletes rows. */

const fs = require('node:fs');
const path = require('node:path');

function report(file, { keepPerFact = 1 } = {}) {
  const target = file || path.join(__dirname, '..', 'data', 'fact-ledger.jsonl');
  const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/).filter(Boolean);
  const byFact = new Map();
  let parsed = 0;
  let invalid = 0;
  for (const line of lines) {
    let row;
    try { row = JSON.parse(line); } catch { invalid += 1; continue; }
    parsed += 1;
    const id = String(row.factId || '');
    if (!id) continue;
    if (!byFact.has(id)) byFact.set(id, []);
    byFact.get(id).push({ line, ts: Number(row.ts || row.at || 0) });
  }
  let archiveRows = 0;
  let archiveBytes = 0;
  for (const rows of byFact.values()) {
    rows.sort((a, b) => b.ts - a.ts);
    for (const r of rows.slice(keepPerFact)) {
      archiveRows += 1;
      archiveBytes += Buffer.byteLength(r.line) + 1;
    }
  }
  return {
    rows: lines.length,
    parsed,
    invalid,
    facts: byFact.size,
    archiveRows,
    archiveBytes,
    keepPerFact,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--file');
  try {
    console.log(JSON.stringify(report(i >= 0 ? args[i + 1] : undefined), null, 2));
  } catch (e) {
    console.error('ledger compaction report failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { report };
