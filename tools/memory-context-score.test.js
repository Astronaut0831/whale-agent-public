'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

test('context boosts same sender but does not filter cross-context', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-context-score-'));
  const scope = 'gui:whale';
  const now = Date.now();
  const base = {
    state: 'active', ts: now, importance: 0.7, confidence: 0.8, sourceStatus: 'complete',
    quote: 'x', msgIds: ['m'], quoteVerified: true,
    origin: { session: scope, chatType: 'private', audience: scope }, privacy: 'private',
    provenance: { from: 'm', to: 'm', fromTs: now, toTs: now, count: 1, kind: 'fact-pass', confidence: 0.8 },
  };
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({
    sessions: { [scope]: { items: [
      { ...base, id: 'same', text: '蓝色羽毛球拍', context: { session: scope, chatType: 'private', platform: 'wechat', sender: 'Astronaut.' } },
      { ...base, id: 'other', text: '教练说羽毛球拍要换线', context: { session: scope, chatType: 'private', platform: 'wechat', sender: '别人' } },
    ] } },
  }), 'utf8');
  memories.setDataDir(dir);
  try {
    const r = await memories.search(scope, '羽毛球拍', {
      topK: 2, embedUrl: '',
      context: { session: scope, chatType: 'private', platform: 'wechat', sender: 'Astronaut.' },
    });
    assert.equal(r.length, 2, 'context must not hard-filter other senders');
    assert.equal(r[0].id, 'same');
    assert.ok(r[0].context >= r[1].context);
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
