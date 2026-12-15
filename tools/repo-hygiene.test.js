'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const RUNTIME_DIRS = ['plugins', 'src', 'examples'];
const RUNTIME_FILES = ['tools/start-all.ps1', 'tools/platform-console/server.mjs'];

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'legacy' || name === '_archive' || name === 'dist') continue;
    const file = path.join(dir, name);
    const st = fs.statSync(file);
    if (st.isDirectory()) walk(file, out);
    else if (/\.(js|mjs|py|ps1)$/.test(name)) out.push(file);
  }
  return out;
}

function runtimeFiles() {
  const files = [];
  for (const dir of RUNTIME_DIRS) {
    const abs = path.join(ROOT, dir);
    if (fs.existsSync(abs)) walk(abs, files);
  }
  for (const rel of RUNTIME_FILES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) files.push(abs);
  }
  return files;
}

test('runtime code contains no absolute <workspace> paths', () => {
  const hits = [];
  for (const file of runtimeFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    if (/D:[\\/]dsh-workspace/i.test(text)) hits.push(path.relative(ROOT, file));
  }
  assert.deepEqual(hits, []);
});

test('production code does not import the legacy tree', () => {
  const hits = [];
  for (const file of runtimeFiles()) {
    if (!/\.(js|mjs)$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/(?:from|require\()\s*['"][^'"]*legacy[\\/]/.test(text)) hits.push(path.relative(ROOT, file));
  }
  assert.deepEqual(hits, []);
});
