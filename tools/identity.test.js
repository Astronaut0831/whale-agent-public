'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildIdentity, resolvePerson, identityPrompt } = require('../src/identity');

test('S25 identity resolves owner by stable ID across platforms', () => {
  const id = buildIdentity({
    identity: {
      owner: {
        personId: 'person_master',
        bindings: [
          { platform: 'wechat', userId: 'wxid_master', aliases: ['Astronaut.', '主人'] },
          { platform: 'qq', userId: '123456', aliases: ['主人'] },
        ],
      },
    },
  });
  assert.equal(resolvePerson(id, { platform: 'wechat', userId: 'wxid_master' }).isOwner, true);
  assert.equal(resolvePerson(id, { platform: 'qq', userId: '123456' }).isOwner, true);
  assert.equal(resolvePerson(id, { platform: 'wechat', userId: 'wxid_other' }), null);
  assert.match(identityPrompt(id, { platform: 'wechat', userId: 'wxid_master' }), /当前说话者就是你的主人/);
});

test('nickname is an alias, not the identity key', () => {
  const id = buildIdentity({
    identity: { owner: { personId: 'p1', bindings: [{ platform: 'wechat', userId: 'wxid_x', aliases: ['旧名'] }] } },
  });
  const same = resolvePerson(id, { platform: 'wechat', userId: 'wxid_x' });
  assert.equal(same.personId, 'p1');
  assert.equal(resolvePerson(id, { platform: 'wechat', userId: '旧名' }), null);
});

test('legacy persona.master remains a compatible binding', () => {
  const id = buildIdentity({ persona: { master: { wxids: ['wxid_legacy'], names: ['OldName'] } } });
  assert.equal(resolvePerson(id, { platform: 'wechat', userId: 'wxid_legacy' }).isOwner, true);
  assert.match(identityPrompt(id), /OldName/);
});
