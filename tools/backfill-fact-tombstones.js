'use strict';

/**
 * 一次性回填历史 deleted fact 的 tombstone。
 * 只写 tombstones.json，不改 memories.json。
 */

const fs = require('node:fs');
const path = require('node:path');
const memories = require('../src/memories');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const BACKUP = path.join(ROOT, '..', 'backups');
const tombFile = path.join(DATA, 'tombstones.json');

memories.setDataDir(DATA);
const before = fs.existsSync(tombFile) ? fs.readFileSync(tombFile, 'utf8') : '';
if (process.argv.includes('--apply')) {
  if (before) {
    fs.mkdirSync(BACKUP, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(BACKUP, 'tombstones.json.bak-' + stamp), before, 'utf8');
  }
  const n = memories.backfillTombstones({ by: 'master' });
  console.log(JSON.stringify({ mode: 'apply', tombstoned: n }, null, 2));
} else {
  const d = JSON.parse(fs.readFileSync(path.join(DATA, 'memories.json'), 'utf8'));
  let n = 0;
  for (const sess of Object.values(d.sessions || {})) {
    for (const it of sess.items || []) if ((it.state || 'active') === 'deleted' && it.text) n += 1;
  }
  console.log(JSON.stringify({ mode: 'dry-run', deletedFacts: n }, null, 2));
}
