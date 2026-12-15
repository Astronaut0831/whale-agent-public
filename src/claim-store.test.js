'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('./claim-store');

const base = {
  id: 'clm_1', value: '主人喜欢蓝色', subjectId: 'person_master', audience: 'owner',
  originScope: 'gui:whale', polarity: 'positive', modality: 'asserted',
  sensitivity: 'normal', status: 'shadow', confidence: 0.8, recordedAt: 1,
  evidence: [],
};

test('claim store appends valid claims once and is append-only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-claim-store-'));
  try {
    store.setDataDir(dir);
    assert.equal(store.append([base]), 1);
    assert.equal(store.append([base]), 0);
    assert.equal(store.read().length, 1);
    assert.equal(store.read()[0].id, 'clm_1');
    assert.equal(store.search({ q: '蓝色' }).length, 1);
    assert.equal(store.search({ q: '绿色' }).length, 0);
    assert.equal(store.search({ scope: 'gui:whale' }).length, 1);
    assert.equal(store.search({ status: 'shadow' }).length, 1);
    assert.equal(store.search({ status: 'active' }).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('claim store rejects invalid claims before writing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-claim-store-bad-'));
  try {
    store.setDataDir(dir);
    assert.throws(() => store.append([{ ...base, id: 'clm_bad', confidence: 2 }]), /invalid claim/);
    assert.equal(fs.existsSync(path.join(dir, 'memory-claims.jsonl')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
