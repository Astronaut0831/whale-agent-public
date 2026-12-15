'use strict';

/** Shared trace envelope. Keep this schema small and stable. */

const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const als = new AsyncLocalStorage();

function current() {
  return als.getStore() || '';
}

function enterWith(traceId) {
  als.enterWith(sanitize(traceId) || '');
}

function sanitize(value) {
  const s = String(value || '').trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(s) ? s : '';
}

function resolve(req) {
  const h = (req && req.headers) || {};
  return sanitize(h['x-trace-id']) || sanitize(h['x-request-id']) || crypto.randomUUID();
}

function row({ traceId, component = 'memory', event = 'request', status = 0, durationMs = 0, ...extra } = {}) {
  return {
    ts: Date.now(),
    traceId: sanitize(traceId) || crypto.randomUUID(),
    component: String(component).slice(0, 40),
    event: String(event).slice(0, 80),
    status: Number(status) || 0,
    durationMs: Math.max(0, Number(durationMs) || 0),
    ...extra,
  };
}

module.exports = { sanitize, resolve, row, current, enterWith };
