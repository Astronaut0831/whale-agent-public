'use strict';

// Private machine snapshots only. These logs may contain historical plaintext.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const extra = [
  { key: 'claims', name: 'memory-claims.jsonl', raw: true },
  { key: 'contractEvents', name: 'memory-contract-events.jsonl', raw: true },
  { key: 'ledger', name: 'fact-ledger.jsonl', raw: true },
  { key: 'corrections', name: 'memory-corrections.json' },
  { key: 'correctionCandidates', name: 'correction-candidates.json' },
  { key: 'conflicts', name: 'fact-conflicts.json' },
  { key: 'factState', name: 'memory-fact-state.json' },
];

function checksum(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function stamps(dir, items) {
  return items.map(({ name }) => {
    const stat = fs.statSync(path.join(dir, name), { throwIfNoEntry: false, bigint: true });
    return stat ? [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : '-';
  }).join('|');
}

function parseRows(text, key) {
  try {
    if (typeof text !== 'string') throw new Error();
    return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim()).map(line => {
      const row = JSON.parse(line);
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error();
      return row;
    });
  } catch { throw new Error('日志格式错误 ' + key); }
}

function manifest(files) {
  return Object.fromEntries(Object.keys(files).sort().map(k => [k, checksum(files[k])]));
}

function verify(bundle, items) {
  const { files, version = 1 } = bundle;
  if (version === 1 && !bundle.manifest && !extra.some(x => Object.hasOwn(files, x.key))) return false;
  if (version !== 2 || !bundle.manifest || Object.keys(files).some(k => !items.some(x => x.key === k)))
    throw new Error('未知或不完整的备份版本');
  const actual = manifest(files);
  if (Object.keys(actual).length !== Object.keys(bundle.manifest).length
      || Object.keys(actual).some(k => actual[k] !== bundle.manifest[k])) throw new Error('备份校验失败');
  return true;
}

// A different existing log must not be replaced or combined with a foreign history.
function conflicts(dir, files) {
  let count = 0;
  for (const item of extra) {
    const file = path.join(dir, item.name);
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim() && item.raw) continue;
    let current;
    try { current = item.raw ? raw : JSON.parse(raw); } catch { throw new Error('无法校验 ' + item.name); }
    if (!Object.hasOwn(files, item.key) || checksum(current) !== checksum(files[item.key])) count++;
  }
  return count;
}

module.exports = { extra, stamps, parseRows, manifest, verify, conflicts, checksum };
