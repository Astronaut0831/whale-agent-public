'use strict';

/** Read-only secret-pattern scan. Never prints matched values. */

const fs = require('node:fs');
const path = require('node:path');

const PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /(Bearer\s+)[A-Za-z0-9._-]{16,}/gi,
  /(?:api[_-]?key|token|secret)\s*[:=]\s*[^\s,;]{8,}/gi,
];

function scanText(text) {
  let count = 0;
  for (const re of PATTERNS) {
    const m = String(text || '').match(re);
    if (m) count += m.length;
  }
  return count;
}

function scanFile(file) {
  try {
    return scanText(fs.readFileSync(file, 'utf8'));
  } catch {
    return 0;
  }
}

function scanDir(dir) {
  let files = 0;
  let hits = 0;
  if (!fs.existsSync(dir)) return { files, hits };
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (!fs.statSync(file).isFile()) continue;
    if (!/\.(json|jsonl|txt|log)$/i.test(name)) continue;
    const n = scanFile(file);
    if (n) {
      files += 1;
      hits += n;
    }
  }
  return { files, hits };
}

function scan({ dataDir } = {}) {
  const dir = String(dataDir || path.join(__dirname, '..', 'data'));
  const targets = [
    path.join(dir, 'memory-episodes.jsonl'),
    path.join(dir, 'memories.json'),
    path.join(dir, 'episode-raw'),
  ];
  const rows = [];
  let total = 0;
  for (const target of targets) {
    const r = fs.existsSync(target) && fs.statSync(target).isDirectory()
      ? scanDir(target)
      : { files: scanFile(target) ? 1 : 0, hits: scanFile(target) };
    rows.push({ target: path.relative(dir, target), ...r });
    total += r.hits;
  }
  return { totalHits: total, targets: rows };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--data-dir');
  try {
    console.log(JSON.stringify(scan({ dataDir: i >= 0 ? args[i + 1] : undefined }), null, 2));
  } catch (e) {
    console.error('secret scan failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { scan, scanText };
