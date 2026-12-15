'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { markLegacyFacts } = require('./mark-legacy-digest-facts');

test('legacy digest facts are marked without changing active state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-legacy-'));
  const file = path.join(dir, 'memories.json');
  fs.writeFileSync(file, JSON.stringify({
    sessions: {
      s1: { items: [
        { text: 'old digest', source: '摘要', state: 'active' },
        { text: 'new fact', source: 'fact-pass', state: 'active' },
      ] },
    },
  }));
  try {
    const result = markLegacyFacts(file, { apply: true });
    assert.equal(result.total, 1);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.sessions.s1.items[0].source, 'legacy-digest');
    assert.equal(data.sessions.s1.items[0].legacy, true);
    assert.equal(data.sessions.s1.items[0].state, 'active');
    assert.equal(data.sessions.s1.items[1].source, 'fact-pass');
    assert.ok(result.backup && fs.existsSync(result.backup));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
