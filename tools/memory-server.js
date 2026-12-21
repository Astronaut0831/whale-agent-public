'use strict';

/**
 * 记忆 HTTP 服务：给 DSH agent 的工具调用。
 * 只监听回环；token 复用 bridge inboundToken。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const memories = require('../src/memories');
const identities = require('./identity-store');
const narrative = require('../src/narrative');
const memoryBackup = require('../src/memoryBackup');
const { createEpisodeRuntime } = require('./episode-runtime');
const { runConsolidation } = require('./memory-maintenance');
const { runDigestPass } = require('../src/digestCore');
const { runFactPass, initializeFactCursors } = require('../src/factCore');
const { runEpisodeRawMaintenance } = require('./episode-raw-maintenance');
const { autoCorrect } = require('../src/reconsolidate');
const { detectCorrection, isMetaCorrectionText } = require('../src/correction-cue');
const correctionStore = require('./correction-store');
const conflictStore = require('./conflict-store');
const mediaStore = require('../src/media-store');
const ledgerHealth = require('../src/ledger-health');
const claimStore = require('../src/claim-store');
const claimRecall = require('../src/claim-recall');
const embed = require('../src/embed');
const { fuse } = require('../src/hybrid-recall');
const contractWriter = require('../src/contract-writer');
const trace = require('../src/trace');
const entityMap = require('../src/entity-map');
const { intents } = require('../src/memory-evidence');
const { decision } = require('../src/memory-decision');
const claimVersioning = require('../src/claim-versioning');

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const EPISODE_PREVIEW_CHARS = 2000;
const EPISODE_RAW_DIR = 'episode-raw';
function redactSecrets(text) {
  return String(text || '')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|secret)\s*[:=]\s*)[^\s,;]{8,}/gi, '$1[REDACTED]');
}

function writeRawEpisode(baseDir, user, assistant) {
  const payload = JSON.stringify({ user, assistant });
  const hash = crypto.createHash('sha256').update(payload).digest('hex');
  const dir = path.join(baseDir, EPISODE_RAW_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, hash + '.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, payload, 'utf8');
  return { hash, rawRef: EPISODE_RAW_DIR + '/' + hash + '.json' };
}

function tokenOf(req) {
  return String(req.headers['x-bot-token'] || req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
}

const FORBIDDEN_SCOPE_RE = /^(?:task|coding):|(?:^|:)accept:compact:/i;
function isForbiddenScope(scope) {
  return FORBIDDEN_SCOPE_RE.test(String(scope || ''));
}
function rejectForbiddenScope(res) {
  return send(res, 400, { ok: false, error: 'test/ephemeral scope is not persistent' });
}

function startWorkers({ dataDir, config, llm }) {
  const workerDir = dataDir || path.join(__dirname, '..', 'data');
  const rawRetention = Number(config && config.memory && config.memory.episodeRawRetentionDays);
  const archiveRetention = Number(config && config.memory && config.memory.episodeRawArchiveRetentionDays);
  const rawHours = Number(config && config.memory && config.memory.episodeRawMaintenanceHours) || 6;
  let rawTimer = null;
  if (!(config && config.memory && config.memory.episodeRawMaintenance === false)) {
    const rawTick = () => {
      try {
        const r = runEpisodeRawMaintenance({
          dataDir: workerDir,
          rawRetentionDays: Number.isFinite(rawRetention) ? rawRetention : 30,
          archiveRetentionDays: Number.isFinite(archiveRetention) ? archiveRetention : 180,
        });
        if (r.archived || r.deleted || r.failed) console.error('[memory] raw maintenance:', JSON.stringify(r));
      } catch (e) {
        console.error('[memory] raw maintenance:', e && e.message);
      }
    };
    rawTimer = setInterval(rawTick, Math.max(1, rawHours) * 3600 * 1000);
    if (rawTimer.unref) rawTimer.unref();
  }
  if (!llm) return () => { if (rawTimer) clearInterval(rawTimer); };
  // First deployment: do not reprocess all history; start from the latest episode.
  initializeFactCursors(workerDir);
  const rt = createEpisodeRuntime({
    dataDir,
    llm,
    config: config || {},
    hydrateRaw: 'truncated',
    logger: { info: (m) => console.error(m), warn: (m) => console.error(m), debug: () => {} },
  });
  let digestBusy = false;
  let consolidateBusy = false;
  let factBusy = false;

  const digestTick = async () => {
    if (digestBusy) return;
    digestBusy = true;
    try { await runDigestPass(rt, { force: false }); } catch (e) {
      console.error('[memory] digest worker:', e && e.message);
    } finally { digestBusy = false; }
  };

  const consolidateTick = async () => {
    if (consolidateBusy) return;
    const hour = Number((config && config.memory && config.memory.consolidateHour) ?? 3);
    if (new Date().getHours() < hour) return;
    const stateFile = path.join(dataDir || path.join(__dirname, '..', 'data'), 'memory-consolidate-state.json');
    let lastDay = '';
    try {
      lastDay = JSON.parse(fs.readFileSync(stateFile, 'utf8')).lastDay || '';
    } catch (e) {
      if (!e || e.code !== 'ENOENT') console.error('[memory] consolidate state read failed:', e && e.message);
    }
    const today = new Date().toISOString().slice(0, 10);
    if (lastDay === today) return;
    consolidateBusy = true;
    try {
      await runConsolidation({ dataDir, llm, config, logger: { info: (m) => console.error(m), warn: (m) => console.error(m) } });
    } catch (e) {
      console.error('[memory] consolidate worker:', e && e.message);
    } finally { consolidateBusy = false; }
  };

  const factTick = async () => {
    if (factBusy || !llm || llm.isMock) return;
    factBusy = true;
    try {
      await runFactPass({
        dataDir: workerDir, llm, config: config || {},
        embedUrl: String((config && config.group && config.group.embedUrl) || ''),
        updateCursor: true, maxBatches: 2,
        isOwnerScope: (scope) => scope === 'gui:whale' || identities.isOwnerScope(workerDir, scope),
      });
    } catch (e) {
      console.error('[memory] fact worker:', e && e.message);
    } finally { factBusy = false; }
  };

  const purgeTick = () => {
    try { memories.purgeExpiredDeletes(); mediaStore.sweepTemp(); }
    catch (e) { console.error('[memory] purge tick:', e && e.message); }
  };
  const firstPurge = setTimeout(purgeTick, 30 * 1000);
  const purgeTimer = setInterval(purgeTick, 60 * 60 * 1000);
  const first = setTimeout(digestTick, 15 * 1000);
  const digestTimer = setInterval(digestTick, 5 * 60 * 1000);
  const firstFact = setTimeout(factTick, 25 * 1000);
  const factTimer = setInterval(factTick, 5 * 60 * 1000);
  const consolidateTimer = setInterval(consolidateTick, 30 * 60 * 1000);
  if (first.unref) first.unref();
  if (firstPurge.unref) firstPurge.unref();
  if (purgeTimer.unref) purgeTimer.unref();
  if (digestTimer.unref) digestTimer.unref();
  if (consolidateTimer.unref) consolidateTimer.unref();
  if (firstFact.unref) firstFact.unref();
  if (factTimer.unref) factTimer.unref();
  return () => { clearTimeout(first); clearInterval(digestTimer); clearInterval(consolidateTimer); clearTimeout(firstFact); clearInterval(factTimer); clearTimeout(firstPurge); clearInterval(purgeTimer); if (rawTimer) clearInterval(rawTimer); };
}

function createMemoryServer({ dataDir, token = '', embedUrl = '', config = null, llm = null, root = null } = {}) {
  if (dataDir) {
    memories.setDataDir(dataDir);
    narrative.setDataDir(dataDir);
  }
  const baseDir = dataDir || path.join(__dirname, '..', 'data');
  memoryBackup.recoverInterrupted(baseDir);
  claimStore.setDataDir(baseDir);
  contractWriter.setDataDir(baseDir);
  contractWriter.setEnabled(claimStore.read().length > 0);
  mediaStore.setDataDir(baseDir);
  try { console.log('[ledger-health]', JSON.stringify(ledgerHealth.verifyLedger({ dataDir: baseDir }))); } catch { /* best effort */ }
  const projectRoot = root || path.dirname(baseDir);

  const identityScopeKeys = (candidate) => {
    const keys = [];
    for (const m of (candidate && candidate.members) || []) {
      keys.push(`${m.platform}:${m.userId}`);
      keys.push(`${m.platform}:u:${m.userId}`);
      keys.push(`${m.platform}:user:${m.userId}`);
    }
    return [...new Set(keys)];
  };
  const factsForCandidate = (candidate) => {
    const keys = new Set(identityScopeKeys(candidate));
    const out = [];
    const data = memories.load();
    for (const [scope, sess] of Object.entries(data.sessions || {})) {
      for (const it of sess.items || []) {
        if ((it.state || 'active') !== 'active') continue;
        const sid = String(it.subjectId || '');
        const origin = String((it.origin || {}).session || '');
        if (!keys.has(sid) && !keys.has(origin)) continue;
        out.push({ id: it.id, text: String(it.text || '').slice(0, 200), scope, subjectId: sid, audience: it.audience || '' });
      }
    }
    return out;
  };
  const withIdentity = (candidate) => ({
    ...candidate,
    affectedFacts: factsForCandidate(candidate),
  });
  const episodesFile = path.join(baseDir, 'memory-episodes.jsonl');
