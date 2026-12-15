'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFacts, EXTRACT_SYSTEM } = require('./factCore');

test('fact pass parses subject/audience and keeps privacy fields', () => {
  const rows = parseFacts('[{"fact":"主人喜欢蓝色","importance":8,"about":"user","subject":"owner","audience":"owner","kind":"preference","msg":1}]');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].subject, 'owner');
  assert.equal(rows[0].audience, 'owner');
  assert.match(EXTRACT_SYSTEM, /subject/);
  assert.match(EXTRACT_SYSTEM, /audience/);
  assert.match(EXTRACT_SYSTEM, /开发流程/);
});

test('fact pass keeps claim schema fields from model output', () => {
  const rows = parseFacts('[{"fact":"主人对花生过敏","importance":9,"about":"user","subject":"owner","audience":"owner","polarity":"negative","modality":"quoted","speaker":"member","sensitivity":"secret","msg":1}]');
  assert.equal(rows[0].polarity, 'negative');
  assert.equal(rows[0].modality, 'quoted');
  assert.equal(rows[0].speaker, 'member');
  assert.equal(rows[0].sensitivity, 'secret');
  assert.match(EXTRACT_SYSTEM, /sensitivity/);
});
