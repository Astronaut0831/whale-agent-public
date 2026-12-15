import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importCases, scanLegacy } from './import-fish-eval.mjs';
import { createFishEval } from '../plugins/platform-adapter/lib/fish-eval.js';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const cliFile = path.join(toolsDir, 'import-fish-eval.mjs');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fish-import-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function completeCase(over = {}) {
  return {
    id: 'case-1',
    intent: 'share',
    context: 'group chat after work',
    input: '下班了好累',
    response: '那就先瘫着，别硬撑',
    source: 'live',
    split: 'dev',
    ...over,
  };
}

function runCli(args) {
  return spawnSync(process.execPath, [cliFile, ...args], { encoding: 'utf8' });
}

test('importCases imports complete cases and persists every documented field', () => {
  const parent = tmpDir();
  try {
    const file = path.join(parent, 'import.json');
    const dataDir = path.join(parent, 'fish-eval');
    writeJson(file, [
      completeCase(),
      completeCase({
        id: 'case-2',
        intent: 'request',
        context: '',
        input: '帮我查下明天天气',
        response: '明天小雨，带伞',
        source: 'synthetic',
        split: 'holdout',
      }),
    ]);

    const result = importCases({ file, dataDir });
    assert.deepEqual(result, { total: 2, imported: 2, skipped: 0 });

    const cases = readLines(path.join(dataDir, 'cases.jsonl'));
    assert.equal(cases.length, 2);
    assert.deepEqual(cases.map((item) => item.id), ['case-1', 'case-2']);
    assert.deepEqual(cases.map((item) => item.intent), ['share', 'request']);
    assert.deepEqual(cases.map((item) => item.input), ['下班了好累', '帮我查下明天天气']);
    assert.deepEqual(cases.map((item) => item.response), ['那就先瘫着，别硬撑', '明天小雨，带伞']);
    assert.deepEqual(cases.map((item) => item.source), ['live', 'synthetic']);
    assert.deepEqual(cases.map((item) => item.split), ['dev', 'holdout']);
    assert.equal(cases[1].context, '');
    for (const item of cases) {
      assert.equal(typeof item.createdAt, 'string');
      assert.equal(Number.isNaN(new Date(item.createdAt).getTime()), false);
    }

    const listed = createFishEval({ dataDir }).listCases();
    assert.deepEqual(listed.map((item) => item.split), ['dev', 'holdout']);
    assert.deepEqual(listed.map((item) => item.status), ['pending', 'pending']);
    assert.deepEqual(
      fs.readdirSync(dataDir).sort(),
      ['cases.jsonl', 'queue.jsonl'],
      'import must write only the requested data directory',
    );
    assert.equal(readLines(path.join(dataDir, 'queue.jsonl')).length, 2);
  } finally {
    cleanup(parent);
  }
});

test('importCases defaults source to synthetic and split to unassigned', () => {
  const parent = tmpDir();
  try {
    const file = path.join(parent, 'import.json');
    const dataDir = path.join(parent, 'fish-eval');
    writeJson(file, [
      {
        id: 'case-defaults',
        intent: 'emotion',
        input: '今天有点难过',
        response: '怎么了，跟我说说',
      },
    ]);

    importCases({ file, dataDir });
    const [item] = readLines(path.join(dataDir, 'cases.jsonl'));
    assert.equal(item.source, 'synthetic');
    assert.equal(item.split, 'unassigned');
    assert.equal(item.context, '');
    assert.equal(createFishEval({ dataDir }).listCases()[0].split, 'unassigned');
  } finally {
    cleanup(parent);
  }
});

test('importCases is idempotent by id and keeps the original case definition', () => {
  const parent = tmpDir();
  try {
    const file = path.join(parent, 'import.json');
    const dataDir = path.join(parent, 'fish-eval');
    writeJson(file, [completeCase(), completeCase({ id: 'case-2', input: 'second' })]);

    const first = importCases({ file, dataDir });
    assert.deepEqual(first, { total: 2, imported: 2, skipped: 0 });
    const before = fs.readFileSync(path.join(dataDir, 'cases.jsonl'), 'utf8');

    const second = importCases({ file, dataDir });
    assert.deepEqual(second, { total: 2, imported: 0, skipped: 2 });
    assert.equal(fs.readFileSync(path.join(dataDir, 'cases.jsonl'), 'utf8'), before);
    assert.equal(readLines(path.join(dataDir, 'queue.jsonl')).length, 2);

    writeJson(file, [completeCase({ response: 'replacement response' })]);
    const third = importCases({ file, dataDir });
    assert.deepEqual(third, { total: 1, imported: 0, skipped: 1 });
    const stored = readLines(path.join(dataDir, 'cases.jsonl')).find((item) => item.id === 'case-1');
    assert.equal(stored.response, '那就先瘫着，别硬撑', 'an existing case must never be overwritten');
  } finally {
    cleanup(parent);
  }
});

