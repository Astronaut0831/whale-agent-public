import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

test('memory-core writes turn/end to spool before network', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-core-spool-'));
  const handlers = {};
  let cleanup = () => {};
  const ctx = {
    on: (name, cb) => { handlers[name] = cb; },
    effect: (fn) => { cleanup = fn(); },
  };
  try {
    apply(ctx, {
      targetSessionId: 's1',
      scope: 'gui:whale',
      dataDir: dir,
      spoolDir: path.join(dir, 'spool'),
      spoolDeadDir: path.join(dir, 'dead'),
      fetchImpl: async () => ({ ok: false, status: 503 }),
    });
    assert.ok(handlers['session/event']);
    const session = {
      id: 's1',
      deriveMessages: () => [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '在' },
      ],
    };
    const event = { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' }, turn: 1 } };
    handlers['session/event'](session, event);
    const files = fs.readdirSync(path.join(dir, 'spool')).filter((x) => x.endsWith('.json'));
    assert.equal(files.length, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'spool', files[0]), 'utf8'));
    assert.equal(saved.episodeId, 's1:1');
    assert.equal(saved.user, '你好');
    handlers['session/event'](session, event);
    assert.equal(fs.readdirSync(path.join(dir, 'spool')).filter((x) => x.endsWith('.json')).length, 1);
  } finally {
    cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
