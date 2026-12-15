'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

test('encoding salience weights affect and structural facts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-salience-'));
  memories.setDataDir(dir);
  try {
    await memories.addMany('gui:whale', ['约定以后每天都要说晚安', '今天吃过米饭', '主人是Astronaut.'], {
      embedUrl: '',
      source: 'test',
      importances: [0.5, 0.5, 0.5],
      affects: [
        { valence: 0.9, arousal: 0.9, selfRelevance: 0.9 },
        { valence: 0, arousal: 0, selfRelevance: 0 },
        { valence: 0, arousal: 0, selfRelevance: 0 },
      ],
      evidences: [{ about: 'event' }, { about: 'event' }, { about: 'identity' }],
    });
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'memories.json'), 'utf8'));
    const items = data.sessions['gui:whale'].items;
    const high = items.find((x) => x.text.includes('晚安'));
    const low = items.find((x) => x.text.includes('米饭'));
    const identity = items.find((x) => x.text.includes('Astronaut'));
    assert.ok(high && low && identity);
    assert.ok(high.salience.score > low.salience.score, JSON.stringify([high.salience, low.salience]));
    assert.equal(high.importance, high.salience.score);
    assert.ok(high.salience.parts.affect > low.salience.parts.affect);
    assert.ok(high.salience.parts.structural >= low.salience.parts.structural);
    assert.ok(identity.salience.parts.structural > low.salience.parts.structural);
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
