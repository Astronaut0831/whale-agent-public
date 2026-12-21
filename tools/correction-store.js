'use strict';

/** Correction candidates: weak corrections await review; strong ones never enter here. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = 'correction-candidates.json';
const MAX_OLD_CHARS = 120;
const MAX_NEW_CHARS = 300;

function looksLikeTranscript(text) {
  const s = String(text || '');
  const speakerLine = /(^|\n)\s*[^\n：:]{1,24}[：:]/.test(s);
  return (speakerLine && /\n\s*\n/.test(s))
    || /(^|\n)\s*(?:群聊|私聊)\s+(?:QQ|微信)\b/.test(s)
    || /(^|\n)\s*(?:群聊|私聊|QQ|微信)\s*[\[［]/.test(s)
    || /\[\[分泡\]\]/.test(s);
}

function file(dataDir) {
  return path.join(String(dataDir || path.join(__dirname, '..', 'data')), FILE);
}

function blank() {
  return { candidates: [] };
}

function load(dataDir) {
  try {
    const d = JSON.parse(fs.readFileSync(file(dataDir), 'utf8')) || {};
    return { candidates: Array.isArray(d.candidates) ? d.candidates : [] };
  } catch {
    return blank();
  }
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

function propose(dataDir, { scope, oldHint = '', newFact = '', evidence = '', confidence = 0.5, source = 'rule' } = {}) {
  const s = String(scope || '');
  const old = String(oldHint || '').trim();
  const next = String(newFact || '').trim();
  if (!s || (!old && !next)) throw new Error('scope/oldHint/newFact required');
  if (old.length > MAX_OLD_CHARS || next.length > MAX_NEW_CHARS) throw new Error('correction candidate too long');
  if (looksLikeTranscript(old) || looksLikeTranscript(next)) throw new Error('transcript-like correction rejected');
  const d = load(dataDir);
  const hit = d.candidates.find((c) => c.status === 'pending' && c.scope === s && c.oldHint === old && c.newFact === next);
  if (hit) return { candidate: hit, existing: true };
  const candidate = {
    id: 'corr_' + crypto.randomUUID(),
    scope: s,
    oldHint: old,
    newFact: next,
    evidence: String(evidence || '').slice(0, 500),
    confidence: Math.max(0, Math.min(1, Number(confidence) || 0.5)),
    source: String(source || 'rule').slice(0, 80),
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

function prepareDecision(d, id, status, { by = 'master' } = {}) {
  if (!['approved', 'rejected'].includes(status)) throw new Error('bad status');
  const c = d.candidates.find((x) => x.id === String(id || ''));
  if (!c) throw new Error('candidate not found');
  if (c.status !== 'pending') return { candidate: c, already: true };
  c.status = status;
  c.decidedAt = Date.now();
  c.decidedBy = String(by || 'master').slice(0, 80);
  return { candidate: c, already: false };
}

function decide(dataDir, id, status, options) {
  const d = load(dataDir);
  const result = prepareDecision(d, id, status, options);
  if (!result.already) save(dataDir, d);
  return result;
}

module.exports = { file, list, propose, decide, prepareDecision };
