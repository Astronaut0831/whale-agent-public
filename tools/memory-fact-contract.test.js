'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkFact, audit } = require('./memory-fact-contract');

test('fact contract checks required active fields', () => {
  assert.deepEqual(checkFact({ id: 'f1', text: 'ok', scope: 'qq:g:1', state: 'active' }, 'qq:g:1'), []);
  assert.ok(checkFact({ id: '', text: '', state: 'bogus' }, '').includes('missing_id'));
  assert.ok(checkFact({ id: 'f', text: 'x', state: 'active' }, '').includes('missing_scope'));
  assert.ok(checkFact({ id: 'f', text: 'x', state: 'bogus' }, 's').includes('bad_state'));
  assert.ok(checkFact({ id: 'f', text: 'x', state: 'active', sourceStatus: 'weird' }, 's').includes('bad_source_status'));
});

test('fact contract audit only counts active rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fcontract-'));
  try {
    const file = path.join(dir, 'memories.json');
    fs.writeFileSync(file, JSON.stringify({
      sessions: {
        'qq:g:1': { items: [
          { id: 'a', text: 'ok', state: 'active' },
          { id: 'b', text: '', state: 'active' },
          { id: 'c', text: '', state: 'deleted' },
        ] },
      },
    }), 'utf8');
    const out = audit(file);
    assert.equal(out.active, 2);
    assert.equal(out.byIssue.missing_text, 1);
    assert.equal(out.invalid, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
