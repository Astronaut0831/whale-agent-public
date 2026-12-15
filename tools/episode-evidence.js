'use strict';

/**
 * Episode 证据读取：索引里是预览，全文在 episode-raw。
 * raw 被归档后，从 episode-raw-archive/<hash>.json.gz 回落。
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function safeRawPath(dataDir, ref) {
  const base = path.resolve(dataDir);
  const full = path.resolve(base, String(ref || ''));
  if (!full.startsWith(path.resolve(base, 'episode-raw') + path.sep)) return '';
  return full;
}

function archivePathFor(dataDir, episode) {
  const ref = String((episode && episode.rawRef) || '');
  const hash = String((episode && episode.contentHash) || '') || path.basename(ref).replace(/\.json$/, '');
  if (!/^[a-f0-9]{64}$/i.test(hash)) return '';
  return path.join(dataDir, 'episode-raw-archive', hash + '.json.gz');
}

function readRawEpisode(dataDir, episode) {
  const ref = String((episode && episode.rawRef) || '');
  if (!ref) return null;
  try {
    const file = safeRawPath(dataDir, ref);
    if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* fall through to archive */ }
  try {
    const archived = archivePathFor(dataDir, episode);
    if (archived && fs.existsSync(archived)) {
      return JSON.parse(zlib.gunzipSync(fs.readFileSync(archived)).toString('utf8'));
    }
  } catch { /* missing/corrupt */ }
  return null;
}

function hydrateEpisode(dataDir, episode) {
  if (!episode || !episode.rawRef) return episode;
  const raw = readRawEpisode(dataDir, episode);
  if (!raw || typeof raw.user !== 'string') return episode;
  return {
    ...episode,
    user: raw.user,
    assistant: typeof raw.assistant === 'string' ? raw.assistant : '',
    evidenceHydrated: true,
  };
}

module.exports = { readRawEpisode, hydrateEpisode, archivePathFor };
