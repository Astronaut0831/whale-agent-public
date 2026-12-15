'use strict';

/** Read-only episode -> facts reverse provenance index. */

const fs = require('node:fs');
const path = require('node:path');

function audit({ memoriesFile } = {}) {
  const data = JSON.parse(fs.readFileSync(memoriesFile || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  const byEpisode = new Map();
  let active = 0;
  let withEpisode = 0;
  for (const [sessionKey, value] of Object.entries(data.sessions || {})) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) {
      if (!item || (item.state || 'active') !== 'active') continue;
      active += 1;
      const episodeId = String(item.episodeId || (item.source && item.source.episodeId) || '').trim();
      if (!episodeId) continue;
      withEpisode += 1;
      if (!byEpisode.has(episodeId)) byEpisode.set(episodeId, []);
      byEpisode.get(episodeId).push({ id: String(item.id || ''), scope: String(item.scope || sessionKey) });
    }
  }
  const sizes = [...byEpisode.values()].map((x) => x.length);
  return {
    active,
    withEpisode,
    episodes: byEpisode.size,
    singletonEpisodes: sizes.filter((n) => n === 1).length,
    multiFactEpisodes: sizes.filter((n) => n > 1).length,
    maxFactsPerEpisode: sizes.length ? Math.max(...sizes) : 0,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--memories');
  try {
    console.log(JSON.stringify(audit({ memoriesFile: i >= 0 ? args[i + 1] : undefined }), null, 2));
  } catch (e) {
    console.error('reverse provenance failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { audit };
