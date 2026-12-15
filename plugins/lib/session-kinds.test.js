import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getSessionKind, getSessionRecord, setSessionKind, removeSessionKind, loadSessionKinds,
} from './session-kinds.js';

test('session kind persists and is queryable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-kind-'));
  const file = path.join(dir, 'session-kinds.json');
  try {
    setSessionKind('s1', { kind: 'chat', scope: 'gui:whale', title: '鲸鲸', source: 'test' }, { sessionKindsFile: file, targetSessionId: 's1' });
    setSessionKind('s2', { kind: 'task', scope: 'task:wechat:u:x', source: 'test' }, file);
    assert.equal(getSessionKind('s1', file), 'chat');
    assert.equal(getSessionKind('s2', file), 'task');
    assert.equal(getSessionRecord('s1', file).scope, 'gui:whale');
    assert.deepEqual(Object.keys(loadSessionKinds(file).bySession).sort(), ['s1', 's2']);
    assert.equal(removeSessionKind('s2', file), true);
    assert.equal(getSessionKind('s2', file), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('gui:whale chat is rejected for non-target session', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-kind-guard-'));
  const file = path.join(dir, 'session-kinds.json');
  try {
    assert.throws(
      () => setSessionKind('impostor', { kind: 'chat', scope: 'gui:whale' }, { sessionKindsFile: file, targetSessionId: 'main' }),
      /only allowed for runtime target/,
    );
    assert.equal(getSessionKind('impostor', file), '');
    setSessionKind('main', { kind: 'chat', scope: 'gui:whale', title: '鲸鲸' }, { sessionKindsFile: file, targetSessionId: 'main' });
    assert.equal(getSessionKind('main', file), 'chat');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid kind is rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-kind-'));
  try {
    assert.throws(() => setSessionKind('s1', { kind: 'unknown' }, path.join(dir, 'k.json')), /invalid session kind/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
