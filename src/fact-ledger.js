'use strict';

/** Append-only fact revision log. Never used for read decisions yet. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let DATA_DIR = path.join(__dirname, '..', 'data');

function hashText(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function setDataDir(dir) {
  if (dir) DATA_DIR = String(dir);
}

function file() {
  return path.join(DATA_DIR, 'fact-ledger.jsonl');
}

function append(entry = {}, staged) {
  try {
    const row = { v: 1, ts: Date.now(), ...entry };
    if (staged) { staged.push(row); return row; }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(file(), JSON.stringify(row) + '\n', 'utf8');
    return row;
  } catch { return null; }
}

function transition(item, { state, scope = '', reason = '', op = 'state', invalidatedBy = '', newText = '' } = {}, staged) {
  if (!item) return null;
  const terminal = state && state !== 'active';
  const text = terminal ? '' : String(item.text || '');
  const textHash = terminal ? hashText(item.text + '\n' + newText) : '';
  // Event-first：ledger 写失败时绝不改 state。
  const row = append({ op, scope, factId: item.id || '', text, textHash, redacted: terminal, state, reason, invalidatedBy }, staged);
  if (!row) return null;
  const now = Date.now();
  item.state = state;
  item.stateAt = now;
  if (state === 'active') {
    item.validTo = 0;
    item.supersededAt = 0;
    item.invalidatedBy = '';
  } else {
    item.validTo = now;
    item.supersededAt = now;
    if (invalidatedBy) item.invalidatedBy = invalidatedBy;
  }
  if (reason) item.reason = reason;
  return item;
}

module.exports = { setDataDir, append, transition, hash: hashText, file };
