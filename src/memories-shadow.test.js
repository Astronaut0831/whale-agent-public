'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-shadow-'));
}

function cleanup(dir) {
  memories.setDataDir(path.join(__dirname, '..', 'data'));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

test('P0 shadow records would-supersede without changing behavior', async () => {
  const dir = tempDir();
  memories.setDataDir(dir);
  try {
    await memories.addMany('gui:whale', ['主人是3门课'], { embedUrl: '' });
    await memories.addMany('gui:whale', ['主人是4门课'], { embedUrl: '' });
    const lines = fs.readFileSync(path.join(dir, 'memory-shadow.jsonl'), 'utf8').trim().split(/\n/).map(JSON.parse);
    assert.ok(lines.some((x) => x.kind === 'would_supersede' && x.oldText.includes('3门')));
    assert.equal(memories.listFacts('gui:whale').filter((x) => x.state === 'active').length, 2);
  } finally {
    cleanup(dir);
  }
});

test('P1 exact duplicate NOOP and near-distinct retained', async () => {
  const dir = tempDir();
  memories.setDataDir(dir);
  try {
    await memories.addMany('gui:whale', ['主人喜欢蓝色'], { embedUrl: '' });
    await memories.addMany('gui:whale', ['主人喜欢深蓝色'], { embedUrl: '' });
    assert.equal(memories.listFacts('gui:whale').filter((x) => x.state === 'active').length, 2);
  } finally {
    cleanup(dir);
  }
});

test('P3 correction writes a ledger revision', async () => {
  const dir = tempDir();
  memories.setDataDir(dir);
  try {
    await memories.addMany('gui:whale', ['主人喜欢红色'], { embedUrl: '' });
    const r = memories.correct('gui:whale', { oldText: '红色', newText: '主人喜欢蓝色' });
    assert.equal(r.superseded, 1);
    const rows = fs.readFileSync(path.join(dir, 'fact-ledger.jsonl'), 'utf8').trim().split(/\n/).map(JSON.parse);
    assert.ok(rows.some((x) => x.op === 'correct' && x.textHash && !x.text));
  } finally {
    cleanup(dir);
  }
});
