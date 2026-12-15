'use strict';

/** Split WeChat's inline quote suffix from the visible message text. */
export function parseInlineQuote(raw) {
  const text = String(raw || '').trim();
  const m = text.match(/（引用了[^：:\n]*[：:]([\s\S]*?)）/);
  return {
    text: m ? text.replace(m[0], '').trim() : text,
    quote: m ? String(m[1] || '').trim().slice(0, 1000) : '',
  };
}
