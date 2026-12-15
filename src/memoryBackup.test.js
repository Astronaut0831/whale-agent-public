'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const backup = require('./memoryBackup');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-backup-'));
  const data = path.join(root, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'memories.json'), JSON.stringify({ sessions: { 'gui:whale': { items: [{ id: 'f1', text: '主人喜欢蓝色' }] } } }), 'utf8');
  fs.writeFileSync(path.join(data, 'memory-episodes.jsonl'), '{"id":"e1"}\n', 'utf8');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ apiKey: 'secret-key', name: '鲸鲸' }), 'utf8');
  return { root, data };
}

test('export scrubs secrets but snapshot keeps them', () => {
  const { root } = fixture();
  try {
    const safe = backup.collect(root);
    assert.equal(safe.files.settings.apiKey, undefined);
    const full = backup.collect(root, { withSecrets: true });
    assert.equal(full.files.settings.apiKey, 'secret-key');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('snapshot can be listed and restored', () => {
  const { root } = fixture();
  try {
    const file = backup.writeSnapshot(root, 'manual');
    assert.ok(file && fs.existsSync(file));
    assert.equal(backup.listBackups(root).length >= 1, true);
    fs.writeFileSync(path.join(root, 'data', 'memories.json'), JSON.stringify({ sessions: {} }), 'utf8');
    const r = backup.restoreFromFile(root, file);
    assert.ok(r.restored.includes('memories.json'));
    const restored = JSON.parse(fs.readFileSync(path.join(root, 'data', 'memories.json'), 'utf8'));
    assert.equal(restored.sessions['gui:whale'].items[0].text, '主人喜欢蓝色');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('restore preserves existing secret when backup had scrubbed settings', () => {
  const { root } = fixture();
  try {
    const bundle = backup.collect(root); // no key
    fs.writeFileSync(path.join(root, 'data', 'settings.json'), JSON.stringify({ apiKey: 'local-key', name: '本地' }), 'utf8');
    backup.restoreFrom(root, bundle);
    const settings = JSON.parse(fs.readFileSync(path.join(root, 'data', 'settings.json'), 'utf8'));
    assert.equal(settings.apiKey, 'local-key');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('bad bundle is rejected without writing', () => {
  const { root } = fixture();
  try {
    assert.throws(() => backup.restoreFrom(root, { kind: 'wrong' }), /不是鲸鲸的记忆备份/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data', 'memories.json'), 'utf8')).sessions['gui:whale'].items.length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
