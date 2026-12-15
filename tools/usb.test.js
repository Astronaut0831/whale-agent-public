'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { backupNow } = require('../src/usb');

test('quietMissing suppresses USB-not-present warning', () => {
  const warnings = [];
  const dir = path.join(os.tmpdir(), 'whale-missing-usb-' + Date.now());
  const r = backupNow(dir, {
    quietMissing: true,
    logger: { info() {}, warn: (m) => warnings.push(m) },
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /目录不存在/);
  assert.equal(warnings.length, 0);
});

test('manual backup still reports missing USB', () => {
  const warnings = [];
  const dir = path.join(os.tmpdir(), 'whale-missing-usb-manual-' + Date.now());
  const r = backupNow(dir, {
    logger: { info() {}, warn: (m) => warnings.push(m) },
  });
  assert.equal(r.ok, false);
  assert.equal(warnings.length, 1);
});
