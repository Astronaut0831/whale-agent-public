'use strict';

/** Build a draft storyline context for prompt A/B. Never injected by default. */

const fs = require('node:fs');
const path = require('node:path');

function buildContext(blocks) {
  const valid = (Array.isArray(blocks) ? blocks : []).filter((b) => b && b.valid === true && b.text);
  if (!valid.length) return '';
  const body = valid.map((b) => String(b.month || '?') + '：' + String(b.text).replace(/\[E\d+\]/g, '').replace(/\s+/g, ' ').trim()).join('\n');
  return '【成长背景（仅供参考，不要逐条复述）】\n' + body;
}

function main() {
  const base = path.join(__dirname, '..', 'data');
  const d = JSON.parse(fs.readFileSync(path.join(base, 'storyline-blocks.json'), 'utf8'));
  const context = buildContext(d.blocks);
  fs.writeFileSync(path.join(base, 'storyline-shadow-context.txt'), context + '\n', 'utf8');
  const manifest = { generatedAt: new Date().toISOString(), months: (d.blocks || []).filter((b) => b.valid).length, chars: context.length, injected: false };
  fs.writeFileSync(path.join(base, 'storyline-shadow-context.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(JSON.stringify({ ...manifest, preview: context.slice(0, 120) }, null, 2));
}

if (require.main === module) main();
module.exports = { buildContext };
