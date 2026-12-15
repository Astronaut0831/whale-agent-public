'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { readEpisodes } = require('./episode-runtime');
const { readRawEpisode } = require('./episode-evidence');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-ep-evidence-'));
  const fullUser = '长证据'.repeat(800);
  const hash = 'a'.repeat(64);
  fs.mkdirSync(path.join(dir, 'episode-raw'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'episode-raw', hash + '.json'), JSON.stringify({ user: fullUser, assistant: '回复' }), 'utf8');
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify({
    id: 'ep-1', scope: 'gui:whale', user: '长证据'.repeat(10), assistant: '回复', ts: 1,
    rawRef: 'episode-raw/' + hash + '.json', contentHash: hash, userChars: fullUser.length,
  }) + '\n', 'utf8');
  return { dir, fullUser };
}

test('readEpisodes hydrates full raw evidence', () => {
  const { dir, fullUser } = setup();
  try {
    const [ep] = readEpisodes(path.join(dir, 'memory-episodes.jsonl'));
    assert.equal(ep.user, fullUser);
    assert.equal(ep.evidenceHydrated, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('readEpisodes falls back to archived gzip', () => {
  const { dir, fullUser } = setup();
  try {
    const raw = path.join(dir, 'episode-raw', 'a'.repeat(64) + '.json');
    fs.mkdirSync(path.join(dir, 'episode-raw-archive'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'episode-raw-archive', 'a'.repeat(64) + '.json.gz'), zlib.gzipSync(fs.readFileSync(raw)));
    fs.unlinkSync(raw);
    const [ep] = readEpisodes(path.join(dir, 'memory-episodes.jsonl'));
    assert.equal(ep.user, fullUser);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('readRawEpisode returns null when raw and archive are missing', () => {
  const { dir } = setup();
  try {
    const [ep] = readEpisodes(path.join(dir, 'memory-episodes.jsonl'), { hydrateRaw: false });
    fs.rmSync(path.join(dir, 'episode-raw'), { recursive: true, force: true });
    assert.equal(readRawEpisode(dir, ep), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
