#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TARGETS = [
  { file: 'data/memory-contract-shadow.jsonl', maxBytes: 64 * 1024 * 1024 },
  { file: 'data/bridge-hang.log', maxBytes: 32 * 1024 * 1024 },
  { file: 'data/bridge-crash.log', maxBytes: 8 * 1024 * 1024 },
  { file: 'data/adapter-crash.log', maxBytes: 8 * 1024 * 1024 },
];

function rotateIfNeeded(file, maxBytes, { dryRun = true } = {}) {
  let size = 0;
  try { size = fs.statSync(file).size; } catch (e) {
    if (e && e.code === 'ENOENT') return { rotated: false, reason: 'missing' };
    return { rotated: false, failed: true, reason: String(e && e.message || e) };
  }
  if (size <= maxBytes) return { rotated: false, reason: 'under-limit', size };
  const rotatedTo = file + '.1';
  if (dryRun) return { rotated: false, planned: true, size, rotatedTo };
  try {
    fs.rmSync(rotatedTo, { force: true });
    fs.renameSync(file, rotatedTo);
    fs.writeFileSync(file, '', 'utf8');
    return { rotated: true, size, rotatedTo };
  } catch (e) {
    return { rotated: false, failed: true, reason: String(e && e.message || e), size };
  }
}

function main(argv = process.argv.slice(2)) {
  const apply = argv.includes('--apply');
  const results = [];
  for (const t of TARGETS) {
    const file = path.join(ROOT, t.file);
    results.push({ file: t.file, ...rotateIfNeeded(file, t.maxBytes, { dryRun: !apply }) });
  }
  console.log(JSON.stringify({ apply, results }, null, 2));
  if (results.some((x) => x.failed)) process.exitCode = 1;
  return results;
}

if (require.main === module) main();

module.exports = { rotateIfNeeded, TARGETS };