test('importCases generates a stable sha256 id from intent|input|response', () => {
  const parent = tmpDir();
  try {
    const payload = { intent: 'fact', input: '明天几号', response: '11 月 27 号' };
    const expectedId = crypto.createHash('sha256')
      .update(payload.intent + '|' + payload.input + '|' + payload.response, 'utf8')
      .digest('hex');

    const ids = [];
    for (const name of ['one', 'two']) {
      const file = path.join(parent, name + '.json');
      const dataDir = path.join(parent, name);
      writeJson(file, [payload]);
      importCases({ file, dataDir });
      ids.push(readLines(path.join(dataDir, 'cases.jsonl'))[0].id);
    }
    assert.equal(ids[0], expectedId);
    assert.equal(ids[1], expectedId);
    assert.match(expectedId, /^[a-f0-9]{64}$/);

    const differentFile = path.join(parent, 'different.json');
    const differentDir = path.join(parent, 'different');
    writeJson(differentFile, [{ ...payload, intent: 'share' }]);
    importCases({ file: differentFile, dataDir: differentDir });
    const different = readLines(path.join(differentDir, 'cases.jsonl'))[0].id;
    assert.notEqual(different, expectedId);
  } finally {
    cleanup(parent);
  }
});

test('importCases rejects invalid entries before writing anything', () => {
  const parent = tmpDir();
  try {
    const valid = completeCase();
    const invalid = [
      [{ intent: 'share', response: 'r' }, /input/i, 'missing input'],
      [{ intent: 'share', input: '   ', response: 'r' }, /input/i, 'blank input'],
      [{ intent: 'share', input: 42, response: 'r' }, /input/i, 'non-string input'],
      [{ intent: 'share', input: 'i' }, /response/i, 'missing response'],
      [{ intent: 'share', input: 'i', response: '' }, /response/i, 'blank response'],
      [{ input: 'i', response: 'r' }, /intent/i, 'missing intent'],
      [{ intent: 'unknown', input: 'i', response: 'r' }, /intent/i, 'invalid intent'],
      [{ intent: 'share', input: 'i', response: 'r', source: 'web' }, /source/i, 'invalid source'],
      [{ intent: 'share', input: 'i', response: 'r', source: '' }, /source/i, 'blank source'],
      [{ intent: 'share', input: 'i', response: 'r', split: 'train' }, /split/i, 'invalid split'],
      [{ intent: 'share', input: 'i', response: 'r', split: '' }, /split/i, 'blank split'],
      [{ intent: 'share', input: 'i', response: 'r', context: 42 }, /context/i, 'non-string context'],
      [{ intent: 'share', input: 'i', response: 'r', id: 42 }, /id/i, 'non-string id'],
      [null, /object/i, 'non-object entry'],
    ];

    for (const [index, [entry, pattern, label]] of invalid.entries()) {
      const file = path.join(parent, 'invalid-' + index + '.json');
      const dataDir = path.join(parent, 'eval-' + index);
      writeJson(file, [valid, entry]);
      assert.throws(() => importCases({ file, dataDir }), pattern, label);
      assert.equal(
        fs.existsSync(path.join(dataDir, 'cases.jsonl')),
        false,
        label + ' must not create cases.jsonl',
      );
      assert.equal(
        fs.existsSync(path.join(dataDir, 'queue.jsonl')),
        false,
        label + ' must not create queue.jsonl',
      );
    }
  } finally {
    cleanup(parent);
  }
});

