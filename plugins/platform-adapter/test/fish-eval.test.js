import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFishEval } from '../lib/fish-eval.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fish-eval-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function sampleCase(id, over = {}) {
  return {
    id,
    intent: 'share',
    context: 'context for ' + id,
    input: 'user says ' + id,
    response: 'whale replies ' + id,
    source: 'synthetic',
    ...over,
  };
}

function open(dataDir) {
  return createFishEval({ dataDir });
}

test('addCase + nextCase + rateCase + stats follow the documented contract', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    assert.equal(store.nextCase(), null);

    const first = store.addCase(sampleCase('case-1'));
    store.addCase(sampleCase('case-2'));
    assert.equal(first.id, 'case-1');
    assert.equal(first.intent, 'share');
    assert.equal(first.input, 'user says case-1');
    assert.equal(first.response, 'whale replies case-1');
    assert.equal(typeof first.createdAt, 'string');
    assert.equal(new Date(first.createdAt).toString() === 'Invalid Date', false);

    assert.deepEqual(
      fs.readdirSync(dir).sort(),
      ['cases.jsonl', 'queue.jsonl'],
      'addCase must create the case and queue files only',
    );
    assert.equal(readLines(path.join(dir, 'cases.jsonl')).length, 2);
    assert.equal(readLines(path.join(dir, 'queue.jsonl')).length, 2);
    assert.equal(fs.existsSync(path.join(dir, 'ratings.jsonl')), false);

    assert.equal(store.nextCase().id, 'case-1');

    const rating = store.rateCase({
      caseId: 'case-1',
      label: 'pass',
      aiLike: 'light',
      aiTags: [{ tag: 'structure', severity: 'heavy' }],
      blocking: true,
      warmth: 'preserved',
      reason: 'still sounds like her',
    });
    assert.equal(rating.caseId, 'case-1');
    assert.equal(rating.label, 'pass');
    assert.equal(rating.aiLike, 'light');
    assert.deepEqual(rating.aiTags, [{ tag: 'structure', severity: 'heavy' }]);
    assert.equal(rating.blocking, true);
    assert.equal(rating.warmth, 'preserved');
    assert.equal(rating.reason, 'still sounds like her');
    assert.equal(typeof rating.ratedAt, 'string');

    assert.deepEqual(store.stats(), {
      total: 2,
      rated: 1,
      queue: 1,
      byLabel: { pass: 1, fail: 0, borderline: 0 },
    });
    assert.equal(store.nextCase().id, 'case-2');

    store.rateCase({
      caseId: 'case-2',
      label: 'borderline',
      aiLike: 'heavy',
      aiTags: [{ tag: 'assistant', severity: 'heavy' }],
      blocking: true,
      warmth: 'reduced',
      reason: 'sounds like a customer service reply',
    });
    assert.deepEqual(store.stats(), {
      total: 2,
      rated: 2,
      queue: 0,
      byLabel: { pass: 1, fail: 0, borderline: 1 },
    });
    assert.equal(store.nextCase(), null);
  } finally {
    cleanup(dir);
  }
});

test('a repeated rating appends history while stats use the latest rating', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    store.addCase(sampleCase('case-1'));
    store.rateCase({ caseId: 'case-1', label: 'pass', warmth: 'preserved' });
    store.rateCase({ caseId: 'case-1', label: 'fail', aiLike: 'heavy', warmth: 'reduced', reason: 'too cold' });

    const ratings = readLines(path.join(dir, 'ratings.jsonl'));
    assert.equal(ratings.length, 2, 'both ratings must be preserved');
    assert.equal(ratings[0].label, 'pass');
    assert.equal(ratings[1].label, 'fail');

    assert.deepEqual(store.stats(), {
      total: 1,
      rated: 1,
      queue: 0,
      byLabel: { pass: 0, fail: 1, borderline: 0 },
    });

    const reloaded = open(dir);
    assert.deepEqual(reloaded.stats(), store.stats());
    assert.equal(reloaded.nextCase(), null);
  } finally {
    cleanup(dir);
  }
});

test('listCases returns an empty array for an empty store', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    assert.deepEqual(store.listCases(), []);
  } finally {
    cleanup(dir);
  }
});

