'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { compileVoicePrompt, loadCompiledVoice } = require('./compile.js');
const { buildPersonaText, buildPersonaPrompt } = require('./build-persona.js');

const ROOT = path.resolve(__dirname, '..', '..');
const CARD = path.join(ROOT, 'src', 'voice', 'fixtures', 'valid-role-card.json');

function tmpPersona(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-persona-'));
  const file = path.join(dir, 'persona.md');
  fs.writeFileSync(file, text, 'utf8');
  return { dir, file };
}

test('compiler disabled keeps legacy persona + notes exactly', () => {
  const { dir, file } = tmpPersona('LEGACY PERSONA\n');
  try {
    assert.equal(buildPersonaText({ file, config: {}, readPersona: (p) => fs.readFileSync(p, 'utf8').trim(), notes: () => 'NOTES' }), 'LEGACY PERSONA\n\nNOTES');
    assert.equal(buildPersonaText({ file, config: { voice: { compiler: { enabled: false } } }, readPersona: (p) => fs.readFileSync(p, 'utf8').trim(), notes: () => '' }), 'LEGACY PERSONA');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compiler enabled includes role card, policy and examples, excludes notes', () => {
  const { dir, file } = tmpPersona('LEGACY');
  try {
    const text = buildPersonaText({
      file,
      config: { voice: { compiler: { enabled: true, roleCardFile: CARD, intent: 'share' } } },
      readPersona: () => 'LEGACY',
      notes: () => 'SHOULD_NOT_APPEAR',
    });
    assert.match(text, /fixture-whale/);
    assert.match(text, /Fixture Whale/);
    assert.match(text, /不列 1234/);
    assert.doesNotMatch(text, /SHOULD_NOT_APPEAR/);
    assert.doesNotMatch(text, /LEGACY/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing role card throws instead of falling back', () => {
  const { dir, file } = tmpPersona('LEGACY');
  try {
    assert.throws(() => buildPersonaText({
      file,
      config: { voice: { compiler: { enabled: true, roleCardFile: path.join(dir, 'missing.json') } } },
      readPersona: () => 'LEGACY',
      notes: () => '',
    }), /role card not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compileVoicePrompt rejects over-budget sections without emitting partial text', () => {
  const huge = 'x'.repeat(6001);
  assert.throws(() => compileVoicePrompt({
    role: { schema_version: '1.0', id: 'x', name: huge },
  }), (err) => err.code === 'VOICE_PROMPT_BUDGET');
});

test('loadCompiledVoice validates the role card fixture', () => {
  const out = loadCompiledVoice({ roleCardFile: CARD, intent: 'share' });
  assert.ok(out.text.length > 0);
  assert.ok(out.chars === out.text.length);
  assert.equal(out.version.includes('share'), true);
});

test('enabled compiler injects selected examples once and excludes legacy', () => {
  const card = JSON.parse(fs.readFileSync(CARD, 'utf8'));
  const role = { ...card, legacy: { notes: 'MIGRATION_NOTE_SHOULD_NOT_APPEAR' } };
  const out = compileVoicePrompt({
    role,
    examples: { examples: card.examples, counterexamples: [] },
    version: 'role-1.0-share',
  });
  assert.equal((out.text.match(/Synthetic user line/g) || []).length, 1);
  assert.equal((out.text.match(/Synthetic reply/g) || []).length, 1);
  assert.doesNotMatch(out.text, /MIGRATION_NOTE_SHOULD_NOT_APPEAR/);
  assert.match(out.text, /fixture-whale/);
  assert.match(out.text, /不列 1234/);
  assert.match(out.version, /policy-/);
  assert.match(out.version, /compiler-/);
  assert.equal(out.truncated, false);
});

test('compileVoicePrompt enforces an optional total context budget', () => {
  const card = JSON.parse(fs.readFileSync(CARD, 'utf8'));
  assert.throws(() => compileVoicePrompt({
    role: card,
    examples: { examples: card.examples, counterexamples: [] },
    contextBudget: 10,
  }), (err) => err.code === 'VOICE_PROMPT_BUDGET');
});

test('compiler enabled without intent injects no guessed examples', () => {
  const { dir, file } = tmpPersona('LEGACY');
  try {
    const built = buildPersonaPrompt({
      file,
      config: { voice: { compiler: { enabled: true, roleCardFile: CARD } } },
      readPersona: () => 'LEGACY',
      notes: () => '',
    });
    assert.equal(built.enabled, true);
    assert.doesNotMatch(built.text, /Synthetic user line/);
    assert.match(built.version, /all/);
    assert.match(built.version, /examples-none/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compiler enabled honors configured total context budget', () => {
  const { dir, file } = tmpPersona('LEGACY');
  try {
    assert.throws(() => buildPersonaText({
      file,
      config: { voice: { compiler: { enabled: true, roleCardFile: CARD, contextBudget: 10 } } },
      readPersona: () => 'LEGACY',
      notes: () => '',
    }), (err) => err.code === 'VOICE_PROMPT_BUDGET');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('persona plugin wires the compiler through the CJS helper', () => {
  const source = fs.readFileSync(path.join(ROOT, 'plugins', 'whale-persona', 'index.js'), 'utf8');
  assert.match(source, /import buildPersonaModule from '\.\.\/\.\.\/src\/voice\/build-persona\.js'/);
  assert.match(source, /buildPersonaPrompt\(/);
  assert.match(source, /voice\.compiler/);
});

