'use strict';

// Local inspection only. Never send a preview flag to a legacy restore endpoint.
const path = require('node:path');
const backup = require('../src/memoryBackup');

function preview(root) {
  return backup.listBackups(root).map(({ file, name }) => {
    try {
      return { name, ...backup.restoreFromFile(root, file, { dryRun: true }) };
    } catch {
      return { name, safe: false, invalid: true };
    }
  });
}

if (require.main === module) {
  const snapshots = preview(path.join(__dirname, '..'));
  console.log(JSON.stringify({ total: snapshots.length, safe: snapshots.filter(x => x.safe).length,
    invalid: snapshots.filter(x => x.invalid).length, snapshots }, null, 2));
}
module.exports = { preview };
