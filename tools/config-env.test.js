'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig, resolveRuntime, loadSettings } = require('../src/config.js');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-config-'));
}

test('default identity is 哦鲸鲸 / 22', () => {
  const root = tmpRoot();
  try {
    const cfg = loadConfig({ root, env: {} });
    assert.equal(cfg.persona.name, '哦鲸鲸');
    assert.equal(cfg.persona.age, 22);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('inbound gateway tokens can come from environment', () => {
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ gateway: { wechat: { inboundToken: 'file-token' } } }), 'utf8');
    const cfg = loadConfig({ root, env: { WHALE_WECHAT_INBOUND_TOKEN: 'env-token' } });
    assert.equal(cfg.gateway.wechat.inboundToken, 'env-token');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('provider API key can come from environment when files have no key', () => {
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ provider: 'deepseek', deepseek: { apiKey: '' } }), 'utf8');
    fs.writeFileSync(path.join(root, 'data', 'settings.json'), JSON.stringify({ provider: 'deepseek' }), 'utf8');
    const cfg = loadConfig({ root, env: { DEEPSEEK_API_KEY: 'test-env-key' } });
    const rt = resolveRuntime(cfg);
    assert.equal(rt.apiKey, 'test-env-key');
    assert.equal(rt.keys.deepseek, 'test-env-key');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('corrupt settings file is preserved instead of silently overwritten', () => {
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ provider: 'deepseek' }), 'utf8');
    fs.writeFileSync(path.join(root, 'data', 'settings.json'), '{broken', 'utf8');
    const cfg = loadConfig({ root, env: {} });
    assert.deepEqual(loadSettings(cfg), {});
    const preserved = fs.readdirSync(path.join(root, 'data')).filter((x) => x.startsWith('settings.json.corrupt-'));
    assert.equal(preserved.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