test('listCases returns insertion-ordered cases with effective status and latest rating', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    store.addCase(sampleCase('case-1', { input: 'first input' }));
    store.addCase(sampleCase('case-2'));
    store.addCase(sampleCase('case-3'));
    const firstRating = store.rateCase({
      caseId: 'case-1',
      label: 'pass',
      aiLike: 'light',
      aiTags: [{ tag: 'structure', severity: 'heavy' }],
      warmth: 'preserved',
      reason: 'ok',
    });
    assert.equal(store.skipCase('case-2'), true);

    const listed = store.listCases();
    assert.deepEqual(listed.map((item) => item.id), ['case-1', 'case-2', 'case-3']);
    assert.deepEqual(listed.map((item) => item.status), ['rated', 'skipped', 'pending']);
    assert.equal(listed[0].input, 'first input');
    assert.equal(listed[0].ratedAt, firstRating.ratedAt);
    assert.equal(listed[0].rating.label, 'pass');
    assert.deepEqual(listed[0].rating.aiTags, [{ tag: 'structure', severity: 'heavy' }]);
    assert.deepEqual(listed[0].rating, firstRating);

    assert.equal(Object.hasOwn(listed[1], 'rating'), false);
    assert.equal(Object.hasOwn(listed[1], 'ratedAt'), false);
    assert.equal(Object.hasOwn(listed[2], 'rating'), false);
    assert.equal(Object.hasOwn(listed[2], 'ratedAt'), false);

    const latestRating = store.rateCase({
      caseId: 'case-1',
      label: 'borderline',
      aiTags: [{ tag: 'rhythm', severity: 'light' }],
      reason: 'second opinion',
    });
    const afterRerate = store.listCases();
    assert.equal(afterRerate[0].status, 'rated');
    assert.equal(afterRerate[0].ratedAt, latestRating.ratedAt);
    assert.deepEqual(afterRerate[0].rating, latestRating);
    assert.equal(afterRerate[0].rating.label, 'borderline');
    assert.deepEqual(afterRerate[0].rating.aiTags, [{ tag: 'rhythm', severity: 'light' }]);

    assert.equal(store.purge('case-2'), true);
    assert.deepEqual(store.listCases().map((item) => item.id), ['case-1', 'case-3']);
    assert.deepEqual(store.listCases().map((item) => item.status), ['rated', 'pending']);
  } finally {
    cleanup(dir);
  }
});

test('listCases returns isolated clones', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    store.addCase(sampleCase('case-1'));
    const rating = store.rateCase({
      caseId: 'case-1',
      label: 'pass',
      aiTags: [{ tag: 'structure', severity: 'heavy' }],
      reason: 'keep this',
    });

    const first = store.listCases();
    first[0].input = 'mutated input';
    first[0].status = 'skipped';
    first[0].ratedAt = 'mutated ratedAt';
    first[0].rating.label = 'fail';
    first[0].rating.reason = 'mutated reason';
    first[0].rating.aiTags[0].tag = 'memory';
    first[0].rating.aiTags.push({ tag: 'assistant', severity: 'heavy' });
    first.length = 0;

    const second = store.listCases();
    assert.equal(second.length, 1);
    assert.equal(second[0].id, 'case-1');
    assert.equal(second[0].input, 'user says case-1');
    assert.equal(second[0].status, 'rated');
    assert.equal(second[0].ratedAt, rating.ratedAt);
    assert.equal(second[0].rating.label, 'pass');
    assert.equal(second[0].rating.reason, 'keep this');
    assert.deepEqual(second[0].rating.aiTags, [{ tag: 'structure', severity: 'heavy' }]);
  } finally {
    cleanup(dir);
  }
});

test('rateCase rejects invalid input and writes nothing', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    store.addCase(sampleCase('case-1'));
    const ratingsPath = path.join(dir, 'ratings.jsonl');

    const invalid = [
      [{ caseId: 'missing', label: 'pass' }, /unknown case/i],
      [{ caseId: 'case-1' }, /label/i],
      [{ caseId: 'case-1', label: 'maybe' }, /label/i],
      [{ caseId: 'case-1', label: 'pass', aiLike: 'medium' }, /aiLike/i],
      [{ caseId: 'case-1', label: 'pass', aiTags: 'lexicon' }, /aiTags/i],
      [{ caseId: 'case-1', label: 'pass', aiTags: [{ tag: 'lexicon', severity: 'medium' }] }, /severity/i],
      [{ caseId: 'case-1', label: 'pass', aiTags: [{ tag: 'unknown', severity: 'light' }] }, /tag/i],
      [{ caseId: 'case-1', label: 'pass', aiTags: [null] }, /aiTags/i],
      [{ caseId: 'case-1', label: 'pass', blocking: 'true' }, /blocking/i],
      [{ caseId: 'case-1', label: 'pass', warmth: 'cold' }, /warmth/i],
      [{ caseId: 'case-1', label: 'pass', reason: 42 }, /reason/i],
    ];
    for (const [input, pattern] of invalid) {
      assert.throws(() => store.rateCase(input), pattern, JSON.stringify(input));
    }
    assert.equal(fs.existsSync(ratingsPath), false, 'invalid ratings must not create ratings.jsonl');
    assert.equal(store.stats().rated, 0);

    store.rateCase({ caseId: 'case-1', label: 'pass' });
    const before = fs.readFileSync(ratingsPath, 'utf8');
    assert.throws(() => store.rateCase({ caseId: 'case-1', label: 'pass', aiTags: [{ tag: 'lexicon', severity: 'nope' }] }), /severity/i);
    assert.equal(fs.readFileSync(ratingsPath, 'utf8'), before, 'invalid ratings must not append');
  } finally {
    cleanup(dir);
  }
});

