import test from 'node:test';
import assert from 'node:assert/strict';
import { helpText } from '../lib/commands.js';

const caps = new Set(['text', 'image', 'file', 'memory']);

test('owner private help lists chat commands that actually exist', () => {
  const text = helpText({ platform: 'wechat', chatType: 'private', isMaster: true, capabilities: caps });
  for (const cmd of ['/rate', '/style', '/corpus', '/listen']) {
    assert.ok(text.includes(cmd), 'help missing ' + cmd + '\n' + text);
  }
});

test('non-owner help hides owner-only style/listen commands', () => {
  const text = helpText({ platform: 'wechat', chatType: 'private', isMaster: false, capabilities: caps });
  for (const cmd of ['/rate', '/style', '/listen']) {
    assert.ok(!text.includes(cmd), 'help leaked ' + cmd + '\n' + text);
  }
});
