'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const trace = require('./trace');

test('trace resolve prefers x-trace-id and rejects unsafe ids', () => {
  assert.equal(trace.resolve({ headers: { 'x-trace-id': 'trace_12345678' } }), 'trace_12345678');
  const generated = trace.resolve({ headers: { 'x-trace-id': 'bad id!' } });
  assert.match(generated, /^[A-Za-z0-9_-]{8,80}$/);
});

test('trace context carries current id', () => {
  trace.enterWith('trace_context_123');
  assert.equal(trace.current(), 'trace_context_123');
});

test('trace row has stable envelope', () => {
  const r = trace.row({ traceId: 'trace_12345678', event: 'error', status: 500, durationMs: 3 });
  assert.equal(r.traceId, 'trace_12345678');
  assert.equal(r.component, 'memory');
  assert.equal(r.event, 'error');
  assert.equal(r.status, 500);
  assert.equal(r.durationMs, 3);
  assert.ok(r.ts > 0);
});
