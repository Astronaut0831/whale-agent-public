'use strict';

/**
 * Identity registry + reviewed merge candidates.
 * Model/tools may only propose; only an explicit approve/reject decision commits.
 *
 * File: data/identities.json
 * {
 *   version: 1,
 *   identities: { owner|whale|relationship:owner: { id, label, members[], updatedAt } },
 *   map: { "qq:123": "owner", "wechat:wxid_x": "owner" },
 *   candidates: [{ id, target, members, memberKeys, evidence, confidence, status, ... }]
 * }
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = 'identities.json';
const TARGETS = new Set(['owner', 'whale', 'relationship:owner']);
const PLATFORMS = new Set(['qq', 'wechat']);

function idFile(dataDir) {
  return path.join(String(dataDir || path.join(__dirname, '..', 'data')), FILE);
}

function blank() {
  return {
    version: 1,
    identities: {
      owner: { id: 'owner', label: '主人', aliases: [], members: [], updatedAt: 0 },
      whale: { id: 'whale', label: '鲸鲸', aliases: [], members: [], updatedAt: 0 },
      'relationship:owner': { id: 'relationship:owner', label: '主人×鲸鲸', aliases: [], members: [], updatedAt: 0 },
    },
    map: {},
    candidates: [],
  };
}

function normalizeMember(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const m = raw.match(/^(qq|wechat)[:/](.+)$/i);
    if (!m) return null;
    return { platform: m[1].toLowerCase(), userId: String(m[2]), nickname: '', realName: '', displayName: '' };
  }
  const platform = String(raw.platform || '').toLowerCase();
  const userId = String(raw.userId || raw.user_id || raw.id || '').trim();
  if (!PLATFORMS.has(platform) || !userId) return null;
  const nickname = String(raw.nickname || raw.displayName || raw.name || '').trim().slice(0, 80);
  const realName = String(raw.realName || raw.real_name || raw.fullName || '').trim().slice(0, 80);
  const groups = (Array.isArray(raw.groups) ? raw.groups : []).map((g) => ({
    chatId: String(g && g.chatId || '').trim().slice(0, 120),
    alias: String(g && g.alias || '').trim().slice(0, 80),
    visible: g && g.visible === false ? false : true,
    ...(g?.bot === true ? { bot: true } : {}),
  })).filter((g) => g.chatId);
  return {
    platform,
    userId,
    nickname,
    realName,
    groups,
    // 兼容旧 UI/数据：没有昵称时用姓名作为展示名
    displayName: nickname || realName,
  };
}

function hasName(member) {
  return Boolean(String(member && (member.nickname || member.realName || member.displayName) || '').trim());
}

function keyOf(member) {
  return member.platform + ':' + member.userId;
}

function load(dataDir) {
  try {
    const data = JSON.parse(fs.readFileSync(idFile(dataDir), 'utf8')) || {};
    const base = blank();
    return {
      ...base,
      ...data,
      identities: { ...base.identities, ...(data.identities || {}) },
      map: data.map && typeof data.map === 'object' ? data.map : {},
      candidates: Array.isArray(data.candidates) ? data.candidates : [],
    };
  } catch {
    return blank();
  }
}

function save(dataDir, data) {
  const file = idFile(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { encoding:'utf8', flush:true });
  fs.renameSync(tmp, file);
}

function list(dataDir) {
  const data = load(dataDir);
  return {
    identities: data.identities,
    map: data.map,
    candidates: data.candidates.map((c) => ({
      ...c,
      members: (c.members || []).map(normalizeMember).filter(Boolean),
    })),
  };
}

function propose(dataDir, input = {}) {
  const rawTarget = String(input.target || '').trim();
  if (rawTarget && rawTarget !== 'member' && !TARGETS.has(rawTarget)) throw new Error('invalid identity target');
  const target = rawTarget || 'member';
  const members = (Array.isArray(input.members) ? input.members : []).map(normalizeMember).filter(Boolean);
  if (members.length < 1) throw new Error('members required');
  const keys = [...new Set(members.map(keyOf))].sort();
  const data = load(dataDir);
  const same = data.candidates.find((c) => c.status === 'pending' && String(c.target) === target
    && JSON.stringify([...(c.memberKeys || [])].sort()) === JSON.stringify(keys));
  if (same) return { candidate: same, existing: true };

  const candidate = {
    id: 'idc_' + crypto.randomUUID(),
    target,
    proposedId: String(input.proposedId || '').trim().toLowerCase().slice(0, 40),
    label: String(input.label || '').trim().slice(0, 80),
    members,
    memberKeys: keys,
    evidence: (Array.isArray(input.evidence) ? input.evidence : []).map((e) => ({
      source: String(e && e.source || '').slice(0, 80),
      text: String(e && e.text || '').slice(0, 500),
      ts: Number(e && e.ts) || Date.now(),
    })).slice(0, 20),
    confidence: Math.max(0, Math.min(1, Number(input.confidence) || 0.5)),
    proposedBy: String(input.proposedBy || 'model').slice(0, 80),
    aliases: [],
    status: 'pending',
    createdAt: Date.now(),
    decidedAt: 0,
    approvedBy: '',
    reason: '',
  };
  data.candidates.push(candidate);
  data.candidates = data.candidates.slice(-200);
  save(dataDir, data);
  return { candidate, existing: false };
}

function decide(dataDir, id, decision, input = {}) {
  const status = String(decision || '');
  if (!['approved', 'rejected', 'split'].includes(status)) throw new Error('bad decision');
  const data = load(dataDir);
  const candidate = data.candidates.find((c) => c.id === String(id || ''));
  if (!candidate) throw new Error('candidate not found');
  if (candidate.status !== 'pending') return { candidate, already: true, keys: [] };

  candidate.status = status;
  candidate.decidedAt = Date.now();
  candidate.approvedBy = String(input.approvedBy || 'master').slice(0, 80);
  candidate.reason = String(input.reason || '').slice(0, 500);

  const keys = [];
  if (status === 'approved') {
    if (String(candidate.target) === 'owner' && input.ownerConfirm !== true) {
      throw new Error('owner candidate requires explicit confirmation');
    }
    if ((candidate.members || []).some((m) => !hasName(m))) throw new Error('每个账号至少需要昵称或姓名');
    if (String(candidate.target) === 'member') {
      const id = String(candidate.proposedId || ('person_' + crypto.randomUUID().slice(0, 8))).trim().toLowerCase();
      if (!/^[a-z][a-z0-9:_-]{1,40}$/.test(id) || TARGETS.has(id)) throw new Error('invalid member identity id');
      const identity = data.identities[id] || {
        id,
        label: candidate.members?.[0]?.realName || candidate.members?.[0]?.nickname || candidate.label || id,
        aliases: [], members: [],
      };
      const byKey = new Map((identity.members || []).map((m) => [keyOf(m), m]));
      for (const member of candidate.members || []) {
        const key = keyOf(member);
        if (data.map[key] && data.map[key] !== id) throw Error('账号已绑定其他身份，请先核对绑定');
        byKey.set(key, member);
        data.map[key] = id;
        keys.push(key);
      }
      const aliases = new Set([...(identity.aliases || [])]);
      for (const member of candidate.members || []) {
        if (member.nickname) aliases.add(String(member.nickname).slice(0, 80));
        if (member.realName) aliases.add(String(member.realName).slice(0, 80));
      }
      identity.aliases = [...aliases];
      identity.members = [...byKey.values()];
      identity.updatedAt = Date.now();
      data.identities[id] = identity;
      save(dataDir, data);
      return { candidate, already: false, keys, identityId: id };
    }
    if ((candidate.members || []).some((m) => !hasName(m))) throw new Error('每个账号至少需要昵称或姓名');
    const target = String(candidate.target || '');
    if (!TARGETS.has(target)) throw new Error('candidate target required; refusing to default to owner');
    const identity = data.identities[target] || { id: target, label: target, aliases: [], members: [] };
    const byKey = new Map((identity.members || []).map((m) => [keyOf(m), m]));
    for (const member of candidate.members || []) {
      const key = keyOf(member);
      byKey.set(key, member);
      data.map[key] = target;
      keys.push(key);
    }
    const aliases = new Set([...(identity.aliases || [])]);
    for (const member of candidate.members || []) {
      if (member.nickname) aliases.add(String(member.nickname).slice(0, 80));
      if (member.realName) aliases.add(String(member.realName).slice(0, 80));
      if (member.displayName) aliases.add(String(member.displayName).slice(0, 80));
    }
    for (const alias of candidate.aliases || []) if (alias) aliases.add(String(alias).slice(0, 80));
    identity.aliases = [...aliases];
    identity.members = [...byKey.values()];
    identity.updatedAt = Date.now();
    data.identities[target] = identity;
  }
  save(dataDir, data);
  return { candidate, already: false, keys };
}

function reopen(dataDir, id) {
  const data = load(dataDir);
  const candidate = data.candidates.find((c) => c.id === String(id || ''));
  if (!candidate) throw new Error('candidate not found');
  if (candidate.status === 'pending') return { candidate, already: true };
  if (candidate.status === 'approved') throw Error('已确认的绑定请从成员资料维护');
  candidate.status = 'pending';
  candidate.decidedAt = 0;
  candidate.approvedBy = '';
  candidate.reason = '';
  save(dataDir, data);
  return { candidate, already: false };
}

function updateCandidate(dataDir, id, input = {}) {
  const data = load(dataDir);
  const candidate = data.candidates.find((c) => c.id === String(id || ''));
  if (!candidate) throw new Error('candidate not found');
  if (candidate.status !== 'pending') throw new Error('candidate is not pending');
  const members = (Array.isArray(input.members) ? input.members : candidate.members || []).map(normalizeMember).filter(Boolean);
  if (!members.length) throw new Error('members required');
  if (members.some((m) => !hasName(m))) throw new Error('每个账号至少需要昵称或姓名');
  candidate.members = members;
  candidate.memberKeys = [...new Set(members.map(keyOf))].sort();
  const label = String(input.label || members[0].realName || members[0].nickname || candidate.label || '').trim().slice(0, 80);
  if (label) candidate.label = label;
  candidate.aliases = (Array.isArray(input.aliases) ? input.aliases : candidate.aliases || [])
    .map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20);
  candidate.updatedAt = Date.now();
  save(dataDir, data);
  return { candidate };
}

function resolve(dataDir, { platform = '', userId = '', chatId = '' } = {}) {
  const p = String(platform || '').toLowerCase();
  const u = String(userId || '').trim();
  if (!p || !u) return { known: false, role: 'unknown' };
  const data = load(dataDir);
  const id = data.map[p + ':' + u];
  if (!id) return { known: false, role: 'unknown', platform: p, userId: u };
  const item = data.identities[id] || { id, label: id, members: [] };
  const member = (item.members || []).find((m) => String(m.platform) === p && String(m.userId) === u);
  const group = member && (member.groups || []).find((g) => String(g.chatId) === String(chatId));
  if (group && group.visible === false) return { known: false, role: 'hidden', id, platform: p, userId: u };
  return {
    known: true,
    role: id === 'owner' ? 'owner' : group?.bot ? 'bot' : 'member',
    id,
    label: (group && group.alias) || item.label || id,
    platform: p,
    userId: u,
    chatId: String(chatId || ''),
  };
}

function groupBotNames(data, platform, chatId) {
  const names = new Set();
  for (const item of Object.values(data?.identities || {})) {
    if (TARGETS.has(item.id)) continue;
    for (const m of item.members || []) {
      if (m.platform !== platform || data.map?.[keyOf(m)] !== item.id) continue;
      const group = m.groups?.find(g => g.chatId === String(chatId));
      if (!group?.bot || group.visible === false) continue;
      const name = String(group.alias || item.label || '').trim();
      if (name) names.add(name);
    }
  }
  return [...names];
}

function upsertMember(dataDir, input = {}) {
  const id = String(input.id || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9:_-]{1,40}$/.test(id)) throw new Error('invalid identity id');
  if (TARGETS.has(id)) throw new Error('core identity is read-only here');
  const members = (Array.isArray(input.members) ? input.members : [input]).map(normalizeMember).filter(Boolean);
  if (!members.length) throw new Error('members required');
  if (members.some((m) => !hasName(m))) throw new Error('每个账号至少需要昵称或姓名');
  const data = load(dataDir);
  if (input.expectedUpdate !== undefined && input.expectedUpdate !== (data.identities[id]?.updatedAt || 0))
    throw Error('成员资料已更新，请取消编辑并刷新');
  const label = String(input.label || (data.identities[id] && data.identities[id].label) || id).trim().slice(0, 80);
  for (const m of members) {
    const key = keyOf(m);
    const old = data.map[key];
    if (old === 'owner' || old === 'whale' || old === 'relationship:owner') {
      throw new Error('core identity binding is read-only');
    }
    if (old && old !== id) throw Error('账号已绑定其他成员，请先核对绑定');
    data.map[key] = id;
  }
  // remove stale map entries for this identity not present anymore
  const keep = new Set(members.map(keyOf));
  for (const [key, target] of Object.entries(data.map)) {
    if (target === id && !keep.has(key)) delete data.map[key];
  }
  const aliases = [...new Set((Array.isArray(input.aliases) ? input.aliases : [])
    .map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 20);
  data.identities[id] = { id, label: label || id, aliases, members, updatedAt: Date.now() };
  save(dataDir, data);
  return { identity: data.identities[id] };
}

function removeMember(dataDir, id) {
  const key = String(id || '').trim().toLowerCase();
  if (TARGETS.has(key)) throw new Error('core identity cannot be removed');
  const data = load(dataDir);
  if (!data.identities[key]) return { removed: false };
  delete data.identities[key];
  for (const [k, v] of Object.entries(data.map)) if (v === key) delete data.map[k];
  save(dataDir, data);
  return { removed: true };
}

function isOwnerScope(dataDir, scope) {
  const s = String(scope || '');
  if (!s) return false;
  if (s === 'gui:whale') return true;
  const m = s.match(/^([a-z]+):u:(.+)$/i);
  if (!m) return false;
  const data = load(dataDir);
  return data.map[m[1].toLowerCase() + ':' + m[2]] === 'owner';
}

function ownerKeys(dataDir) {
  const data = load(dataDir);
  return Object.entries(data.map).filter(([, v]) => v === 'owner').map(([k]) => k);
}

module.exports = {
  idFile,
  load,
  save,
  list,
  propose,
  decide,
  reopen,
  updateCandidate,
  resolve,
  groupBotNames,
  upsertMember,
  removeMember,
  isOwnerScope,
  ownerKeys,
  normalizeMember,
  keyOf,
};
