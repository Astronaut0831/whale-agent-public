'use strict';

/**
 * One-shot controlled migration for pre-ADR-0014 facts.
 * - dry-run by default
 * - backup before write
 * - classifies only known owner scopes; never promotes group facts
 * - optionally proposes an owner identity candidate; never auto-approves
 *
 * Usage:
 *   node tools/memory-identity-migrate.js --dry-run
 *   node tools/memory-identity-migrate.js --apply --propose-owner
 */

const fs = require('node:fs');
const path = require('node:path');
const identities = require('./identity-store');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const MEM = path.join(DATA, 'memories.json');
const BACKUP = path.join(ROOT, '..', 'backups');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || fallback; } catch { return fallback; }
}

function ownerScopes() {
  const cfg = readJson(path.join(ROOT, 'config.json'), {});
  const wxids = ((cfg.persona || {}).master || {}).wxids || [];
  const access = readJson(path.join(DATA, 'platform-access.json'), {});
  const qqOwner = String((((access.qq || {}).owner) || ''));
  const set = new Set(['gui:whale', 'self:whale']);
  for (const id of wxids) if (id) set.add('wechat:u:' + String(id));
  if (qqOwner) set.add('qq:u:' + qqOwner);
  return { set, wxids: wxids.map(String), qqOwner };
}

function classify(scope, about, knownOwner) {
  const isGroup = String(scope).includes(':g:');
  const ownerScope = knownOwner.has(String(scope));
  if (ownerScope) {
    if (about === 'her') return { subjectId: 'whale', audience: 'self' };
    if (about === 'relation') return { subjectId: 'relationship:owner', audience: 'owner' };
    if (about === 'user') return { subjectId: 'owner', audience: 'owner' };
    return { subjectId: 'other', audience: 'owner' };
  }
  if (about === 'her') return { subjectId: 'whale', audience: 'scope' };
  if (isGroup) return { subjectId: 'group', audience: 'scope' };
  return { subjectId: about === 'other' ? 'other' : 'other', audience: 'scope' };
}

function plan() {
  const data = readJson(MEM, null);
  if (!data || !data.sessions) throw new Error('memories.json missing/invalid');
  const { set, wxids, qqOwner } = ownerScopes();
  const changes = [];
  const byScope = {};
  for (const [scope, sess] of Object.entries(data.sessions)) {
    for (const it of (sess && sess.items) || []) {
      if ((it.state || 'active') !== 'active') continue;
      if (it.subjectId && it.audience) continue;
      const c = classify(scope, String(it.about || 'other'), set);
      changes.push({ scope, id: it.id, text: String(it.text || '').slice(0, 80), ...c, about: it.about || 'other' });
      const key = scope + ' → ' + c.subjectId + '/' + c.audience;
      byScope[key] = (byScope[key] || 0) + 1;
    }
  }
  return { data, changes, byScope, wxids, qqOwner };
}

function apply({ proposeOwner = false } = {}) {
  const p = plan();
  if (!p.changes.length) return { ...p, backup: '', applied: 0 };
  fs.mkdirSync(BACKUP, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(BACKUP, 'memories.json.bak-identity-' + stamp);
  fs.copyFileSync(MEM, backup);
  const byId = new Map(p.changes.map((c) => [String(c.id), c]));
  let applied = 0;
  for (const [scope, sess] of Object.entries(p.data.sessions)) {
    for (const it of (sess && sess.items) || []) {
      const c = byId.get(String(it.id));
      if (!c) continue;
      it.subjectId = c.subjectId;
      it.audience = c.audience;
      it.identityMigratedAt = Date.now();
      applied += 1;
    }
  }
  const tmp = MEM + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(p.data, null, 1), 'utf8');
  fs.renameSync(tmp, MEM);

  let candidate = null;
  if (proposeOwner && p.wxids.length) {
    const members = p.wxids.map((userId) => ({ platform: 'wechat', userId, displayName: '主人' }));
    if (p.qqOwner) members.push({ platform: 'qq', userId: p.qqOwner, displayName: '主人' });
    candidate = identities.propose(DATA, {
      target: 'owner',
      members,
      evidence: [{ source: 'controlled-migration', text: '主人身份来自现有 config/persona.master + platform-access.qq.owner' }],
      confidence: 1,
      proposedBy: 'controlled-migration',
    }).candidate;
  }
  return { ...p, backup, applied, candidate };
}

if (require.main === module) {
  const applyFlag = process.argv.includes('--apply');
  const proposeOwner = process.argv.includes('--propose-owner');
  try {
    if (!applyFlag) {
      const p = plan();
      console.log(JSON.stringify({ mode: 'dry-run', changes: p.changes.length, byScope: p.byScope, sample: p.changes.slice(0, 8) }, null, 2));
    } else {
      const r = apply({ proposeOwner });
      console.log(JSON.stringify({ mode: 'apply', applied: r.applied, backup: r.backup, candidate: r.candidate && r.candidate.id, byScope: r.byScope }, null, 2));
    }
  } catch (e) {
    console.error(String(e && e.message || e));
    process.exit(1);
  }
}

module.exports = { plan, apply, classify, ownerScopes };
