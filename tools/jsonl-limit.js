'use strict';

/** Build a bounded JSONL string from rows; never split a JSON line. */
function limitJsonl(rows, maxBytes) {
  let out = '';
  let kept = 0;
  for (const row of rows) {
    const line = JSON.stringify(row) + '\n';
    if (Buffer.byteLength(out + line, 'utf8') > maxBytes) break;
    out += line;
    kept += 1;
  }
  return { text: out, kept, total: rows.length };
}

module.exports = { limitJsonl };
