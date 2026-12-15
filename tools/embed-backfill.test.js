'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

test('backfillEmbeddings fills missing vectors and status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-embed-backfill-'));
  const scope = 'gui:whale';
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({
    sessions: { [scope]: { items: [
      { id: 'a', text: '甲喜欢羽毛球', state: 'active', ts: 1 },
      { id: 'b', text: '乙喜欢跑步', state: 'active', ts: 2, vector: 'b64:AA==' },
    ] } },
  }), 'utf8');
  memories.setDataDir(dir);
  try {
    const r = await memories.backfillEmbeddings({
      embedUrl: 'http://fake', embedImpl: async (texts) => texts.map(() => [0.1, 0.2, 0.3]),
    });
    assert.equal(r.candidates, 1);
    assert.equal(r.done, 1);
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'memories.json'), 'utf8'));
    const a = data.sessions[scope].items.find((x) => x.id === 'a');
    assert.ok(String(a.vector).startsWith('b64:'));
    assert.equal(a.embedStatus, 'done');
    assert.equal(a.embedDim, 3);
    assert.ok(a.embeddedAt > 0);
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
