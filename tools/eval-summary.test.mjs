import test from 'node:test';
import assert from 'node:assert/strict';
import { clipEvalText, formatEvalCase, summarizeEvalCases, formatEvalStats } from '../plugins/platform-adapter/lib/eval-summary.js';

test('eval summary clips and summarizes rated cases', () => {
  assert.match(clipEvalText('x'.repeat(10), 3), /^xxx…/);
  const items = [
    { id: 'c1', status: 'rated', createdAt: '2026-01-01', rating: { label: 'pass', blocking: false, aiTags: [{ tag: 'lexicon', severity: 'light' }] } },
    { id: 'c2', status: 'pending', createdAt: '2026-01-02' },
  ];
  const s = summarizeEvalCases(items);
  assert.equal(s.counts.total, 2);
  assert.equal(s.counts.rated, 1);
  assert.equal(s.byLabel.pass, 1);
  assert.match(formatEvalStats(items), /总数 2/);
  assert.match(formatEvalCase({ intent: 'i', input: 'in', response: 'out' }), /【评测】/);
});
