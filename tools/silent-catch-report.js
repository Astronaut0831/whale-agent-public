#!/usr/bin/env node
'use strict';

/**
 * Read-only inventory of silent catches in production code.
 * A silent catch is `catch {}` or a catch whose body is only a comment.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SKIP = ['node_modules', '.git', '_archive', 'dist', 'legacy', 'test', 'tests'];
const PATTERN = /catch\s*(\([^)]*\))?\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*)?\}/g;

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.includes(name)) continue;
    const file = path.join(dir, name);
    const st = fs.statSync(file);
    if (st.isDirectory()) walk(file, out);
    else if (/\.(js|mjs)$/.test(name)) out.push(file);
  }
  return out;
}

function scan() {
  const rows = [];
  for (const file of walk(ROOT)) {
    if (/\.test\.(js|mjs)$/.test(file)) continue;
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const n = (text.match(PATTERN) || []).length;
    if (n) rows.push({ file: path.relative(ROOT, file), count: n });
  }
  rows.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
  return { total: rows.reduce((n, x) => n + x.count, 0), files: rows };
}

if (require.main === module) {
  const r = scan();
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log('silent catches: ' + r.total);
    for (const x of r.files.slice(0, 30)) console.log(String(x.count).padStart(4), x.file);
  }
}

module.exports = { scan };
