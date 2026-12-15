'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scan } = require('./silent-catch-report.js');

test('production silent catch count does not grow past the baseline', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'silent-catch-baseline.json'), 'utf8'));
  const result = scan();
  assert.ok(result.total <= baseline.count, `silent catches grew: ${result.total} > ${baseline.count}\n` + result.files.slice(0, 10).map((x) => x.count + ' ' + x.file).join('\n'));
});
