'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['plugins/platform-adapter/lib', 'plugins/lib'];
const LIMIT = 480;

test('extracted lib modules stay below the 480-line ceiling', () => {
  const offenders = [];
  for (const rel of DIRS) {
    const dir = path.join(ROOT, rel);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.js')) continue;
      const file = path.join(dir, name);
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).length - 1;
      if (lines >= LIMIT) offenders.push(`${path.relative(ROOT, file)}: ${lines}`);
    }
  }
  assert.deepEqual(offenders, [], `lib modules must stay below ${LIMIT} lines:\n` + offenders.join('\n'));
});
