import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, isInjectedContext, lastTurn } from '../index.js';

function harness() {
  let handler;
  let cleanup = () => {};
  const ctx = { on: (name, fn) => { if (name === 'session/event') handler = fn; }, effect: (fn) => { cleanup = fn(); } };
  return { ctx, fire: (session, event) => handler(session, event), stop: () => cleanup() };
}

const EVENT = { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } };
const SESSION = (id) => ({
  id,
  deriveMessages: () => [{ role: 'user', content: '你好' }, { role: 'assistant', content: '在呢' }],
});

test('非目标 GUI session 不写 episode', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-obs-other-'));
  const h = harness();
  try {
    apply(h.ctx, { targetSessionId: 'session-target', scope: 'gui:whale', memoryUrl: 'http://memory', dataDir: dir, spoolDir: path.join(dir, 'spool'), fetchImpl: async () => ({ ok: true }) });
    h.fire(SESSION('session-other'), EVENT);
    const spool = path.join(dir, 'spool');
    assert.equal(fs.existsSync(spool) ? fs.readdirSync(spool).length : 0, 0);
  } finally { h.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('目标 GUI session 先把配置的 scope 写进 spool', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-obs-target-'));
  const h = harness();
  try {
    apply(h.ctx, { targetSessionId: 'session-target', scope: 'gui:whale', memoryUrl: 'http://memory', dataDir: dir, spoolDir: path.join(dir, 'spool'), fetchImpl: async () => ({ ok: true }) });
    h.fire(SESSION('session-target'), EVENT);
    const files = fs.readdirSync(path.join(dir, 'spool')).filter((x) => x.endsWith('.json'));
    assert.equal(files.length, 1);
    const body = JSON.parse(fs.readFileSync(path.join(dir, 'spool', files[0]), 'utf8'));
    assert.equal(body.scope, 'gui:whale');
    assert.equal(body.user, '你好');
    assert.equal(body.assistant, '在呢');
  } finally { h.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('GUI 运行时上下文不会被当成用户原话', () => {
  const injected = [
    'Time sampled while preparing turn 7, step 1: 2026-11-03T01:36:40+08:00[Asia/Shanghai]',
    'Browser time zone for this request: Asia/Shanghai.',
    'Elapsed since the preceding model-visible message: 25m 46s.',
  ].join('\n');
  assert.equal(isInjectedContext(injected), true);
  const turn = lastTurn([
    { role: 'user', content: '只回复：broker已接通' },
    { role: 'assistant', content: 'broker已接通' },
    { role: 'user', content: injected },
  ]);
  assert.equal(turn.user, '只回复：broker已接通');
  assert.equal(turn.assistant, 'broker已接通');
});

test('compaction summary 不会被当成用户原话写进记忆', () => {
  const checkpoint = {
    role: 'user',
    source: { kind: 'compact-checkpoint', compactionId: 'c1' },
    content: 'This is an automatically generated checkpoint condensing an earlier span of the conversation.',
  };
  assert.equal(isInjectedContext(checkpoint.content, checkpoint), true);
  const turn = lastTurn([
    { role: 'user', content: '我喜欢手冲咖啡' },
    { role: 'assistant', content: '好' },
    checkpoint,
  ]);
  assert.equal(turn.user, '我喜欢手冲咖啡');
  assert.equal(turn.assistant, '好');
});

test('群消息由 adapter 逐条写 episode，memory-core 不重复写 turn', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-obs-group-'));
  const h = harness();
  try {
    apply(h.ctx, {
      targetSessionId: 'session-target',
      scope: 'qq:g:100000001',
      memoryUrl: 'http://memory',
      dataDir: dir,
      spoolDir: path.join(dir, 'spool'),
      fetchImpl: async () => ({ ok: true }),
    });
    const session = {
      id: 'session-target',
      deriveMessages: () => [
        {
          role: 'user',
          content: '甲：旧消息一\n\n乙：旧消息二\n\n丙：现在这条\n\n第二段没有昵称',
        },
        { role: 'assistant', content: '收到' },
      ],
    };
    h.fire(session, EVENT);
    const files = fs.existsSync(path.join(dir, 'spool'))
      ? fs.readdirSync(path.join(dir, 'spool')).filter((x) => x.endsWith('.json'))
      : [];
    assert.equal(files.length, 0);
  } finally { h.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
