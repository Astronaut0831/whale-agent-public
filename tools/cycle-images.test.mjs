import test from 'node:test';
import assert from 'node:assert/strict';
import { withImageMapping, mergeCyclePromptImages } from '../plugins/platform-adapter/lib/cycle-images.js';

test('image mapping prefixes numbered names', () => {
  const text = withImageMapping('正文', [{ name: '猫' }, { name: '狗' }]);
  assert.match(text, /图1：猫/);
  assert.match(text, /图2：狗/);
  assert.match(text, /正文$/);
});

test('cycle image merge deduplicates by content and caps at four', () => {
  const images = [1, 2, 3, 4, 5].map((n) => ({ data: 'same-' + n, name: '图' + n }));
  const merged = mergeCyclePromptImages({ snapshot: [] }, [...images, images[0]]);
  assert.equal(merged.length, 4);
  assert.deepEqual(merged.map((x) => x.name), ['图1', '图2', '图3', '图4']);
});

test('cycle image merge reuses the richer existing name for a known hash', () => {
  const known = { data: 'abc', name: '当前消息图片' };
  const snapshot = [{ senderName: '甲', images: [{ data: 'abc' }] }];
  const merged = mergeCyclePromptImages({ snapshot }, [known]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, '当前消息图片');
});
