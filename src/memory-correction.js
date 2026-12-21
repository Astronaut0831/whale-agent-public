'use strict';

const transaction = require('./memory-restore');
const write = require('./memory-write');
const contract = require('./contract-writer');
const { prepareDecision } = require('../tools/correction-store');
const { factIdOf, latestByFact } = require('./claim-versioning');

function commit(dir, { scope, data, ledgerRows, former, replacement, added, hint, text, episodeId, candidateId }) {
  const writes = write.prepare(dir, {
    scope, data, ledgerRows, additions: added ? [replacement] : [], removal: former?.text, by: 'master',
  });
  if (replacement && !added && contract.enabled()) {
    const claims = transaction.read(dir, 'memory-claims.jsonl', [], true);
    const current = latestByFact(claims).find(c => factIdOf(c) === replacement.id);
    if (current?.status !== 'active' || current.originScope !== scope || current.value !== replacement.text
        || current.audience !== replacement.audience) throw new Error('replacement Claim unavailable');
  }
  const feedback = transaction.read(dir, 'memory-corrections.json', []);
  if (!Array.isArray(feedback)) throw new Error('invalid correction feedback');
  feedback.push({ scope, text: text.slice(0, 500), oldText: hint.slice(0, 500),
    previousId: former?.id, replacementId: replacement?.id, episodeId, ts: Date.now() });
  writes.set('memory-corrections.json', JSON.stringify(feedback.slice(-50), null, 1));
  if (candidateId) {
    const name = 'correction-candidates.json';
    const store = transaction.read(dir, name, { candidates: [] });
    const current = store.candidates.find(c => c.id === candidateId);
    if (!current || current.status !== 'pending' || current.scope !== scope ||
        current.oldHint !== hint || current.newFact !== text) {
      throw Object.assign(new Error('correction candidate changed'), { code: 'CORRECTION_CHANGED' });
    }
    prepareDecision(store, candidateId, 'approved');
    writes.set(name, JSON.stringify(store, null, 1));
  }
  transaction.commit(dir, writes);
}

module.exports = { commit };
