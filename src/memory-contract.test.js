'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('./memory-contract');

test('episode maps to experience with event and recorded time', () => {
  const e = c.toExperience({ id: 'e1', scope: 'qq:g:1', ts: 1000, user: '主人：我对花生过敏', assistant: '' });
  assert.equal(e.id, 'exp_e1');
  assert.equal(e.occurredAt, 1000);
  assert.equal(e.chatType, 'group');
  assert.equal(e.visibility.origin, 'qq:g:1');
});

test('fact maps to claim without inferring attribute', () => {
  const cl = c.toClaim({ id: 'f1', text: '主人对花生过敏', subjectId: 'owner', audience: 'owner', confidence: 0.9, state: 'active', validFrom: 1000 });
  assert.equal(cl.id, 'clm_f1');
  assert.equal(cl.attribute, undefined);
  assert.equal(cl.polarity, 'positive');
  assert.equal(cl.sourceType, 'self');
});

test('claim carries audience and evidence from fact', () => {
  const cl = c.toClaim({
    id: 'f9', text: '主人喜欢蓝色', subjectId: 'owner', audience: 'owner',
    quote: '主人：我喜欢蓝色', episodeId: 'e9', msgIds: ['m9'],
  });
  assert.equal(cl.audience, 'owner');
  assert.equal(cl.evidence.length, 1);
  assert.equal(cl.evidence[0].quote, '主人：我喜欢蓝色');
  assert.equal(cl.evidence[0].episodeId, 'e9');
  assert.deepEqual(cl.evidence[0].msgIds, ['m9']);
});

test('projection hides group claims from owner and keeps owner claims', () => {
  const owner = c.toClaim({ id: 'f1', text: '主人对花生过敏', subjectId: 'owner', audience: 'owner' });
  const group = c.toClaim({ id: 'f2', text: '群友说某人过敏', subjectId: 'group', audience: 'scope' });
  assert.equal(c.projectClaim(owner, { audience: 'owner' }).visible, true);
  assert.equal(c.projectClaim(group, { audience: 'owner' }).visible, false);
});

test('negative wording does not become positive', () => {
  const cl = c.toClaim({ id: 'f3', text: '主人不喜欢吃辣', subjectId: 'owner', audience: 'owner' });
  assert.equal(cl.polarity, 'negative');
});

test('fact-pass schema fields win over heuristics', () => {
  const cl = c.toClaim({ id: 'f6', text: '主人对花生过敏', subjectId: 'owner', audience: 'owner', polarity: 'negative', modality: 'quoted', speaker: 'member' });
  assert.equal(cl.polarity, 'negative');
  assert.equal(cl.modality, 'quoted');
  assert.equal(cl.sourceActorId, 'member');
});

test('ordinary group chat is not treated as third-party secret', () => {
  const ordinary = c.toClaim({ id: 'f7', text: '群里今天聊了火锅', subjectId: 'group', audience: 'scope', origin: { session: 'qq:g:1' } });
  const secret = c.toClaim({ id: 'f8', text: '这件事别告诉别人', subjectId: 'group', audience: 'scope', origin: { session: 'qq:g:1' } });
  assert.equal(ordinary.sensitivity, 'normal');
  assert.equal(secret.sensitivity, 'secret');
});

test('explicit fact sensitivity wins over text heuristic', () => {
  const cl = c.toClaim({ id: 'f11', text: '普通内容', subjectId: 'owner', audience: 'scope', sensitivity: 'secret' });
  assert.equal(cl.sensitivity, 'secret');
});

test('projection is scoped, not globally visible', () => {
  const owner = c.toClaim({ id: 'f4', text: '主人喜欢蓝色', subjectId: 'owner', audience: 'owner', origin: { session: 'gui:whale' } });
  const group = c.toClaim({ id: 'f5', text: '群友说今天吃火锅', subjectId: 'group', audience: 'scope', origin: { session: 'qq:g:1' } });
  assert.equal(c.projectClaim(owner, { audience: 'scope', scope: 'qq:g:1' }).visible, false);
  assert.equal(c.projectClaim(group, { audience: 'scope', scope: 'qq:g:1' }).visible, true);
  assert.equal(c.projectClaim(group, { audience: 'owner', scope: '' }).visible, false);
});
