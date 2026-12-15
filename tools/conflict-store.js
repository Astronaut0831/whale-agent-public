'use strict';

/** Pending fact conflicts. LLM only proposes; master reviews. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function file(dataDir) {
  return path.join(String(dataDir || path.join(__dirname, '..', 'data')), 'fact-conflicts.json');
}

function load(dataDir) {
  try {
    const d = JSON.parse(fs.readFileSync(file(dataDir), 'utf8')) || {};
    return { candidates: Array.isArray(d.candidates) ? d.candidates : [] };
  } catch { return { candidates: [] }; }
}

function save(dataDir, d) {
  const f = file(dataDir);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(d, null, 1), 'utf8');
  fs.renameSync(tmp, f);
}

function list(dataDir) {
  return load(dataDir).candidates;
}

function propose(dataDir, input = {}) {
  const scope = String(input.scope || '');
  const oldText = String(input.oldText || '').trim();
  const newText = String(input.newText || '').trim();
  if (!scope || !oldText || !newText) throw new Error('scope/oldText/newText required');
  const d = load(dataDir);
  const hit = d.candidates.find((c) => c.status === 'pending' && c.scope === scope
    && c.oldText === oldText && c.newText === newText);
  if (hit) return { candidate: hit, existing: true };
  const candidate = {
    id: 'conf_' + crypto.randomUUID(),
    scope,
    oldText,
    newText,
    subjectId: String(input.subjectId || ''),
    rule: String(input.rule || ''),
    relation: String(input.relation || 'uncertain'),
    reason: String(input.reason || '').slice(0, 300),
    judge: String(input.judge || 'rule'),
    confidence: Math.max(0, Math.min(1, Number(input.confidence) || 0.5)),
    status: 'pending',
    createdAt: Date.now(),
    decidedAt: 0,
    decidedBy: '',
  };
  d.candidates.push(candidate);
  d.candidates = d.candidates.slice(-100);
  save(dataDir, d);
  return { candidate, existing: false };
}

function decide(dataDir, id, status, { by = 'master' } = {}) {
  if (!['approved', 'rejected'].includes(status)) throw new Error('bad status');
  const d = load(dataDir);
  const c = d.candidates.find((x) => x.id === String(id || ''));
  if (!c) throw new Error('candidate not found');
  if (c.status !== 'pending') return { candidate: c, already: true };
  c.status = status;
  c.decidedAt = Date.now();
  c.decidedBy = String(by || 'master').slice(0, 80);
  save(dataDir, d);
  return { candidate: c, already: false };
}

module.exports = { file, list, propose, decide };
