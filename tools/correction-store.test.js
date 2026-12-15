'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('./correction-store');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-correction-'));
}

test('correction candidate requires at least one side', () => {
  const dir = tmp();
  try {
    assert.throws(() => store.propose(dir, { scope: 'qq:g:1' }), /required/);
    const newOnly = store.propose(dir, { scope: 'qq:g:1', newFact: '应该是绿色' });
    assert.equal(newOnly.candidate.status, 'pending');
    assert.equal(newOnly.candidate.oldHint, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('correction candidate rejects multi-speaker transcript blocks', () => {
  const dir = tmp();
  try {
    assert.throws(() => store.propose(dir, {
      scope: 'qq:g:1',
      oldHint: '旧值',
      newFact: '甲：第一句\n\n乙：第二句',
    }), /transcript/);
    assert.throws(() => store.propose(dir, {
      scope: 'qq:g:1',
      oldHint: '旧值',
      newFact: '群聊 QQ 744249866：一整段',
    }), /transcript/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clean correction candidate is stored once', () => {
  const dir = tmp();
  try {
    const first = store.propose(dir, {
      scope: 'qq:g:1',
      oldHint: '旧值',
      newFact: '新值',
      evidence: '明确纠正',
      confidence: 0.8,
    });
    assert.equal(first.existing, false);
    const again = store.propose(dir, {
      scope: 'qq:g:1',
      oldHint: '旧值',
      newFact: '新值',
    });
    assert.equal(again.existing, true);
    assert.equal(store.list(dir).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
