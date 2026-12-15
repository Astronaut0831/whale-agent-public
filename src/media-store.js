'use strict';

/** Media store: owns long-term media library. Adapter only passes a temp path. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let DATA_DIR = path.join(__dirname, '..', 'data');

function setDataDir(dir) {
  if (dir) DATA_DIR = String(dir);
}

function remember({ file, scope = '', reason = '' } = {}) {
  const src = path.resolve(String(file || ''));
  const tempRoot = path.join(DATA_DIR, 'media-temp');
  const srcRoot = fs.realpathSync(tempRoot);
  const real = fs.realpathSync(src);
  if (!real.startsWith(srcRoot + path.sep)) throw new Error('media file is outside media-temp');
  const buf = fs.readFileSync(real);
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20);
  const ext = path.extname(real) || '.jpg';
  const dir = path.join(DATA_DIR, 'media-library', 'files');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, hash + ext);
  if (!fs.existsSync(dest)) fs.copyFileSync(real, dest);
  const id = 'media_' + hash;
  const index = path.join(DATA_DIR, 'media-library', 'index.jsonl');
  const line = JSON.stringify({ id, path: dest, scope: String(scope || ''), reason: String(reason || '').slice(0, 300), at: Date.now() });
  if (!fs.existsSync(index) || !fs.readFileSync(index, 'utf8').includes('"id":"' + id + '"')) {
    fs.appendFileSync(index, line + '\n', 'utf8');
  }
  return { id, path: dest };
}

function sweepTemp({ ttlMs = 48 * 3600 * 1000, now = Date.now() } = {}) {
  const root = path.join(DATA_DIR, 'media-temp');
  if (!fs.existsSync(root)) return 0;
  let removed = 0;
  for (const chat of fs.readdirSync(root)) {
    const dir = path.join(root, chat);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      try {
        if (now - fs.statSync(file).mtimeMs > ttlMs) { fs.unlinkSync(file); removed += 1; }
      } catch { /* best effort */ }
    }
  }
  return removed;
}

module.exports = { setDataDir, remember, sweepTemp };