test('addCase validates required fields and is idempotent by id', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    assert.throws(() => store.addCase(), /case/i);
    assert.throws(() => store.addCase({}), /id/i);
    assert.throws(() => store.addCase({ id: '' }), /id/i);
    assert.throws(() => store.addCase({ id: 'case-1' }), /input/i);
    assert.throws(() => store.addCase({ id: 'case-1', input: 'hi' }), /response/i);
    assert.throws(() => store.addCase({ id: 'case-1', input: 1, response: 'hi' }), /input/i);
    assert.throws(() => store.addCase({ id: 'case-1', input: 'hi', response: 2 }), /response/i);

    const first = store.addCase(sampleCase('case-1', { response: 'original response' }));
    const second = store.addCase(sampleCase('case-1', { response: 'replacement response' }));
    assert.equal(second.response, 'original response', 'an existing case must never be overwritten');
    assert.equal(second.createdAt, first.createdAt);
    assert.equal(readLines(path.join(dir, 'cases.jsonl')).length, 1);
    assert.equal(readLines(path.join(dir, 'queue.jsonl')).length, 1);
    assert.deepEqual(store.stats(), {
      total: 1,
      rated: 0,
      queue: 1,
      byLabel: { pass: 0, fail: 0, borderline: 0 },
    });
  } finally {
    cleanup(dir);
  }
});

test('skipCase marks a skipped case without writing a quality label', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    store.addCase(sampleCase('case-1'));
    store.addCase(sampleCase('case-2'));

    assert.equal(store.skipCase('missing'), false);
    assert.equal(store.skipCase(''), false);
    assert.equal(store.skipCase('case-1'), true);
    assert.equal(fs.existsSync(path.join(dir, 'ratings.jsonl')), false);
    assert.equal(store.nextCase().id, 'case-2');
    assert.deepEqual(store.stats(), {
      total: 2,
      rated: 0,
      queue: 1,
      byLabel: { pass: 0, fail: 0, borderline: 0 },
    });

    const queueBefore = fs.readFileSync(path.join(dir, 'queue.jsonl'), 'utf8');
    assert.equal(store.skipCase('case-1'), true);
    assert.equal(fs.readFileSync(path.join(dir, 'queue.jsonl'), 'utf8'), queueBefore);
    assert.equal(readLines(path.join(dir, 'queue.jsonl')).filter((entry) => entry.caseId === 'case-1').length, 1);
  } finally {
    cleanup(dir);
  }
});

test('purge removes only the target case, its queue entry, and its ratings', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    for (const id of ['case-1', 'case-2', 'case-3', 'case-4']) store.addCase(sampleCase(id));
    store.rateCase({ caseId: 'case-1', label: 'pass' });
    store.rateCase({ caseId: 'case-2', label: 'fail' });
    store.skipCase('case-3');

    assert.equal(store.purge('case-2'), true);
    assert.deepEqual(store.stats(), {
      total: 3,
      rated: 1,
      queue: 1,
      byLabel: { pass: 1, fail: 0, borderline: 0 },
    });
    assert.equal(store.nextCase().id, 'case-4');
    assert.equal(store.purge('case-2'), false);
    assert.equal(store.purge('missing'), false);

    assert.deepEqual(readLines(path.join(dir, 'cases.jsonl')).map((c) => c.id), ['case-1', 'case-3', 'case-4']);
    assert.deepEqual(readLines(path.join(dir, 'queue.jsonl')).map((q) => q.caseId), ['case-1', 'case-3', 'case-4']);
    assert.deepEqual(readLines(path.join(dir, 'ratings.jsonl')).map((r) => r.caseId), ['case-1']);

    assert.equal(store.purge('case-1'), true);
    assert.deepEqual(store.stats(), {
      total: 2,
      rated: 0,
      queue: 1,
      byLabel: { pass: 0, fail: 0, borderline: 0 },
    });
    assert.equal(store.nextCase().id, 'case-4');
    assert.equal(fs.readFileSync(path.join(dir, 'cases.jsonl'), 'utf8').includes('case-1'), false);
    assert.equal(fs.existsSync(path.join(dir, 'ratings.jsonl')), true);
    assert.equal(fs.readFileSync(path.join(dir, 'ratings.jsonl'), 'utf8').includes('case-1'), false);
  } finally {
    cleanup(dir);
  }
});

