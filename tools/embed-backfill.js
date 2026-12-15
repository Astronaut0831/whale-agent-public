#!/usr/bin/env node
'use strict';

/**
 * 给 active fact 补 embedding。
 *
 * 用法：
 *   node tools/embed-backfill.js --dry-run
 *   node tools/embed-backfill.js --limit=50
 *   node tools/embed-backfill.js --scope=gui:whale --batch=16
 */

const fs = require('node:fs');
const path = require('node:path');
const memories = require('../src/memories');

const root = path.join(__dirname, '..');
const dataDir = path.join(root, 'data');
const args = process.argv.slice(2);
const get = (name, fallback = '') => {
  const hit = args.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return fallback;
  const i = hit.indexOf('=');
  return i >= 0 ? hit.slice(i + 1) : true;
};
const dryRun = args.includes('--dry-run');
const limit = Number(get('limit', 0)) || 0;
const batchSize = Number(get('batch', 32)) || 32;
const scope = String(get('scope', '') || '');
const urlArg = String(get('url', '') || '');
let embedUrl = urlArg;
if (!embedUrl) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
    embedUrl = String((cfg.group && cfg.group.embedUrl) || '');
  } catch { embedUrl = ''; }
}

(async () => {
  if (!embedUrl) {
    console.error('没有 embedUrl：配置 config.group.embedUrl 或传 --url');
    process.exitCode = 2;
    return;
  }
  if (!dryRun) {
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const backup = path.join(dataDir, 'memories.json.before-embed-backfill-' + ts);
    try { fs.copyFileSync(path.join(dataDir, 'memories.json'), backup); console.log('backup=' + backup); } catch { /* first run */ }
  }
  memories.setDataDir(dataDir);
  const r = await memories.backfillEmbeddings({ embedUrl, batchSize, limit, scope, dryRun });
  console.log(JSON.stringify({ ...r, embedUrl, scope: scope || 'all' }, null, 2));
  if (r.failed && !r.done) process.exitCode = 1;
})().catch((e) => { console.error(String(e && e.stack || e)); process.exitCode = 2; });
