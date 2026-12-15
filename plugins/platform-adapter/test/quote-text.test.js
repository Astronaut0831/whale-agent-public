'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInlineQuote } from '../lib/quote-text.js';

test('splits WeChat inline quote from visible text', () => {
  assert.deepEqual(parseInlineQuote('今晚吃啥（引用了你之前说的话：火锅）'), {
    text: '今晚吃啥',
    quote: '火锅',
  });
  assert.deepEqual(parseInlineQuote('今晚吃啥'), { text: '今晚吃啥', quote: '' });
});
