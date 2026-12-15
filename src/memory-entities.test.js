'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const e = require('./memory-entities');

const identities = {
  owner: { id: 'owner', label: '主人', aliases: ['NewName'], members: [{ platform: 'qq', userId: '1', nickname: 'Astronaut.' }] },
  'person_a': { id: 'person_a', label: 'MemberA', aliases: ['AliasA'], members: [{ platform: 'qq', userId: '2', nickname: 'NickA' }] },
};

test('resolves owner alias and member alias', () => {
  const idx = e.buildIndex(identities);
  assert.equal(e.resolveFactEntity({ subject: 'NewName' }, idx).id, 'owner');
  assert.equal(e.resolveFactEntity({ subject: 'AliasA' }, idx).id, 'person_a');
});

test('does not resolve unrelated names to owner', () => {
  const idx = e.buildIndex(identities);
  assert.equal(e.resolveFactEntity({ subject: '路人甲' }, idx).id, 'unknown');
});

test('speaker resolution is separate from subject', () => {
  const idx = e.buildIndex(identities);
  assert.equal(e.resolveSpeaker({ provenance: { speaker: 'MemberA' } }, idx), 'person_a');
  assert.equal(e.resolveSpeaker({ provenance: { speaker: '' } }, idx), 'unknown');
});
