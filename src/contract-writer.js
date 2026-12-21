'use strict';

/** Dual-write Experience and Claim when enabled. Only active Claims enter recall. */
const fs = require('node:fs');
const path = require('node:path');
const { toClaim } = require('./memory-contract');
const { validateClaim } = require('./memory-claim-model');
const claimStore = require('./claim-store');

let DATA_DIR = path.join(__dirname, '..', 'data');
let ENABLED = process.env.MEMORY_CONTRACT_DUAL_WRITE === '1';

function setDataDir(dir) {
  if (dir) {
    DATA_DIR = String(dir);
    claimStore.setDataDir(DATA_DIR);
  }
}
function setEnabled(v) { ENABLED = Boolean(v); }
function enabled() { return ENABLED; }

function append(rows) {
  if (!ENABLED || !rows.length) return false;
  const file = path.join(DATA_DIR, 'memory-contract-events.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  return true;
}

function records({ scope = '', item = {} } = {}) {
  const expId = 'exp_' + String(item.id || '');
  const parts = String(scope || '').split(':');
  const experience = {
    type: 'experience',
    id: expId,
    occurredAt: Number(item.validFrom) || Number(item.ts) || 0,
    recordedAt: Number(item.recordedAt) || Date.now(),
    platform: parts[0] || 'unknown',
    chatType: parts[1] === 'g' ? 'group' : parts[1] === 'u' ? 'private' : 'unknown',
    scope: String(scope || ''),
    actorId: 'unknown',
    participantIds: [],
    rawText: String(item.text || ''),
    mediaRefs: [],
    sourceMsgIds: Array.isArray(item.msgIds) ? item.msgIds : [],
    visibility: { origin: String(scope || ''), audience: [String(item.audience || 'scope')], sensitivity: String(item.sensitivity || 'normal') },
    extraction: { status: 'done', extractorVersion: 'dual-write-v0' },
  };
  const claim = {
    type: 'claim',
    ...toClaim({ ...item, id: item.id, origin: { session: scope }, audience: item.audience }, [expId]),
  };
  if (!claim.evidence || !claim.evidence.length) claim.status = 'shadow';
  claim.validationIssues = validateClaim(claim);
  return [experience, claim];
}

function recordFact({ scope = '', item = {} } = {}) {
  if (!ENABLED || !item || !item.text) return false;
  const [experience, claim] = records({ scope, item });
  const wrote = append([experience, claim]);
  if (wrote) {
    try {
      claimStore.append([claim]);
    } catch (e) {
      console.error('[claim-store] append failed:', e && e.message);
    }
  }
  return wrote;
}

module.exports = { setDataDir, setEnabled, enabled, records, recordFact };