test('rateCase fills documented defaults and never auto-sets blocking', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    store.addCase(sampleCase('case-1'));
    const rating = store.rateCase({ caseId: 'case-1', label: 'pass' });
    assert.equal(rating.aiLike, 'none');
    assert.deepEqual(rating.aiTags, []);
    assert.equal(rating.blocking, false);
    assert.equal(rating.warmth, 'unknown');
    assert.equal(rating.reason, '');
  } finally {
    cleanup(dir);
  }
});

test('state persists across instances and writes leave no temporary files', () => {
  const parent = tmpDir();
  const dataDir = path.join(parent, 'nested', 'fish-eval');
  try {
    const store = open(dataDir);
    store.addCase(sampleCase('case-1'));
    store.addCase(sampleCase('case-2'));
    store.rateCase({ caseId: 'case-1', label: 'pass' });
    store.skipCase('case-2');

    const reloaded = open(dataDir);
    assert.deepEqual(reloaded.stats(), {
      total: 2,
      rated: 1,
      queue: 0,
      byLabel: { pass: 1, fail: 0, borderline: 0 },
    });
    assert.equal(reloaded.nextCase(), null);
    assert.deepEqual(fs.readdirSync(dataDir).sort(), ['cases.jsonl', 'queue.jsonl', 'ratings.jsonl']);
    assert.deepEqual(fs.readdirSync(dataDir).filter((name) => name.endsWith('.tmp')), []);
  } finally {
    cleanup(parent);
  }
});

test('addCase persists split with unassigned as the default', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    const defaulted = store.addCase(sampleCase('case-1'));
    const dev = store.addCase(sampleCase('case-2', { split: 'dev' }));
    const holdout = store.addCase(sampleCase('case-3', { split: 'holdout' }));

    assert.equal(defaulted.split, 'unassigned');
    assert.equal(dev.split, 'dev');
    assert.equal(holdout.split, 'holdout');

    const persisted = readLines(path.join(dir, 'cases.jsonl'));
    assert.deepEqual(persisted.map((item) => item.split), ['unassigned', 'dev', 'holdout']);
    assert.deepEqual(store.listCases().map((item) => item.split), ['unassigned', 'dev', 'holdout']);
    assert.equal(store.nextCase().split, 'unassigned');

    const reloaded = open(dir);
    assert.deepEqual(reloaded.listCases().map((item) => item.split), ['unassigned', 'dev', 'holdout']);
  } finally {
    cleanup(dir);
  }
});

test('addCase rejects an invalid split and writes nothing', () => {
  const dir = tmpDir();
  try {
    const store = open(dir);
    for (const split of ['test', 'train', '', null, 42]) {
      assert.throws(
        () => store.addCase(sampleCase('case-' + String(split), { split })),
        /split/i,
        'split=' + JSON.stringify(split),
      );
    }
    assert.equal(fs.existsSync(path.join(dir, 'cases.jsonl')), false, 'invalid split must not create cases.jsonl');
    assert.equal(fs.existsSync(path.join(dir, 'queue.jsonl')), false, 'invalid split must not create queue.jsonl');
    assert.deepEqual(store.listCases(), []);
  } finally {
    cleanup(dir);
  }
});

test('createFishEval requires a dataDir', () => {
  assert.throws(() => createFishEval(), /dataDir/i);
  assert.throws(() => createFishEval({}), /dataDir/i);
  assert.throws(() => createFishEval({ dataDir: '' }), /dataDir/i);
  assert.throws(() => createFishEval({ dataDir: 42 }), /dataDir/i);
});
