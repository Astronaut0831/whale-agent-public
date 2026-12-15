'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scan } = require('./memory-secret-scan');

test('secret scan counts patterns without exposing values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-secret-'));
  try {
    fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify({
      user: 'key sk-abcdefghijklmnop1234 token=abcdefghijklmnop',
    }) + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: {} }), 'utf8');
    const out = scan({ dataDir: dir });
    assert.equal(out.totalHits, 2);
    assert.equal(JSON.stringify(out).includes('sk-abcdefghijklmnop1234'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
