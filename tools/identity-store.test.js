'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const identities = require('./identity-store');

test('identity candidate requires explicit approval and maps owner scopes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-identity-'));
  try {
    assert.equal(identities.isOwnerScope(dir, 'qq:u:123'), false);
    const proposed = identities.propose(dir, {
      target: 'owner',
      members: [
        { platform: 'qq', userId: '123', displayName: '主人QQ' },
        { platform: 'wechat', userId: 'wxid_owner', displayName: '主人微信' },
      ],
      evidence: [{ source: 'test', text: '主人明确绑定' }],
      confidence: 0.9,
    });
    assert.equal(proposed.candidate.status, 'pending');
    assert.equal(identities.isOwnerScope(dir, 'qq:u:123'), false, 'pending must not count');
    const approved = identities.decide(dir, proposed.candidate.id, 'approved', { approvedBy: 'master', ownerConfirm: true });
    assert.equal(approved.candidate.status, 'approved');
    assert.equal(identities.isOwnerScope(dir, 'qq:u:123'), true);
    assert.equal(identities.isOwnerScope(dir, 'wechat:u:wxid_owner'), true);
    assert.equal(identities.isOwnerScope(dir, 'wechat:g:room@chatroom'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('identity reject never maps scopes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-identity-reject-'));
  try {
    const proposed = identities.propose(dir, { members: [{ platform: 'qq', userId: '999' }] });
    identities.decide(dir, proposed.candidate.id, 'rejected', { approvedBy: 'master' });
    assert.equal(identities.isOwnerScope(dir, 'qq:u:999'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('realName alone is enough and becomes an alias', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-identity-name-'));
  try {
    const proposed = identities.propose(dir, {
      target: 'owner',
      members: [{ platform: 'wechat', userId: 'wxid_n', realName: '张三' }],
    });
    identities.decide(dir, proposed.candidate.id, 'approved', { approvedBy: 'master', ownerConfirm: true });
    const data = identities.load(dir);
    assert.equal(data.identities.owner.members[0].realName, '张三');
    assert.ok(data.identities.owner.aliases.includes('张三'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('split can be reopened and nickname is saved as alias on approval', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-identity-reopen-'));
  try {
    const proposed = identities.propose(dir, { target: 'owner', members: [{ platform: 'qq', userId: '321', displayName: '旧昵称' }] });
    identities.decide(dir, proposed.candidate.id, 'split', { approvedBy: 'master' });
    identities.reopen(dir, proposed.candidate.id);
    identities.updateCandidate(dir, proposed.candidate.id, {
      members: [{ platform: 'qq', userId: '321', nickname: '主人昵称', realName: '张三' }],
      aliases: ['爹'],
    });
    const approved = identities.decide(dir, proposed.candidate.id, 'approved', { approvedBy: 'master', ownerConfirm: true });
    const data = identities.load(dir);
    assert.equal(approved.candidate.status, 'approved');
    assert.equal(data.identities.owner.members[0].nickname, '主人昵称');
    assert.equal(data.identities.owner.members[0].realName, '张三');
    assert.ok(data.identities.owner.aliases.includes('主人昵称'));
    assert.ok(data.identities.owner.aliases.includes('张三'));
    assert.ok(data.identities.owner.aliases.includes('爹'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
