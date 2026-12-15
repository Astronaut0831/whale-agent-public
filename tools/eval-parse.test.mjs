import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCommand, parseQuickEval, parseEvalTags, parseEvalRatingArgs } from '../plugins/platform-adapter/lib/eval-parse.js';

test('extractCommand handles prefixes and quick eval labels', () => {
  assert.deepEqual(extractCommand('123@chatroom: @鲸鲸 /eval 好 原因'), { cmd: 'eval', arg: '好 原因' });
  assert.equal(extractCommand('普通聊天'), null);
  assert.deepEqual(parseQuickEval('好 有点长'), { label: 'pass', reason: '有点长' });
});

test('eval rating parser validates tags and parameters', () => {
  assert.deepEqual(parseEvalTags('lexicon:light,structure:heavy'), { tags: [{ tag: 'lexicon', severity: 'light' }, { tag: 'structure', severity: 'heavy' }] });
  assert.match(parseEvalTags('bad:heavy').error, /tag 只认/);
  const r = parseEvalRatingArgs('c1 pass tags=lexicon:light ailike=light reason=不错');
  assert.equal(r.caseId, 'c1');
  assert.equal(r.label, 'pass');
  assert.equal(r.reason, '不错');
});