test('importCases reports unreadable or non-array input with a useful error', () => {
  const parent = tmpDir();
  try {
    const dataDir = path.join(parent, 'fish-eval');
    const missing = path.join(parent, 'missing.json');
    assert.throws(() => importCases({ file: missing, dataDir }), /missing\.json/);

    const objectFile = path.join(parent, 'object.json');
    writeJson(objectFile, { cases: [] });
    assert.throws(() => importCases({ file: objectFile, dataDir }), /array/i);

    const brokenFile = path.join(parent, 'broken.json');
    fs.writeFileSync(brokenFile, '[{', 'utf8');
    assert.throws(() => importCases({ file: brokenFile, dataDir }), /JSON/i);
    assert.equal(fs.existsSync(path.join(dataDir, 'cases.jsonl')), false);
  } finally {
    cleanup(parent);
  }
});

test('scanLegacy reports complete vs incomplete counts without writing cases', () => {
  const parent = tmpDir();
  try {
    const feedbackFile = path.join(parent, 'style-feedback.json');
    const corpusFile = path.join(parent, 'style-corpus.json');
    writeJson(feedbackFile, {
      items: [
        { id: 'f1', input: 'user one', response: 'reply one' },
        { id: 'f2', text: 'legacy reply without input' },
        { id: 'f3', input: 'user three', text: 'reply three' },
        { id: 'f4', input: 'user four', response: '   ' },
      ],
    });
    writeJson(corpusFile, [
      { id: 'c1', input: 'user five', response: 'reply five' },
      { id: 'c2', text: 'corpus text without input' },
      { id: 'c3', input: '', text: 'empty input' },
    ]);

    const before = fs.readdirSync(parent).sort();
    const result = scanLegacy({ feedbackFile, corpusFile });
    assert.deepEqual(result, { total: 7, complete: 3, incomplete: 4 });
    assert.deepEqual(fs.readdirSync(parent).sort(), before, 'scan must not create case files');
    assert.equal(fs.existsSync(path.join(parent, 'fish-eval')), false);
    assert.equal(fs.existsSync(path.join(parent, 'cases.jsonl')), false);
  } finally {
    cleanup(parent);
  }
});

test('scanLegacy rejects unreadable or malformed legacy files', () => {
  const parent = tmpDir();
  try {
    const missing = path.join(parent, 'missing-feedback.json');
    assert.throws(() => scanLegacy({ feedbackFile: missing }), /missing-feedback\.json/);

    const malformed = path.join(parent, 'malformed.json');
    fs.writeFileSync(malformed, 'not json', 'utf8');
    assert.throws(() => scanLegacy({ feedbackFile: malformed }), /JSON/i);
  } finally {
    cleanup(parent);
  }
});

test('CLI imports cases and scans legacy files with explicit paths', () => {
  const parent = tmpDir();
  try {
    const importFile = path.join(parent, 'import.json');
    const dataDir = path.join(parent, 'fish-eval');
    writeJson(importFile, [completeCase(), completeCase({ id: 'case-2', split: 'holdout' })]);

    const imported = runCli(['--file', importFile, '--data', dataDir]);
    assert.equal(imported.status, 0, imported.stderr);
    assert.match(imported.stdout, /total=2/);
    assert.match(imported.stdout, /imported=2/);
    assert.match(imported.stdout, /skipped=0/);
    assert.equal(readLines(path.join(dataDir, 'cases.jsonl')).length, 2);

    const again = runCli(['--file', importFile, '--data', dataDir]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /imported=0/);
    assert.match(again.stdout, /skipped=2/);

    const feedbackFile = path.join(parent, 'style-feedback.json');
    const corpusFile = path.join(parent, 'style-corpus.json');
    writeJson(feedbackFile, { items: [{ input: 'u', response: 'r' }, { text: 'no input' }] });
    writeJson(corpusFile, { items: [{ text: 'corpus only' }] });
    const scanned = runCli(['--scan', '--feedback', feedbackFile, '--corpus', corpusFile]);
    assert.equal(scanned.status, 0, scanned.stderr);
    assert.match(scanned.stdout, /total=3/);
    assert.match(scanned.stdout, /complete=1/);
    assert.match(scanned.stdout, /incomplete=2/);

    const invalidFile = path.join(parent, 'invalid.json');
    writeJson(invalidFile, [{ intent: 'share', response: 'r' }]);
    const invalid = runCli(['--file', invalidFile, '--data', path.join(parent, 'invalid-eval')]);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /input/i);
    assert.equal(fs.existsSync(path.join(parent, 'invalid-eval', 'cases.jsonl')), false);

    const usage = runCli([]);
    assert.equal(usage.status, 2);
    assert.match(usage.stderr, /usage/i);
  } finally {
    cleanup(parent);
  }
});
