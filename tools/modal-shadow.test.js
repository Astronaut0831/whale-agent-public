'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVerdict } = require('./modal-shadow');

test('modal shadow parses only valid verdicts', () => {
  assert.deepEqual(parseVerdict('{"modality":"quoted","conditions":[]}'), { modality: 'quoted', conditions: [] });
  assert.deepEqual(parseVerdict('```json\n{"modality":"hypothetical","conditions":["如果周末"]}\n```'), { modality: 'hypothetical', conditions: ['如果周末'] });
  assert.equal(parseVerdict('{"modality":"bad"}'), null);
  assert.equal(parseVerdict('no json'), null);
});
