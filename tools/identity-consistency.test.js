'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_CONFIG } = require('../src/config.js');

const ROOT = path.resolve(__dirname, '..');

function load(file) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')); } catch { return null; }
}

test('identity name/age stay aligned across defaults, example and live config', () => {
  const base = DEFAULT_CONFIG.persona || {};
  assert.equal(base.name, '哦鲸鲸');
  assert.equal(base.age, 22);

  const example = load('config.example.json');
  assert.ok(example, 'config.example.json must exist');
  assert.equal(example.persona.name, base.name);
  assert.equal(example.persona.age, base.age);
  assert.equal(Object.hasOwn(example.persona, 'customPrompt'), false, 'example must not ship an active legacy customPrompt');

  const live = load('config.json');
  if (live) {
    assert.equal(live.persona.name, base.name);
    assert.equal(live.persona.age, base.age);
  }
});
