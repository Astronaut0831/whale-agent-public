'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

for (const name of ['config.example.json', 'config.json']) {
  test(`gateway tokens stay out of ${name}`, () => {
    const file = path.join(ROOT, name);
    if (name === 'config.json' && !fs.existsSync(file)) return;
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
    const gateway = cfg.gateway || {};
    assert.equal(Boolean(gateway.wechat && gateway.wechat.inboundToken), false,
      'gateway.wechat.inboundToken must come from WHALE_WECHAT_INBOUND_TOKEN');
    assert.equal(Boolean(gateway.douyin && gateway.douyin.inboundToken), false,
      'gateway.douyin.inboundToken must come from WHALE_DOUYIN_INBOUND_TOKEN');
  });
}
