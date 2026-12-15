'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGINS = path.join(__dirname, '..', 'plugins');
const SKIP = new Set(['node_modules', 'test', 'tests', 'dist']);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const file = path.join(dir, name);
    const st = fs.statSync(file);
    if (st.isDirectory()) walk(file, out);
    else if (/\.(js|mjs)$/.test(name) && !/\.test\.(js|mjs)$/.test(name)) out.push(file);
  }
  return out;
}

test('production plugins do not import the memory store directly', () => {
  const hits = [];
  for (const file of walk(PLUGINS)) {
    const text = fs.readFileSync(file, 'utf8');
    if (/require\(['"][^'"]*src[\\/]+memories(?:\.js)?['"]\)/.test(text)
      || /from\s+['"][^'"]*src[\\/]+memories(?:\.js)?['"]/.test(text)) {
      hits.push(path.relative(PLUGINS, file));
    }
  }
  assert.deepEqual(hits, [], 'plugins must write memory through memory-server, not import src/memories');
});
