'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { runEpisodeRawMaintenance } = require('./episode-raw-maintenance');
const { readEpisodes } = require('./episode-runtime');

const DAY = 86400000;

test('raw 超期归档为 gzip，读取层仍能取全文', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-raw-maint-'));
  const hash = 'b'.repeat(64);
  const full = '证据'.repeat(500);
  fs.mkdirSync(path.join(dir, 'episode-raw'), { recursive: true });
  const raw = path.join(dir, 'episode-raw', hash + '.json');
  fs.writeFileSync(raw, JSON.stringify({ user: full, assistant: '好' }), 'utf8');
  const old = new Date(Date.now() - 31 * DAY);
  fs.utimesSync(raw, old, old);
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify({
    id: 'ep-1', scope: 'gui:whale', user: '预览', assistant: '好', ts: 1,
    rawRef: 'episode-raw/' + hash + '.json', contentHash: hash,
  }) + '\n', 'utf8');
  try {
    const r = runEpisodeRawMaintenance({ dataDir: dir, rawRetentionDays: 30, archiveRetentionDays: 180 });
    assert.equal(r.archived, 1);
    assert.equal(fs.existsSync(raw), false);
    const gz = path.join(dir, 'episode-raw-archive', hash + '.json.gz');
    assert.equal(fs.existsSync(gz), true);
    assert.equal(JSON.parse(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8')).user, full);
    const [ep] = readEpisodes(path.join(dir, 'memory-episodes.jsonl'));
    assert.equal(ep.user, full);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('archive 超期删除', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-raw-archive-'));
  const archiveDir = path.join(dir, 'episode-raw-archive');
  fs.mkdirSync(archiveDir, { recursive: true });
  const file = path.join(archiveDir, 'c'.repeat(64) + '.json.gz');
  fs.writeFileSync(file, zlib.gzipSync('{}'));
  const old = new Date(Date.now() - 181 * DAY);
  fs.utimesSync(file, old, old);
  try {
    const r = runEpisodeRawMaintenance({ dataDir: dir, rawRetentionDays: 30, archiveRetentionDays: 180 });
    assert.equal(r.deleted, 1);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
