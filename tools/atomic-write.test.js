'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeFileAtomic } = require('../src/atomic-write.js');

test('atomic write replaces content without leaving a torn target or temp file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-atomic-'));
  const file = path.join(dir, 'data.json');
  try {
    writeFileAtomic(file, '{"a":1}');
    writeFileAtomic(file, '{"a":2}');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"a":2}');
    const leftovers = fs.readdirSync(dir).filter((x) => x.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