const correctionsFile = path.join(baseDir, 'memory-corrections.json');
const episodeIds = new Set();
let episodeIdsLoaded = false;
const loadEpisodeIds = () => {
  if (episodeIdsLoaded) return;
  episodeIdsLoaded = true;
  try {
    let bad = 0;
    for (const line of fs.readFileSync(episodesFile, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { const e = JSON.parse(line); if (e && e.id) episodeIds.add(String(e.id)); } catch { bad += 1; }
    }
    if (bad) console.error('[memory] episode index skipped malformed lines:', bad);
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.error('[memory] episode index load failed:', e.message);
  }
};
let presenceIndex = null;
const presenceForEpisode = (episodeId) => {
  const id = String(episodeId || '');
  if (!id) return null;
  if (!presenceIndex) {
    presenceIndex = new Map();
    try {
      for (const line of fs.readFileSync(path.join(baseDir, 'episode-presence-index.jsonl'), 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (row && row.episodeId) presenceIndex.set(String(row.episodeId), { participantCount: Number(row.participantCount) || 0, senderMapped: row.senderMapped === true });
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') console.error('[memory] presence index load failed:', e.message);
    }
  }
  return presenceIndex.get(id) || null;
};
const presenceRowFor = (episodeId) => {
  const id = String(episodeId || '');
  if (!id) return null;
  for (const name of ['episode-presence-members.jsonl', 'episode-presence-index.jsonl']) {
    try {
      const rows = fs.readFileSync(path.join(baseDir, name), 'utf8').split(/\r?\n/).filter(Boolean).map((x) => JSON.parse(x));
      const row = rows.find((x) => String(x.episodeId || '') === id);
      if (row) return row;
    } catch (e) {
      if (!e || e.code !== 'ENOENT') console.error('[memory] presence rows read failed:', e && e.message);
    }
  }
  return null;
};
const correctionBasis = (scope, oldHint, newFact) => {
  try {
    const rows = JSON.parse(fs.readFileSync(correctionsFile, 'utf8')) || [];
    return rows.some((x) => String(x.scope) === String(scope)
      && String(x.oldText || '') === String(oldHint || '')
      && String(x.text || '') === String(newFact || ''));
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.error('[memory] correction basis load failed:', e.code || 'invalid JSON');
    return false;
  }
};

const correctedStoreProposal = (scope, seen) => {
  try {
    correctionStore.propose(baseDir, {
      scope,
      oldHint: seen.oldHint || '',
      newFact: seen.newFact || '',
      evidence: String(seen.pattern || ''),
      confidence: seen.strong ? 0.8 : 0.4,
      source: 'rule',
    });
  } catch (e) { console.error('[memory] correction candidate failed:', e && e.message); }
};

const applyCorrection = async ({ scope, oldHint, newFact, about = '', quote = '', episodeId, candidateId, requireTarget = false } = {}) => {
  if (isMetaCorrectionText(newFact)) {
    const r = memories.correct(scope, { oldText: oldHint, newText: newFact, episodeId, candidateId, allowFeedbackOnly: !requireTarget });
    if (!r.applied) return { applied: false, reason: 'old fact not found or ambiguous' };
    return { applied: true, superseded: r.superseded, factSkipped: true, oldText: oldHint };
  }
  const result = await memories.replaceFact(scope, {
    oldText: oldHint, newText: newFact, requireTarget, embedUrl, candidateId,
    evidence: { quote: String(quote || newFact).slice(0, 240), episodeId, confidence: 0.95, about },
  });
  return result;
};

  return http.createServer(async (req, res) => {
    const requestId = trace.resolve(req);
    const startedAt = Date.now();
    res.setHeader('x-request-id', requestId);
    res.setHeader('x-trace-id', requestId);
    try {
      if (token && tokenOf(req) !== token) return send(res, 401, { ok: false, error: 'bad token' });
      if (fs.existsSync(path.join(baseDir, '.memory-restore', 'pending.json')))
        return send(res, 503, { ok: false, error: 'memory restore recovery required' });
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/health') {
        return send(res, 200, { ok: true, ledger: ledgerHealth.verifyLedger({ dataDir: baseDir }) });
      }
      if (req.method === 'GET' && url.pathname === '/claims') {
        const scope = String(url.searchParams.get('scope') || '');
        const q = String(url.searchParams.get('q') || '').trim();
        const status = String(url.searchParams.get('status') || '').trim();
        const items = claimStore.search({ q, scope, status });
        return send(res, 200, { ok: true, count: items.length, items: items.slice(0, 200) });
      }
      if (req.method === 'GET' && url.pathname === '/metrics') {
        let memoryItems = 0;
        let memoryActive = 0;
        let maxScopeItems = 0;
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(baseDir, 'memories.json'), 'utf8'));
          for (const sess of Object.values(raw.sessions || {})) {
            const items = Array.isArray(sess) ? sess : (sess.items || []);
            maxScopeItems = Math.max(maxScopeItems, items.length);
            for (const item of items) {
              memoryItems += 1;
              if ((item.state || 'active') === 'active') memoryActive += 1;
            }
          }
        } catch (e) { console.error('[memory] metrics memory read failed:', e && e.message); }
        let episodes = 0;
        try {
          episodes = fs.readFileSync(episodesFile, 'utf8').split(/\r?\n/).filter(Boolean).length;
        } catch (e) { console.error('[memory] metrics episodes read failed:', e && e.message); }
        const corrections = correctionStore.list(baseDir);
        const conflicts = conflictStore.list(baseDir);
        const identity = identities.list(baseDir);
        return send(res, 200, {
          ok: true,
          memory: { items: memoryItems, active: memoryActive, maxScopeItems },
          episodes,
          review: {
            corrections: corrections.filter((x) => x.status === 'pending').length,
            conflicts: conflicts.filter((x) => x.status === 'pending').length,
            identities: (identity.candidates || []).filter((x) => x.status === 'pending').length,
          },
        });
      }
      const body = req.method === 'POST' ? JSON.parse(await readBody(req) || '{}') : {};

      if (req.method === 'GET' && url.pathname === '/identity/list') {
        const d = identities.list(baseDir);
        return send(res, 200, {
          ok: true,
          identities: d.identities,
          map: d.map,
          candidates: d.candidates.map(withIdentity),
        });
      }

      if (req.method === 'POST' && url.pathname === '/identity/propose') {
        const r = identities.propose(baseDir, {
          target: body.target,
          proposedId: body.proposedId,
          label: body.label,
          members: body.members,
          evidence: body.evidence,
          confidence: body.confidence,
          proposedBy: body.proposedBy || 'model',
        });
        return send(res, 200, { ok: true, candidate: withIdentity(r.candidate), existing: r.existing });
      }

      if (req.method === 'POST' && url.pathname === '/identity/approve') {
        const r = identities.decide(baseDir, String(body.id || ''), 'approved', { approvedBy: body.approvedBy, ownerConfirm: body.ownerConfirm === true });
        const keys = identityScopeKeys(r.candidate);
        const rebound = r.already || String(r.candidate.target) === 'member' ? 0 : memories.rebindIdentity({ keys, target: r.candidate.target || 'owner' });
        return send(res, 200, { ok: true, candidate: withIdentity(r.candidate), rebound, keys });
      }

      if (req.method === 'POST' && (url.pathname === '/identity/reject' || url.pathname === '/identity/split')) {
        const status = url.pathname.endsWith('/split') ? 'split' : 'rejected';
        const r = identities.decide(baseDir, String(body.id || ''), status, { approvedBy: body.approvedBy, reason: body.reason });
        return send(res, 200, { ok: true, candidate: withIdentity(r.candidate) });
      }

      if (req.method === 'POST' && url.pathname === '/identity/reopen') {
        const r = identities.reopen(baseDir, String(body.id || ''));
        return send(res, 200, { ok: true, candidate: withIdentity(r.candidate), already: r.already });
      }

      if (req.method === 'POST' && url.pathname === '/identity/update') {
        const r = identities.updateCandidate(baseDir, String(body.id || ''), {
          members: body.members,
          aliases: body.aliases,
          label: body.label,
        });
        return send(res, 200, { ok: true, candidate: withIdentity(r.candidate) });
      }

      if (req.method === 'GET' && url.pathname === '/identity/resolve') {
        return send(res, 200, {
          ok: true,
          result: identities.resolve(baseDir, {
            platform: url.searchParams.get('platform'),
            userId: url.searchParams.get('userId'),
            chatId: url.searchParams.get('chatId'),
          }),
        });
      }

      if (req.method === 'POST' && url.pathname === '/identity/member') {
        try {
          const r = identities.upsertMember(baseDir, {
            expectedUpdate: body.updatedAt,
            id: body.id,
            label: body.label,
            aliases: body.aliases,
            members: body.members,
          });
          return send(res, 200, { ok: true, identity: r.identity });
        } catch (e) {
          return send(res, 400, { ok: false, error: String(e && e.message || e) });
        }
      }

      if (req.method === 'POST' && url.pathname === '/identity/member/remove') {
        try {
          const r = identities.removeMember(baseDir, body.id);
          return send(res, 200, { ok: true, ...r });
        } catch (e) {
          return send(res, 400, { ok: false, error: String(e && e.message || e) });
        }
      }

      if (req.method === 'GET' && url.pathname === '/correction/list') {
        return send(res, 200, { ok: true, candidates: correctionStore.list(baseDir) });
      }

      if (req.method === 'POST' && url.pathname === '/correction/approve') {
        const id = String(body.id || '');
        const candidate = correctionStore.list(baseDir).find((x) => x.id === id);
        if (!candidate) return send(res, 404, { ok: false, error: 'candidate not found' });
        if (candidate.status !== 'pending') return send(res, 409, { ok: false, error: 'candidate already decided' });
        const applied = await applyCorrection({
          candidateId: id, scope: candidate.scope,
          oldHint: candidate.oldHint,
          newFact: candidate.newFact,
          requireTarget: Boolean(String(candidate.oldHint || '').trim()),
        });
        if (!applied.applied) return send(res, 400, { ok: false, error: applied.reason || 'old fact not found' });
        const decided = correctionStore.list(baseDir).find(x => x.id === id);
        return send(res, 200, { ok: true, ...applied, candidate: decided });
      }

      if (req.method === 'POST' && url.pathname === '/correction/reject') {
        const decided = correctionStore.decide(baseDir, String(body.id || ''), 'rejected', { by: 'master' });
        return send(res, 200, { ok: true, candidate: decided.candidate });
      }

      if (req.method === 'GET' && url.pathname === '/conflict/list') {
        return send(res, 200, { ok: true, candidates: conflictStore.list(baseDir) });
      }

      if (req.method === 'POST' && url.pathname === '/conflict/approve') {
        const id = String(body.id || '');
        const candidate = conflictStore.list(baseDir).find((x) => x.id === id);
        if (!candidate) return send(res, 404, { ok: false, error: 'candidate not found' });
        if (candidate.status !== 'pending') return send(res, 409, { ok: false, error: '该冲突已处理' });
        const old = memories.listFacts(candidate.scope).find((x) => x.text === candidate.oldText);
        if (!old || !String(candidate.newText || '').trim()) return send(res, 409, { ok: false, error: '旧记忆已变化或新内容为空，请重新核对' });
        if (candidate.oldText === String(candidate.newText).trim()) return send(res, 409, { ok: false, error: '新旧记忆一致' });
        let added = false;
        const newText = String(candidate.newText || '').trim();
        if (newText && !memories.listFacts(candidate.scope).some((x) => x.state === 'active' && x.text === newText)) {
          await memories.addMany(candidate.scope, [newText], {
            embedUrl,
            source: 'conflict-review',
            subjects: [String((old && old.subjectId) || '')],
            audiences: [String((old && old.audience) || 'scope')],
            evidences: [{ quote: String(candidate.reason || newText).slice(0, 240), msgIds: [], confidence: 0.8 }],
          });
          added = true;
        }
        if (!memories.listFacts(candidate.scope).some(x => x.state === 'active' && x.text === newText))
          return send(res, 409, { ok: false, error: '新记忆未生效，未替换旧内容' });
        memories.supersedeById(candidate.scope, old.id, 'conflict-review');
        conflictStore.decide(baseDir, id, 'approved', { by: 'master' });
        return send(res, 200, { ok: true, superseded: Boolean(old), added });
      }

      if (req.method === 'POST' && url.pathname === '/conflict/reject') {
        const decided = conflictStore.decide(baseDir, String(body.id || ''), 'rejected', { by: 'master' });
        return send(res, 200, { ok: true, candidate: decided.candidate });
      }

      if (req.method === 'POST' && ['/recall', '/memory/decision'].includes(url.pathname)) {
        const scope = String(body.scope || '');
        if (!scope) return send(res, 400, { ok: false, error: 'scope required' });
        const isOwnerScope = identities.isOwnerScope(baseDir, scope);
        const envSource = String(process.env.MEMORY_RECALL_SOURCE || '').trim();
        const asOf = Number(body.asOf ?? 0);
        if (!Number.isSafeInteger(asOf) || asOf < 0) return send(res, 400, { ok: false, error: 'invalid asOf' });
        if (url.pathname === '/memory/decision') {
          if (!intents.includes(body.intent) || typeof body.query !== 'string' || !body.query.trim()
            || (body.asOf !== undefined && (!Number.isSafeInteger(body.asOf) || asOf <= 0 || asOf > Date.now()))) {
            return send(res, 400, { ok: false, error: 'invalid decision request' });
          }
          const result = decision(baseDir, { scope, isOwnerScope: scope === 'gui:whale' || isOwnerScope,
            intent: body.intent, query: body.query, asOf, viewerKey: body.viewerKey });
          return send(res, 200, { ok: true, ...result });
        }
        // Claim versions do not encode a complete history of fact state.
        const source = asOf ? 'fact' : String(body.source ||
          (envSource === 'claim' || envSource === 'fact' ? envSource : (claimStore.read().length ? 'claim' : 'fact')));
        const queryText = String(body.query || '');
        let qv = null;
        if (source !== 'fact' && embedUrl) {
          try {
            const vecs = await embed.embedTexts([queryText], { url: embedUrl, timeoutMs: 1500 });
            qv = (vecs && vecs[0]) || null;
          } catch (e) { console.error('[memory] claim embed failed:', e && e.message); }
        }
        const claim = () => {
          // Read both stores after all asynchronous work, including hybrid fact search.
          const factsById = new Map();
          try {
            const raw = JSON.parse(fs.readFileSync(path.join(baseDir, 'memories.json'), 'utf8'));
            for (const sess of Object.values(raw.sessions || {})) {
              for (const item of (sess.items || [])) if (item && item.id) factsById.set(String(item.id), item);
            }
          } catch (e) {
            if (e.code !== 'ENOENT') throw new Error('fact lifecycle unavailable');
          }
          const items = claimRecall.recallClaimsScored(claimStore.read(), {
            scope, query: queryText, limit: Number(body.limit) || 4,
            isMaster: body.isMaster === true,
            excludeModalities: Array.isArray(body.excludeModalities) ? body.excludeModalities : [],
            factsById, qv,
          });
          return { text: '', items };
        };
        let r;
        if (source === 'claim') r = claim();
        else {
          r = await memories.blockForAudience(scope, String(body.query || ''), {
            topK: Number(body.limit) || 4,
            embedUrl,
            isMaster: body.isMaster === true,
            isOwnerScope,
            context: body.context && typeof body.context === 'object' ? body.context : null,
            asOf,
          });
          if (source === 'hybrid') {
            const c = claim();
            r = { text: '', items: fuse(r.items || [], c.items || [], { limit: Number(body.limit) || 4 }) };
          }
        }
        let review = null;
        if (!asOf && body.isMaster === true) {
          try {
            const due = memories.dueForReview({ limit: 1 });
            if (due.length) {
              review = due[0];
              memories.markReviewed(review.id);
            }
          } catch (e) { console.error('[memory] review unavailable:', e && e.message); }
        }
        if (body.viewerKey) {
          const vk = String(body.viewerKey);
          r.items = (r.items || []).filter((x) => {
            const ep = x.episodeId || (x.evidence && x.evidence[0] && x.evidence[0].episodeId) || '';
            const row = presenceRowFor(ep);
            return !row || !Array.isArray(row.memberKeys) || row.memberKeys.includes(vk);
          });
        }
        return send(res, 200, {
          ok: true,
          review: review && review.text ? { text: review.text } : null,
          items: (r.items || []).map((x) => ({
            id: x.id || x.claimId || '',
            text: x.text, importance: x.importance, confidence: x.confidence,
            about: x.about, quote: x.quote, session: x.origin && x.origin.session,
            subjectId: x.subjectId || '', audience: x.audience || 'scope',
            modality: x.modality || '', conditions: Array.isArray(x.conditions) ? x.conditions : [], polarity: x.polarity || '',
            presence: body.withPresence === false ? null : presenceForEpisode(x.episodeId || (x.evidence && x.evidence[0] && x.evidence[0].episodeId) || ''),
            ts: x.ts, sourceStatus: memories.sourceStatusOf(x),
            quoteVerified: x.quoteVerified === true,
            quoteSpan: x.quoteSpan || null,
            msgIds: Array.isArray(x.msgIds) ? x.msgIds : [],
            episodeId: x.episodeId || '',
          })),
        });
      }

      if (req.method === 'POST' && url.pathname === '/add') {
        const scope = String(body.scope || '');
        const text = String(body.text || '').trim();
        if (!scope || text.length < 4) return send(res, 400, { ok: false, error: 'scope/text required' });
        if (isForbiddenScope(scope)) return rejectForbiddenScope(res);
        const ownerScope = identities.isOwnerScope(baseDir, scope) || scope === 'gui:whale';
        const canClassify = body.isMaster === true || body.self === true || ownerScope;
        const mapped = canClassify ? entityMap.normalizeWrite({ subjectId: body.subjectId }) : { subjectId: '', warnings: [] };
        const subjectId = mapped.subjectId;
        const audience = canClassify && ['self', 'owner', 'scope'].includes(String(body.audience || ''))
          ? String(body.audience) : 'scope';
        const r = await memories.addMany(scope, [text], {
          embedUrl,
          source: 'agent',
          importances: [Number(body.importance) || 0.7],
          subjects: [subjectId],
          audiences: [audience],
          evidences: [{
            quote: String(body.quote || text).slice(0, 240),
            msgIds: Array.isArray(body.msgIds) ? body.msgIds : [],
            confidence: Number(body.confidence) || 0.85,
            about: body.about || 'user',
          }],
        });
        return send(res, 200, { ok: true, ...r, subjectId, mappingWarnings: mapped.warnings });
      }

      if (req.method === 'POST' && url.pathname === '/correct') {
        const scope = String(body.scope || '');
        const newFact = String(body.newFact || '').trim();
        if (!scope || newFact.length < 4) return send(res, 400, { ok: false, error: 'scope/newFact required' });
        if (isForbiddenScope(scope)) return rejectForbiddenScope(res);
        const r = await applyCorrection({
          scope,
          oldHint: String(body.oldHint || ''),
          newFact,
          about: body.about,
          quote: body.quote,
          requireTarget: false,
        });
        if (!r.applied) return send(res, 409, { ok: false, error: r.reason, ...r });
        return send(res, 200, { ok: true, ...r });
      }

      if (req.method === 'POST' && url.pathname === '/observe') {
        const scope = String(body.scope || '');
        const rawUser = redactSecrets(String(body.user || '').trim());
        const assistant = redactSecrets(String(body.assistant || '').trim());
        if (!scope || !rawUser) return send(res, 400, { ok: false, error: 'scope/user required' });
        if (isForbiddenScope(scope)) return rejectForbiddenScope(res);
        if (/^(Current runtime context\.|<system-reminder>)/i.test(rawUser)
          || rawUser.includes('The following workspace instructions may be relevant')
          || (rawUser.includes('Instructions from:') && rawUser.includes('AGENTS.md'))) {
          return send(res, 400, { ok: false, error: 'injected context rejected' });
        }
        const episodeId = String(body.episodeId || body.episode_id || '').trim();
        const episodeOnly = body.episodeOnly === true;
        // 群消息必须由 adapter 按 msgId 逐条写入；旧的 turn-level 群观察在这里拒绝，
        // 避免 adapter 逐条 episode 与旧 GUI memory-core 群 turn 双写。
        if (/:g:/.test(scope) && !episodeId) {
          return send(res, 200, { ok: true, ignored: true, reason: 'group_message_episode_required' });
        }
        loadEpisodeIds();
        if (episodeId && episodeIds.has(episodeId)) {
          return send(res, 200, { ok: true, duplicate: true, episode: episodeId });
        }
        const raw = writeRawEpisode(baseDir, rawUser, assistant);
        const episode = {
          id: episodeId || (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)),
          scope,
          user: rawUser.slice(0, EPISODE_PREVIEW_CHARS),
          assistant: assistant.slice(0, EPISODE_PREVIEW_CHARS),
          ts: Number(body.ts) || Date.now(),
          rawRef: raw.rawRef,
          contentHash: raw.hash,
          userChars: rawUser.length,
          assistantChars: assistant.length,
          previewChars: EPISODE_PREVIEW_CHARS,
          userPreviewTruncated: rawUser.length > EPISODE_PREVIEW_CHARS,
          assistantPreviewTruncated: assistant.length > EPISODE_PREVIEW_CHARS,
          ...(episodeOnly ? { episodeOnly: true, extractionStatus: 'skipped' } : {}),
        };
        fs.mkdirSync(baseDir, { recursive: true });
        fs.appendFileSync(episodesFile, JSON.stringify(episode) + '\n', 'utf8');
        if (episodeId) episodeIds.add(episodeId);

        let correction = null;
        if (!episodeOnly) try {
          const seen = detectCorrection(rawUser);
          if (seen && !correctionBasis(scope, seen.oldHint, seen.newFact)) {
            const ownerScope = scope === 'gui:whale' || identities.isOwnerScope(baseDir, scope);
            if (ownerScope && seen.strong) {
              const applied = await applyCorrection({
                scope, oldHint: seen.oldHint, newFact: seen.newFact, quote: rawUser, episodeId: episode.id, requireTarget: true,
              });
              if (applied.applied) {
                correction = { auto: true, ...applied };
              } else {
                correctedStoreProposal(scope, seen);
              }
            } else {
              correctedStoreProposal(scope, seen);
            }
          }
        } catch (e) {
          console.error('[memory] correction detect failed:', e && e.message);
        }

        return send(res, 200, {
          ok: true, episode: episode.id, rawRef: episode.rawRef,
          userChars: episode.userChars, assistantChars: episode.assistantChars,
          ...(correction ? { correction } : {}),
        });
      }

      if (req.method === 'POST' && url.pathname === '/digest/run') {
        if (!llm) return send(res, 400, { ok: false, error: 'no llm configured' });
        const rt = createEpisodeRuntime({
          dataDir: baseDir,
          llm,
          config: config || {},
          logger: { info: (m) => console.error(m), warn: (m) => console.error(m), debug: () => {} },
        });
        const done = await runDigestPass(rt, { force: body.force !== false });
        return send(res, 200, { ok: true, done });
      }

      if (req.method === 'POST' && url.pathname === '/facts/run') {
        if (!llm) return send(res, 400, { ok: false, error: 'no llm configured' });
        const done = await runFactPass({
          dataDir: baseDir, llm, config: config || {},
          embedUrl: String((config && config.group && config.group.embedUrl) || ''),
          updateCursor: body.updateCursor !== false,
          maxBatches: Number(body.maxBatches) || 1,
          isOwnerScope: scope => scope === 'gui:whale' || identities.isOwnerScope(baseDir, scope),
        });
        if (done.busy) return send(res, 409, { ok: false, error: 'fact pass already running' });
        return send(res, 200, { ok: true, done });
      }

      if (req.method === 'POST' && url.pathname === '/consolidate/run') {
        if (!llm) return send(res, 400, { ok: false, error: 'no llm configured' });
        const scopes = Array.isArray(body.scopes) ? body.scopes.map(String)
          : (body.scope ? [String(body.scope)] : null);
        const r = await runConsolidation({
          dataDir: baseDir,
          llm,
          config: config || {},
          logger: { info: (m) => console.error(m), warn: (m) => console.error(m) },
          scopes,
        });
        return send(res, 200, { ok: true, ...r });
      }

      if (req.method === 'POST' && url.pathname === '/correct-auto') {
        const scope = String(body.scope || '');
        const text = String(body.text || '').trim();
        if (!scope || !text) return send(res, 400, { ok: false, error: 'scope/text required' });
        if (isForbiddenScope(scope)) return rejectForbiddenScope(res);
        if (!llm) return send(res, 400, { ok: false, error: 'no llm configured' });
        const r = await autoCorrect({
          llm, key: scope, text, embedUrl, msgId: String(body.msgId || ''),
        });
        return send(res, 200, { ok: true, ...r });
      }

      if (req.method === 'POST' && url.pathname === '/working/note') {
        const scope = String(body.scope || '').trim();
        const text = String(body.text || '').trim();
        if (!scope || !text) return send(res, 400, { ok: false, error: 'scope and text required' });
        const row = { id: 'wm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7), scope, sessionId: String(body.sessionId || ''), text: text.slice(0, 500), kind: String(body.kind || 'open'), at: Date.now(), event: 'open' };
        try {
          fs.appendFileSync(path.join(baseDir, 'working-memory.jsonl'), JSON.stringify(row) + '\n', 'utf8');
          return send(res, 200, { ok: true, item: row });
        } catch (e) { return send(res, 500, { ok: false, error: String(e && e.message || e) }); }
      }
      if (req.method === 'POST' && url.pathname === '/working/list') {
        const scope = String(body.scope || '').trim();
        if (!scope) return send(res, 400, { ok: false, error: 'scope required' });
        const limit = Math.min(50, Math.max(1, Number(body.limit) || 20));
        const includeClosed = body.includeClosed === true;
        try {
          const events = fs.readFileSync(path.join(baseDir, 'working-memory.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
          const byId = new Map();
          for (const e of events) {
            const cur = byId.get(e.id) || { id: e.id, scope: e.scope, sessionId: e.sessionId || '', text: e.text, kind: e.kind, at: e.at, status: 'open' };
            if (e.event === 'close') cur.status = e.status || 'done';
            byId.set(e.id, cur);
          }
          const items = [...byId.values()].filter((x) => x.scope === scope && (includeClosed || x.status === 'open')).sort((a, b) => b.at - a.at).slice(0, limit);
          return send(res, 200, { ok: true, scope, count: items.length, items });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(res, 200, { ok: true, scope, count: 0, items: [] });
          return send(res, 500, { ok: false, error: String(e && e.message || e) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/working/close') {
        const id = String(body.id || '').trim();
        if (!id) return send(res, 400, { ok: false, error: 'id required' });
        const row = { id, status: body.status === 'cancelled' ? 'cancelled' : 'done', at: Date.now(), event: 'close' };
        try {
          fs.appendFileSync(path.join(baseDir, 'working-memory.jsonl'), JSON.stringify(row) + '\n', 'utf8');
          return send(res, 200, { ok: true, item: row });
        } catch (e) { return send(res, 500, { ok: false, error: String(e && e.message || e) }); }
      }
      if (req.method === 'POST' && url.pathname === '/working/recent') {
        const scope = String(body.scope || '').trim();
        if (!scope) return send(res, 400, { ok: false, error: 'scope required' });
        const limit = Math.min(20, Math.max(1, Number(body.limit) || 6));
        try {
          const rows = fs.readFileSync(episodesFile, 'utf8').split(/\r?\n/).filter(Boolean)
            .map((line) => { try { return JSON.parse(line); } catch (e) { return null; } })
            .filter((x) => x && String(x.scope || '') === scope)
            .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
            .slice(0, limit)
            .map((x) => ({ episodeId: x.id, user: x.user, assistant: x.assistant, ts: x.ts }));
          return send(res, 200, { ok: true, scope, count: rows.length, items: rows });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(res, 200, { ok: true, scope, count: 0, items: [] });
          return send(res, 500, { ok: false, error: String(e && e.message || e) });
        }
      }
      if (req.method === 'GET' && url.pathname === '/storyline/blocks') {
        try {
          const d = JSON.parse(fs.readFileSync(path.join(baseDir, 'storyline-blocks.json'), 'utf8'));
          return send(res, 200, { ok: true, draftOnly: true, generatedAt: d.generatedAt || '', months: d.months || 0, blocks: d.blocks || [] });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(res, 200, { ok: true, draftOnly: true, months: 0, blocks: [] });
          return send(res, 500, { ok: false, error: String(e && e.message || e) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/presence/episode') {
        const episodeId = String(body.episodeId || '').trim();
        if (!episodeId) return send(res, 400, { ok: false, error: 'episodeId required' });
        try {
          const row = presenceRowFor(episodeId);
          return send(res, 200, { ok: true, found: Boolean(row), row: row || null });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(res, 200, { ok: true, found: false, row: null });
          return send(res, 500, { ok: false, error: String(e && e.message || e) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/provenance') {
        const q = String(body.messageId || body.episodeId || '').trim();
        if (!q) return send(res, 400, { ok: false, error: 'messageId required' });
        const data = memories.load();
        const items = [];
        for (const [scope, sess] of Object.entries(data.sessions || {})) {
          if (isForbiddenScope(scope)) continue;
          for (const f of ((sess && sess.items) || [])) {
            if (!f || (f.state || 'active') !== 'active') continue;
            const from = String((f.provenance && f.provenance.from) || '');
            const to = String((f.provenance && f.provenance.to) || '');
            const ids = Array.isArray(f.msgIds) ? f.msgIds.map(String) : [];
            const ep = f.episode && f.episode.session ? String(f.episode.session) + '@' + String(f.episode.at || '') : '';
            if (from === q || to === q || ids.includes(q) || (ep && ep === q)) {
              items.push({
                scope, id: String(f.id || ''), text: String(f.text || ''), state: f.state || 'active',
                provenanceFrom: from, sourceStatus: f.sourceStatus || '',
              });
              if (items.length >= 50) break;
            }
          }
          if (items.length >= 50) break;
        }
        return send(res, 200, { ok: true, count: items.length, items });
      }
      if (req.method === 'POST' && url.pathname === '/facts') {
        const scope = String(body.scope || '');
        if (!scope) return send(res, 400, { ok: false, error: 'scope required' });
        if (isForbiddenScope(scope)) return rejectForbiddenScope(res);
        const op = String(body.op || 'list');
        if (op === 'list') {
          const q = String(body.q || '').trim();
          const asOf = Number(body.asOf ?? 0);
          if (!Number.isSafeInteger(asOf) || asOf < 0) return send(res, 400, { ok: false, error: 'invalid asOf' });
          const all = memories.listFacts(scope, { includeAll: Boolean(asOf), readOnly: Boolean(asOf) });
          const view = all.filter((x) => (!q || String(x.text).includes(q)) && (!asOf || memories.validAt(x, asOf)));
          const page = Math.max(1, Number(body.page) || 1);
          const pageSize = Math.min(200, Math.max(10, Number(body.pageSize) || 50));
          const start = (page - 1) * pageSize;
          return send(res, 200, {
            ok: true,
            total: view.length,
            page,
            pageSize,
            hasMore: start + pageSize < view.length,
            items: view.slice(start, start + pageSize).map((x) => ({
              index: x.index, id: x.id, text: x.text, state: x.state, importance: x.importance,
              confidence: x.provenance && x.provenance.confidence, about: x.about,
              subjectId: x.subjectId || '', audience: x.audience || 'scope',
              episodeId: x.episodeId || (x.source && x.source.episodeId) || '',
              provenanceFrom: (x.provenance && x.provenance.from) || (Array.isArray(x.msgIds) && x.msgIds[0]) || '',
              sourceStatus: x.sourceStatus || (x.source && x.source.status) || '',
              validFrom: x.validFrom || 0, validTo: x.validTo || 0,
            })),
          });
        }
        if ((op === 'edit' || op === 'remove') && body.expected) {
          const original = memories.listFacts(scope).find(x => x.id === (op === 'edit' ? body.id : body.ref));
          if (!original || original.text !== body.expected.text ||
              (original.subjectId || '') !== (body.expected.subjectId || '') ||
              (original.audience || 'scope') !== (body.expected.audience || 'scope'))
            return send(res, 409, { ok: false, error: '记忆已变化，请刷新后重新核对' });
        }
        if (op === 'edit') {
          const id = String(body.id || '');
          const current = memories.listFacts(scope, { includeAll: true }).find((x) => String(x.id) === id);
          if (!current) return send(res, 404, { ok: false, error: 'fact_not_found' });
          const activeClaim = claimVersioning.latestByFact(claimStore.read())
            .find((c) => String(c.status || '') === 'active' && claimVersioning.factIdOf(c) === id);
          const changesIdentity = (
            (body.text !== undefined && String(body.text) !== String(current.text || ''))
            || (body.subjectId !== undefined && String(body.subjectId || '') !== String(current.subjectId || ''))
            || (body.audience !== undefined && String(body.audience || '') !== String(current.audience || ''))
          );
          let version = null;
          if (activeClaim && changesIdentity) {
            version = claimVersioning.buildVersion(activeClaim, {
              value: body.text !== undefined ? body.text : current.text,
              subjectId: body.subjectId !== undefined ? body.subjectId : current.subjectId,
              audience: body.audience !== undefined ? body.audience : current.audience,
            });
          }
          const one = memories.updateFactById(scope, id, {
            text: body.text,
            subjectId: body.subjectId,
            audience: body.audience,
            about: body.about,
          });
          if (!one) return send(res, 500, { ok: false, error: 'fact_update_failed' });
          if (version) {
            try {
              const added = claimStore.append([version]);
              if (!added) throw new Error('claim_version_duplicate');
            } catch (e) {
              try {
                memories.updateFactById(scope, id, {
                  text: current.text, subjectId: current.subjectId, audience: current.audience, about: current.about,
                });
              } catch (rollbackError) {
                console.error('[memory] claim version rollback failed:', rollbackError && rollbackError.message);
              }
              return send(res, 500, { ok: false, error: 'claim_version_append_failed', detail: String(e && e.message || e) });
            }
          }
          return send(res, 200, { ok: true, item: one, claimVersion: version ? version.id : null });
        }
        if (op === 'detail') {
          const one = memories.detail(scope, body.ref);
          return send(res, 200, { ok: !!one, item: one });
        }
        if (op === 'remove') {
          const ref = String(body.ref ?? '').trim();
          const hard = body.hard === true;
          const gone = memories.removeAt(scope, ref, { by: 'master', hard }) || memories.removeByText(scope, ref, { by: 'master', hard });
          return send(res, 200, { ok: !!gone, item: gone });
        }
        if (op === 'restore') {
          const one = memories.restore(scope, body.ref);
          return send(res, 200, { ok: !!one, item: one });
        }
        return send(res, 400, { ok: false, error: 'unknown op' });
      }

      if (url.pathname === '/memory/governance' && ['GET', 'POST'].includes(req.method)) {
        if (!token) return send(res, 403, { ok: false, error: 'authentication required' });
        if (path.resolve(projectRoot, 'data') !== path.resolve(baseDir))
          return send(res, 409, { ok: false, error: 'governance directory mismatch' });
        const apply = req.method === 'POST';
        if (apply && (typeof body.digest !== 'string' || !/^[a-f0-9]{64}$/.test(body.digest)))
          return send(res, 400, { ok: false, error: 'preview digest required' });
        const report = require('../src/memory-governance').review(projectRoot, apply ? body.digest : '');
        return send(res, report.conflict ? 409 : 200, { ok: !report.conflict, ...report });
      }
      if ((req.method === 'GET' && url.pathname === '/memory/consistency') ||
          (req.method === 'POST' && url.pathname === '/memory/consistency/repair')) {
        if (path.resolve(projectRoot, 'data') !== path.resolve(baseDir))
          return send(res, 409, { ok: false, error: 'consistency data directory mismatch' });
        const apply = req.method === 'POST';
        if (apply && (!token || !/^[a-f0-9]{64}$/.test(String(body.digest || ''))))
          return send(res, 400, { ok: false, error: 'authenticated preview digest required' });
        const review = memoryBackup.reviewConsistency(projectRoot, apply ? body.digest : '');
        if (review.conflict) return send(res, 409, { ok: false, error: 'consistency plan changed or blocked', ...review });
        return send(res, 200, { ok: true, ...review });
      }
      if (req.method === 'GET' && url.pathname === '/memory/export') {
        const withSecrets = /(?:^|[?&])secrets=1(?:&|$)/.test(String(req.url || ''));
        const bundle = memoryBackup.collect(projectRoot, { withSecrets });
        return send(res, 200, { ok: true, bundle });
      }
      if (req.method === 'POST' && url.pathname === '/memory/backup') {
        const file = memoryBackup.writeSnapshot(projectRoot, 'manual');
        return send(res, 200, { ok: true, file: file || '' });
      }
      if (req.method === 'GET' && url.pathname === '/memory/backups') {
        return send(res, 200, {
          ok: true,
          dir: memoryBackup.backupDir(projectRoot),
          items: memoryBackup.listBackups(projectRoot),
        });
      }
      if (req.method === 'POST' && url.pathname === '/media/remember') {
        try {
          const out = mediaStore.remember({ file: body.path, scope: body.scope, reason: body.reason });
          return send(res, 200, { ok: true, ...out });
        } catch (e) { return send(res, 400, { ok: false, error: String(e && e.message || e) }); }
      }
      if (req.method === 'POST' && ['/memory/restore', '/memory/restore/preview'].includes(url.pathname)) {
        const name = path.basename(String(body.name || ''));
        if (!name) return send(res, 400, { ok: false, error: 'name required' });
        const file = path.join(memoryBackup.backupDir(projectRoot), name);
        if (!fs.existsSync(file)) return send(res, 400, { ok: false, error: 'backup not found: ' + name });
        if (path.resolve(projectRoot, 'data') !== path.resolve(baseDir))
          return send(res, 409, { ok: false, error: 'restore data directory mismatch' });
        try {
          const info = memoryBackup.restoreFromFile(projectRoot, file, { dryRun: url.pathname.endsWith('/preview') || body.dryRun === true });
          if (info.restored?.includes('memory-claims.jsonl')) contractWriter.setEnabled(claimStore.read().length > 0);
          if (info.restored?.includes('memory-episodes.jsonl')) {
            episodeIds.clear();
            episodeIdsLoaded = false;
          }
          return send(res, 200, { ok: true, ...info });
        } catch (e) {
          if (e.report) return send(res, 409, { ok: false, error: e.message, ...e.report });
          throw e;
        }
      }

      if (req.method === 'GET' && url.pathname === '/narrative') {
        const only = String(url.searchParams.get('scope') || '');
        const limit = Number(url.searchParams.get('limit')) || 6;
        return send(res, 200, { ok: true, items: narrative.recent(limit, only ? { only } : {}) });
      }

      return send(res, 404, { ok: false, error: 'not found' });
    } catch (e) {
      if (e.code === 'CORRECTION_CHANGED') return send(res, 409, { ok: false, error: e.message });
      console.error('[memory] request failed', requestId, e && e.message);
      try {
        fs.appendFileSync(path.join(baseDir, 'trace.jsonl'), JSON.stringify(trace.row({
          traceId: requestId,
          event: 'request-error',
          status: 500,
          durationMs: Date.now() - startedAt,
          error: String(e && e.message || e).slice(0, 160),
        })) + '\n', 'utf8');
      } catch (e) { console.error('[memory] trace write failed:', e && e.message); }
      return send(res, 500, { ok: false, error: String(e && e.message) });
    }
  });
}

function startMemoryServer({ port = 8791, host = '127.0.0.1', dataDir, token, embedUrl, config = null, llm = null, workers = false, root = null } = {}) {
  const server = createMemoryServer({ dataDir, token, embedUrl, config, llm, root });
  server.listen(port, host);
  if (workers) {
    setImmediate(() => {
      try { server.stopWorkers = startWorkers({ dataDir: dataDir || path.join(__dirname, '..', 'data'), config, llm }); }
      catch (e) { console.error('[memory] workers init failed:', e && e.message); }
    });
  }
  return server;
}

if (require.main === module) {
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const { loadConfig } = require('../src/config');
  const cfg = loadConfig({ root });
  const port = Number(process.env.MEMORY_PORT) || 8791;
  const token = String(process.env.WHALE_WECHAT_INBOUND_TOKEN || ((cfg.gateway || {}).wechat || {}).inboundToken || '');
  const dataDir = process.env.WHALE_DATA_DIR || path.join(root, 'data');
  const embedUrl = String(((cfg.group || {})).embedUrl || '');
  let llm = null;
  try {
    const { DeepSeekClient } = require('../src/llm');
    llm = new DeepSeekClient({ config: cfg, logger: { info: (m) => console.error(m), warn: (m) => console.error(m), debug: () => {} } });
  } catch (e) {
    console.error('[memory] llm init failed:', e && e.message);
  }
  startMemoryServer({ port, dataDir, token, embedUrl, config: cfg, llm, workers: process.env.MEMORY_WORKERS !== '0', root });
  console.log('[memory] listening on http://127.0.0.1:' + port);
}

module.exports = { createMemoryServer, startMemoryServer, isForbiddenScope };
