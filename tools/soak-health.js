'use strict';

/**
 * Long-running health soak. Writes JSONL samples; never mutates memory/business data.
 * Usage: node tools/soak-health.js --days=7 --interval=300 --out=data/soak.jsonl
 */

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = args.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const days = Math.max(0.001, Number(arg('days', '7')) || 7);
const intervalSec = Math.max(5, Number(arg('interval', '300')) || 300);
const out = path.resolve(arg('out', path.join(__dirname, '..', 'data', 'soak-health.jsonl')));
const token = process.env.WHALE_WECHAT_INBOUND_TOKEN || '';
const targets = [
  ['adapter', 'http://127.0.0.1:8788/api/health', true],
  ['memory', 'http://127.0.0.1:8791/health', true],
  ['console', 'http://127.0.0.1:3100/api/health', false],
];

async function sample() {
  const row = { ts: Date.now(), at: new Date().toISOString(), results: {} };
  for (const [name, url, needToken] of targets) {
    try {
      const r = await fetch(url, {
        headers: needToken && token ? { 'x-bot-token': token } : {},
        signal: AbortSignal.timeout(4000),
      });
      row.results[name] = r.status;
    } catch (e) {
      row.results[name] = 'error:' + String(e && e.message || e).slice(0, 80);
    }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.appendFileSync(out, JSON.stringify(row) + '\n', 'utf8');
  return row;
}

async function main() {
  const end = Date.now() + days * 24 * 3600 * 1000;
  const samples = Math.max(1, Math.ceil(days * 24 * 3600 / intervalSec));
  for (let i = 0; i < samples; i += 1) {
    await sample();
    if (Date.now() + intervalSec * 1000 > end) break;
    await new Promise((r) => setTimeout(r, intervalSec * 1000));
  }
}

if (require.main === module) {
  main().catch((e) => { console.error('soak failed:', e && e.message); process.exitCode = 1; });
}

module.exports = { sample, main };
