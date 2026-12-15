'use strict';

/** 从历史 episode 回填 fact。默认 dry-run；--apply 才写。 */
const fs = require('node:fs');
const path = require('node:path');
const { runFactPass } = require('../src/factCore');
const { DeepSeekClient } = require('../src/llm');
const { readEpisodes } = require('./episode-runtime');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const matchArg = args.find((x) => x.startsWith('--match='));
const scopeArg = args.find((x) => x.startsWith('--scope='));
const match = matchArg ? new RegExp(matchArg.slice(8), 'i') : null;
const scope = scopeArg ? scopeArg.slice(8) : '';
const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, 'data');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const episodes = readEpisodes(path.join(dataDir, 'memory-episodes.jsonl'))
  .filter((e) => (!scope || e.scope === scope))
  .filter((e) => (!match || match.test(String(e.user || '') + '\n' + String(e.assistant || ''))));

console.log('match=' + (match ? match.source : '(all)') + ' scope=' + (scope || '(all)'));
console.log('episodes=' + episodes.length);
for (const e of episodes.slice(0, 10)) {
  console.log('  ' + new Date(Number(e.ts) || 0).toISOString() + ' ' + e.scope + ' ' + String(e.user || '').replace(/\s+/g, ' ').slice(0, 100));
}
if (!episodes.length) process.exit(0);
if (!apply) {
  console.log('dry-run only; add --apply to write');
  process.exit(0);
}

const llm = new DeepSeekClient({
  config: cfg,
  logger: { info() {}, warn: (m) => console.error(m), debug() {} },
});
(async () => {
  const result = await runFactPass({
    dataDir,
    llm,
    config: cfg,
    embedUrl: String((cfg.group && cfg.group.embedUrl) || ''),
    selectedEpisodes: episodes,
    updateCursor: false,
  });
  console.log(JSON.stringify(result, null, 1));
})().catch((error) => { console.error(error); process.exit(1); });
