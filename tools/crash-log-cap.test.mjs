import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendCrashRecord } from '../plugins/platform-adapter/lib/crash-handlers.js';

test('crash record caps an oversized log before appending', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-crash-'));
  try {
    const file = path.join(dir, 'adapter-crash.log');
    fs.writeFileSync(file, 'x'.repeat(20), 'utf8');
    assert.equal(appendCrashRecord(file, { kind: 'test', stack: 'boom' }, { maxBytes: 10 }), true);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.length < 200);
    assert.match(text, /"kind":"test"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
