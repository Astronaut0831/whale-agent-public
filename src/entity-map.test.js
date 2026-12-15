'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeWrite } = require('./entity-map');

test('entity map normalizes subject aliases', () => {
  assert.deepEqual(normalizeWrite({ subjectId: 'her' }), {
    subjectId: 'whale', warnings: [],
  });
});
