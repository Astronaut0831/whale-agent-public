'use strict';

/**
 * S25 identity registry.
 * Stable key = platform + platform_user_id; nicknames are display aliases only.
 */

function asStrings(value) {
  return Array.isArray(value) ? value.map((x) => String(x || '').trim()).filter(Boolean) : [];
}

function normalizeBinding(raw, fallback = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const platform = String(raw.platform || fallback.platform || '').toLowerCase();
  const userId = String(raw.userId || raw.id || fallback.userId || '').trim();
  if (!platform || !userId) return null;
  return {
    platform,
    userId,
    aliases: [...new Set([
      ...asStrings(raw.aliases),
      ...asStrings(raw.displayName ? [raw.displayName] : []),
      ...asStrings(fallback.aliases),
    ])],
  };
}

function buildIdentity(cfg = {}) {
  const raw = (cfg.identity && typeof cfg.identity === 'object') ? cfg.identity : {};
  const persona = cfg.persona || {};
  const master = persona.master || {};
  const owner = (raw.owner && typeof raw.owner === 'object') ? raw.owner : {};
  const ownerPersonId = String(owner.personId || 'person_master');
  const bindings = [];

  for (const b of (Array.isArray(owner.bindings) ? owner.bindings : [])) {
    const x = normalizeBinding(b);
    if (x) bindings.push(x);
  }

  // Compatibility: existing persona.master.wxids/names becomes a WeChat binding.
  if (!bindings.length) {
    const wxids = asStrings(master.wxids);
    const names = asStrings(master.names);
    for (const userId of wxids) {
      bindings.push({ platform: 'wechat', userId, aliases: names });
    }
  }

  const people = [];
  for (const p of (Array.isArray(raw.people) ? raw.people : [])) {
    if (!p || typeof p !== 'object') continue;
    const personId = String(p.personId || p.id || '').trim();
    if (!personId) continue;
    const bs = (Array.isArray(p.bindings) ? p.bindings : []).map((b) => normalizeBinding(b)).filter(Boolean);
    people.push({ personId, bindings: bs });
  }

  const ownerBindings = bindings.map((b) => ({ ...b, personId: ownerPersonId, role: 'owner' }));
  const allBindings = [...ownerBindings];
  for (const p of people) {
    for (const b of p.bindings) {
      allBindings.push({ ...b, personId: p.personId, role: 'person' });
    }
  }

  return {
    subject: String(raw.subject || 'whale'),
    owner: { personId: ownerPersonId, bindings: ownerBindings },
    people,
    bindings: allBindings,
  };
}

function resolvePerson(identity, { platform = '', userId = '' } = {}) {
  const p = String(platform || '').toLowerCase();
  const u = String(userId || '');
  const found = (identity && identity.bindings || []).find((b) => b.platform === p && b.userId === u);
  if (!found) return null;
  return {
    personId: found.personId,
    role: found.role,
    isOwner: found.role === 'owner',
    displayName: found.aliases[0] || u,
    aliases: found.aliases,
  };
}

function ownerLabel(identity) {
  const bindings = (identity && identity.owner && identity.owner.bindings) || [];
  if (!bindings.length) return '';
  const labels = [];
  for (const b of bindings) {
    const name = (b.aliases && b.aliases[0]) || b.userId;
    labels.push(name + '（' + b.platform + ':' + b.userId + '）');
  }
  return [...new Set(labels)].join('、');
}

function identityPrompt(identity, { platform = '', userId = '' } = {}) {
  if (!identity || !identity.owner || !identity.owner.bindings.length) return '';
  const owner = ownerLabel(identity);
  const who = resolvePerson(identity, { platform, userId });
  const lines = [
    '【身份绑定】鲸鲸是跨平台统一主体；昵称只是显示名，稳定 ID 才是身份。',
    '你的主人是：' + owner + '。',
  ];
  if (who) {
    lines.push(who.isOwner
      ? '当前说话者就是你的主人。'
      : '当前说话者是「' + who.displayName + '」，不是主人。');
  }
  return lines.join('\n');
}

function loadIdentity(cfg) {
  return buildIdentity(cfg || {});
}

module.exports = { buildIdentity, loadIdentity, resolvePerson, identityPrompt, ownerLabel };
