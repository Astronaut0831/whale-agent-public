'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('./projection-context');

test('hard deny is excluded from context', () => {
  const r = c.buildProjectionContext({ projections: [{ audience: 'owner', disclosure: 'deny', reason: 'hard-deny:secret', content: '秘密' }] });
  assert.equal(r.count, 0);
});

test('summary is included without raw quote marker', () => {
  const r = c.buildProjectionContext({ projections: [{ audience: 'owner', disclosure: 'summary_only', reason: 'cross-scope-summary', content: '摘要', redactions: ['raw_quote'] }] });
  assert.equal(r.count, 1);
  assert.equal(r.rows[0].disclosure, 'summary_only');
});

test('audience filter is strict', () => {
  const r = c.buildProjectionContext({ projections: [{ audience: 'scope', disclosure: 'allow', content: '群事' }, { audience: 'owner', disclosure: 'allow', content: '主事' }], audience: 'owner' });
  assert.equal(r.count, 1);
  assert.equal(r.rows[0].text, '主事');
});
