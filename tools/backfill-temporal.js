'use strict';

/** 回填 validFrom/validTo/recordedAt/supersededAt/invalidatedBy。默认 dry-run。 */
const fs = require('node:fs');
const path = require('node:path');
const memories = require('../src/memories');

const dataDir = path.join(__dirname, '..', 'data');
const apply = process.argv.includes('--apply');
try {
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  let missing = 0;
  for (const sess of Object.values(raw.sessions || {})) {
    for (const it of sess.items || []) {
      if (it && it.validFrom === undefined) missing += 1;
    }
  }
  console.log('missing temporal fields:', missing);
  if (!apply) {
    console.log('dry-run; rerun with --apply');
    process.exit(0);
  }
  memories.setDataDir(dataDir);
  const n = memories.backfillTemporal();
  console.log('backfilled:', n);
} catch (e) {
  console.error('backfill failed:', e.message);
  process.exit(1);
}
