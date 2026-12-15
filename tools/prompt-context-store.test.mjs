import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writePromptContext, appendPromptContext } from '../plugins/platform-adapter/lib/prompt-context-store.js';

test('prompt context waits for readiness marker and appends', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-ctx-'));
  try {
    assert.equal(writePromptContext(dir, 's1', 'a'), false);
    fs.writeFileSync(path.join(dir, 'prompt-context-ready'), '1', 'utf8');
    assert.equal(writePromptContext(dir, 's1', 'a'), true);
    assert.equal(appendPromptContext(dir, 's1', 'b'), true);
    const file = fs.readdirSync(path.join(dir, 'prompt-context')).find((x) => x.endsWith('.json'));
    assert.match(fs.readFileSync(path.join(dir, 'prompt-context', file), 'utf8'), /a\\n\\nb/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
