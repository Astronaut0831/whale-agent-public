'use strict';

/** Rank-fusion for opt-in hybrid recall. Pure; no storage. */

function keyOf(item) {
  return String((item && (item.text || item.value)) || '').trim();
}

function fuse(factItems, claimItems, { limit = 4 } = {}) {
  const scores = new Map();
  const items = new Map();
  const add = (list, weight) => {
    (list || []).forEach((item, index) => {
      const key = keyOf(item);
      if (!key) return;
      const rrf = weight / (60 + index + 1);
      scores.set(key, (scores.get(key) || 0) + rrf);
      if (!items.has(key)) items.set(key, item);
    });
  };
  add(factItems, 1);
  add(claimItems, 0.9);
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(1, Number(limit) || 4))
    .map(([key, score]) => ({ ...items.get(key), text: key, fusedScore: score }));
}

module.exports = { fuse };
