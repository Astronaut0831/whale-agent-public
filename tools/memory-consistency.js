'use strict';

// Read-only: no store initialization, writable HTTP client or plaintext output.
const path = require('node:path');
const backup = require('../src/memoryBackup');

function check(root) {
  const bundle = backup.collectSnapshot(root);
  const plan = backup.consistency(bundle.files);
  return { ...plan.counts, sharedOrigins: plan.sharedOrigins.size, historicalCorrections: plan.corrections.size };
}

if (require.main === module) {
  try { console.log(JSON.stringify(check(path.join(__dirname, '..')), null, 2)); }
  catch { console.error('Consistency check failed. Inspect local file structure and concurrent writers.'); process.exitCode = 1; }
}

module.exports = { check };
