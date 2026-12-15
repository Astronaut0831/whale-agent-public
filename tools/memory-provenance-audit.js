'use strict';

/** Read-only fact -> episode provenance audit. */

const fs = require('node:fs');
const path = require('node:path');

function readEpisodes(file) {
  try {
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function audit({ memoriesFile, episodesFile } = {}) {
  const data = JSON.parse(fs.readFileSync(memoriesFile || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  const episodeIds = new Set(readEpisodes(episodesFile || path.join(__dirname, '..', 'data', 'memory-episodes.jsonl')).map((e) => String(e.id || '')));
  const sessions = data.sessions || {};
  let active = 0;
  let withEpisode = 0;
  let dangling = 0;
  let noEpisode = 0;
  const bySourceStatus = {};
  for (const [sessionKey, value] of Object.entries(sessions)) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) {
      if (!item || (item.state || 'active') !== 'active') continue;
      active += 1;
      const sourceStatus = String(item.sourceStatus || 'missing');
      bySourceStatus[sourceStatus] = (bySourceStatus[sourceStatus] || 0) + 1;
      const episodeId = String(item.episodeId || (item.source && item.source.episodeId) || '').trim();
      if (!episodeId) {
        noEpisode += 1;
        continue;
      }
      withEpisode += 1;
      if (!episodeIds.has(episodeId)) dangling += 1;
    }
  }
  return { active, withEpisode, noEpisode, dangling, bySourceStatus };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  try {
    console.log(JSON.stringify(audit({
      memoriesFile: opt('--memories'),
      episodesFile: opt('--episodes'),
    }), null, 2));
  } catch (e) {
    console.error('provenance audit failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { audit };
