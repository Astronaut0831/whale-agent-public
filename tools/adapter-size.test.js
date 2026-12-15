'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('platform adapter stays below the agreed 3350-line ceiling', () => {
  const file = path.join(__dirname, '..', 'plugins', 'platform-adapter', 'index.js');
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).length - 1;
  assert.ok(lines < 3350, `adapter grew to ${lines} lines; extract a module before adding more`);
});
