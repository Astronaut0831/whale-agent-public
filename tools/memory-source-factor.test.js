'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

test('complete source outranks legacy-missing on same query', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-source-factor-'));
  const scope = 'gui:whale';
  const now = Date.now();
  const base = {
    state: 'active', ts: now, importance: 0.7, confidence: 0.8,
    origin: { session: scope, chatType: 'private', audience: scope }, privacy: 'private',
    provenance: { from: 'm1', to: 'm1', fromTs: now, toTs: now, count: 1, kind: 'fact-pass', confidence: 0.8 },
  };
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({
    sessions: { [scope]: { items: [
      { ...base, id: 'complete', text: '蓝色羽毛球拍', sourceStatus: 'complete', quote: '蓝色羽毛球拍', msgIds: ['m1'], quoteVerified: true },
      { ...base, id: 'legacy', text: '羽毛球教练姓王', sourceStatus: 'legacy-missing', quote: '', msgIds: [], quoteVerified: false, provenance: { ...base.provenance, from: '' } },
    ] } },
  }), 'utf8');
  memories.setDataDir(dir);
  try {
    const r = await memories.search(scope, '羽毛球 蓝色 教练', { topK: 2, embedUrl: '' });
    assert.equal(r[0].id, 'complete', JSON.stringify(r.map((x) => ({ id: x.id, score: x.score, f: x.sourceFactor }))));
    assert.equal(r.find((x) => x.id === 'complete').sourceFactor, 1);
    assert.ok(!r.find((x) => x.id === 'legacy'), 'legacy-missing must not outrank complete');
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
