import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

function fixture(chatId = 'g@chatroom') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-chat-budget-apply-'));
  const runtimeFile = path.join(dir, 'runtime.json');
  const chatSessionsFile = path.join(dir, 'chat-sessions.json');
  fs.writeFileSync(runtimeFile, JSON.stringify({ guiSessionId: 'main' }));
  fs.writeFileSync(chatSessionsFile, JSON.stringify({ byChat: { [chatId]: 'group' } }));
  return { dir, runtimeFile, chatSessionsFile };
}

function fakeCtx(calls) {
  const handlers = {};
  return {
    handlers,
    ctx: {
      on: (name, fn) => { handlers[name] = fn; },
      agents: { get: () => ({ runMaintenance: async (fn) => fn(new AbortController().signal) }) },
      tokenMeter: { measure: () => ({ totalTokens: 40000 }) },
      compaction: {
        compactIfNeeded: async () => { calls.push('compact'); return { shadowedSeqs: [1] }; },
      },
      logger: { info() {}, warn() {} },
    },
  };
}

test('chat session over budget triggers pre-step compaction', async () => {
  const { dir, runtimeFile, chatSessionsFile } = fixture();
  const calls = [];
  const nextCalls = [];
  const { ctx, handlers } = fakeCtx(calls);
  try {
    apply(ctx, { runtimeFile, chatSessionsFile, maxTokens: 32000, logFile: path.join(dir, 'chat-budget.log') });
    await handlers['agent/pre-step'](
      { agent: { session: { id: 'main' }, options: {} }, signal: new AbortController().signal },
      () => nextCalls.push('next'),
    );
    assert.deepEqual(calls, ['compact']);
    assert.deepEqual(nextCalls, ['next']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('coding session is never compacted by this plugin', async () => {
  const { dir, runtimeFile, chatSessionsFile } = fixture();
  const calls = [];
  const nextCalls = [];
  const { ctx, handlers } = fakeCtx(calls);
  try {
    apply(ctx, { runtimeFile, chatSessionsFile, maxTokens: 32000, logFile: path.join(dir, 'chat-budget.log') });
    await handlers['agent/pre-step'](
      { agent: { session: { id: 'coding' }, options: {} }, signal: new AbortController().signal },
      () => nextCalls.push('next'),
    );
    assert.deepEqual(calls, []);
    assert.deepEqual(nextCalls, ['next']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('small-range compaction failure is cooled down instead of retried every step', async () => {
  const { dir, runtimeFile, chatSessionsFile } = fixture();
  const calls = [];
  const { ctx, handlers } = fakeCtx(calls);
  ctx.compaction.compactIfNeeded = async () => {
    calls.push('compact');
    throw new Error('summary is not smaller than the shadowed content (130 estimated framed tokens >= 130)');
  };
  try {
    apply(ctx, {
      runtimeFile, chatSessionsFile, maxTokens: 32000,
      logFile: path.join(dir, 'chat-budget.log'), smallRangeCooldownMs: 60000,
    });
    const session = { id: 'main', surface: { nodes: [], replaceGeneration: 0 } };
    await handlers['agent/pre-step']({ agent: { session }, signal: new AbortController().signal }, () => {});
    await handlers['agent/pre-step']({ agent: { session }, signal: new AbortController().signal }, () => {});
    assert.deepEqual(calls, ['compact']);
    const log = fs.readFileSync(path.join(dir, 'chat-budget.log'), 'utf8');
    assert.match(log, /skipped-small-range/);
    assert.doesNotMatch(log, /"kind":"failed"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('static summary mode keeps chat history as a marker, not an LLM summary', async () => {
  const { dir, runtimeFile, chatSessionsFile } = fixture();
  const calls = [];
  const { ctx } = fakeCtx(calls);
  ctx.compaction.summarize = async () => ({ summary: 'native summary' });
  try {
    apply(ctx, {
      runtimeFile, chatSessionsFile, maxTokens: 32000, summaryMode: 'static',
      logFile: path.join(dir, 'chat-budget.log'),
    });
    const out = await ctx.compaction.summarize(null, {
      session: { id: 'main' },
      options: { provider: 'deepseek-official', model: 'deepseek-flash' },
    }, new AbortController().signal);
    assert.ok(Array.isArray(out.summary));
    assert.match(out.summary[0].text, /archived/i);
    assert.match(out.summary[0].text, /memory_recall/);
    assert.equal(out.summary[0].type, 'text');
    assert.equal(out.llmStreamCall, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
