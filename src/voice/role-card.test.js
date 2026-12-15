'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  parseRoleCard,
  validateRoleCard,
  roleCardChars,
  loadRoleCard,
  ROLE_CARD_MAX_CHARS,
} = require('./role-card.js');
const { INTENTS } = require('../reply-policy.js');

const FIXTURES = path.join(__dirname, 'fixtures');
const FIXTURE_CARD = path.join(FIXTURES, 'valid-role-card.json');
const FIXTURE_LEGACY = path.join(FIXTURES, 'legacy-persona.md');
const FIXTURE_LEGACY_COPY = path.join(FIXTURES, 'legacy-persona-copy.md');

const ROOT = path.resolve(__dirname, '..', '..');
const LOCAL_CARD = path.join(ROOT, 'personas', 'whale.card.json');
const LOCAL_PERSONA = path.join(ROOT, 'personas', 'whale-agent.md');
const LOCAL_LEGACY = path.join(ROOT, 'personas', 'whale-agent.legacy.md');
const LOCAL_PRE_V3 = path.join(ROOT, 'personas', 'whale-agent.md.pre-v3-20261127.bak');

// These files are deliberately gitignored. CI/fresh clones have no personas/,
// so the two checks below are skipped there; they never assert private content.
// Local audit note (2026-11-26): personas/whale-agent.legacy.md is 11842 bytes,
// SHA-256 c8bf3c9f946d1bb3543d2d4053fbcd180250bd4669a2e3fc11a56b83dd756bdb,
// byte-identical to personas/whale-agent.md. This is a note, not a CI assertion.
const hasLocalDraft = fs.existsSync(LOCAL_CARD);
const hasLocalLegacy = fs.existsSync(LOCAL_LEGACY) && fs.existsSync(LOCAL_PRE_V3);

function fixtureText(file = FIXTURE_CARD) {
  return fs.readFileSync(file, 'utf8');
}

function fixtureCard() {
  return JSON.parse(fixtureText());
}

test('valid synthetic role card parses', () => {
  const role = parseRoleCard(fixtureText());
  assert.equal(role.schema_version, '1.0');
  assert.equal(role.id, 'fixture-whale');
  assert.equal(role.name, 'Fixture Whale');
  assert.equal(role.examples.length, 1);
  assert.equal(role.examples[0].why, 'Synthetic reason.');
  assert.equal(loadRoleCard(FIXTURE_CARD).id, 'fixture-whale');
  assert.equal(validateRoleCard(role).ok, true);
});

test('invalid JSON is rejected', () => {
  assert.throws(() => parseRoleCard('{ not json'), /invalid JSON/i);
  assert.throws(() => parseRoleCard(''), /expected JSON/i);
});

test('unknown top-level fields are rejected', () => {
  const role = fixtureCard();
  role.mood = 'happy';
  const result = validateRoleCard(role);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /unknown field: mood/);
  assert.throws(() => parseRoleCard(JSON.stringify(role)), /unknown field: mood/);
});

test('unknown nested fields are rejected', () => {
  const role = fixtureCard();
  role.identity.mood = 'happy';
  role.personality.traits[0].mood = 'happy';
  const errors = validateRoleCard(role).errors.join('\n');
  assert.match(errors, /role\.identity: unknown field: mood/);
  assert.match(errors, /traits\[0\]: unknown field: mood/);
});

test('missing required fields are rejected', () => {
  const role = fixtureCard();
  delete role.name;
  delete role.examples;
  const errors = validateRoleCard(role).errors.join('\n');
  assert.match(errors, /role: missing field: name/);
  assert.match(errors, /role: missing field: examples/);
});

test('wrong field types are rejected', () => {
  const role = fixtureCard();
  role.name = 1;
  role.examples = {};
  role.reply_format.allow_multi_bubble = 'yes';
  const errors = validateRoleCard(role).errors.join('\n');
  assert.match(errors, /role\.name: must be a string/);
  assert.match(errors, /role\.examples: must be an array/);
  assert.match(errors, /allow_multi_bubble: must be a boolean/);
});

