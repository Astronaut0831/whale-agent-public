'use strict';

/** Ledger health: compare latest ledger revision with materialized memory state. */
const fs = require('node:fs');
const path = require('node:path');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function verifyLedger({ dataDir = path.join(__dirname, '..', 'data') } = {}) {
  const memory = readJson(path.join(dataDir, 'memories.json')) || { sessions: {} };
  const ledgerFile = path.join(dataDir, 'fact-ledger.jsonl');
  const latest = new Map();
  let rows = 0;
  if (fs.existsSync(ledgerFile)) {
    for (const line of fs.readFileSync(ledgerFile, 'utf8').split(/\n/)) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        rows += 1;
        if (r.factId) latest.set(String(r.factId), r);
      } catch { /* skip bad line */ }
    }
  }
  let missing = 0;
  let mismatch = 0;
  let orphans = 0;
  const memoryIds = new Set();
  for (const sess of Object.values(memory.sessions || {})) {
    for (const it of sess.items || []) {
      if (!it || !it.id) continue;
      memoryIds.add(String(it.id));
      const r = latest.get(String(it.id));
      if (!r) { missing += 1; continue; }
      if (String(r.state || 'active') !== String(it.state || 'active')) mismatch += 1;
    }
  }
  for (const id of latest.keys()) if (!memoryIds.has(id)) orphans += 1;
  return { rows, uniqueFacts: latest.size, missing, mismatch, orphans, memoryFacts: memoryIds.size };
}

module.exports = { verifyLedger };