test('bad traits are rejected', () => {
  const missingBehavior = fixtureCard();
  missingBehavior.personality.traits[0].behavior = '';
  const result = validateRoleCard(missingBehavior);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /traits\[0\]\.behavior/);

  const tooMany = fixtureCard();
  tooMany.personality.traits = Array.from({ length: 16 }, (_, i) => ({
    trait: `trait-${i}`,
    when: 'when',
    behavior: 'behavior',
    reconsider: 'reconsider',
  }));
  const tooManyResult = validateRoleCard(tooMany);
  assert.equal(tooManyResult.ok, false);
  assert.match(tooManyResult.errors.join('\n'), /traits.*15/);
});

test('too many examples and missing why are rejected', () => {
  const role = fixtureCard();
  const sample = role.examples[0];
  role.examples = Array.from({ length: 21 }, () => ({ ...sample }));
  const result = validateRoleCard(role);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /examples/);

  const noWhy = fixtureCard();
  noWhy.examples[0].why = '';
  const noWhyResult = validateRoleCard(noWhy);
  assert.equal(noWhyResult.ok, false);
  assert.match(noWhyResult.errors.join('\n'), /examples\[0\]\.why/);
});

test('example intents are limited to the reply-policy intents', () => {
  for (const intent of INTENTS) {
    const role = fixtureCard();
    role.examples[0].intent = intent;
    const result = validateRoleCard(role);
    assert.equal(result.ok, true, `intent ${intent} should be accepted`);
  }

  const badExample = fixtureCard();
  badExample.examples[0].intent = 'banter';
  const exampleErrors = validateRoleCard(badExample).errors.join('\n');
  assert.match(exampleErrors, /examples\[0\]\.intent: must be one of/);
  assert.match(exampleErrors, /banter/);
  assert.throws(() => parseRoleCard(JSON.stringify(badExample)), /must be one of/);

  const badCounterexample = fixtureCard();
  badCounterexample.counterexamples = [{ ...badCounterexample.examples[0], intent: 'banter' }];
  const counterexampleErrors = validateRoleCard(badCounterexample).errors.join('\n');
  assert.match(counterexampleErrors, /counterexamples\[0\]\.intent: must be one of/);
});

test('role card over 6000 characters is rejected', () => {
  const role = fixtureCard();
  role.identity.self_description = '长'.repeat(ROLE_CARD_MAX_CHARS + 1);
  assert.ok(roleCardChars(role) > ROLE_CARD_MAX_CHARS);
  const result = validateRoleCard(role);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /6000/);
  assert.throws(() => parseRoleCard(JSON.stringify(role)), /6000/);
});

test('duplicate top-level JSON keys are rejected', () => {
  const text = fixtureText(path.join(FIXTURES, 'duplicate-top-level.json'));
  // JSON.parse silently accepts duplicates; the scanner must catch it first.
  assert.doesNotThrow(() => JSON.parse(text));
  assert.throws(() => parseRoleCard(text), /duplicate JSON key[\s\S]*id/);
});

test('duplicate nested JSON keys are rejected', () => {
  const text = fixtureText(path.join(FIXTURES, 'duplicate-nested.json'));
  assert.throws(() => parseRoleCard(text), /duplicate JSON key[\s\S]*identity\.self_description/);
});

test('duplicate deep array keys are rejected', () => {
  const text = fixtureText(path.join(FIXTURES, 'duplicate-deep.json'));
  assert.throws(() => parseRoleCard(text), /duplicate JSON key[\s\S]*personality\.traits\[0\]\.trait/);
});

test('local draft role card validates and fits the budget (local-only)', {
  skip: hasLocalDraft ? false : 'local personas/ files are absent',
}, () => {
  const role = loadRoleCard(LOCAL_CARD);
  const result = validateRoleCard(role);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  const chars = roleCardChars(role);
  assert.equal(chars, JSON.stringify(role).length);
  assert.ok(chars > 0);
  assert.ok(chars <= ROLE_CARD_MAX_CHARS);
});

test('local legacy persona matches the pre-v3 backup (local-only)', {
  skip: hasLocalLegacy ? false : 'local legacy/pre-v3 files are absent',
}, () => {
  const backup = fs.readFileSync(LOCAL_PRE_V3);
  const legacy = fs.readFileSync(LOCAL_LEGACY);
  assert.equal(legacy.equals(backup), true);
  // v3 修改的是当前 persona，不再要求当前文件等于 legacy 备份。
  assert.ok(fs.existsSync(LOCAL_PERSONA));
});
