'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit } = require('./memory-attribution-audit');

test('attribution audit counts missing subject/audience and group owner risk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-attr-'));
  try {
    const file = path.join(dir, 'memories.json');
    fs.writeFileSync(file, JSON.stringify({
      sessions: {
        'gui:whale': { items: [
          { id: 'a', text: 'owner fact', state: 'active', subjectId: 'owner', audience: 'owner' },
          { id: 'b', text: 'missing', state: 'active' },
        ] },
        'qq:g:1': { items: [
          { id: 'c', text: 'group fact', state: 'active', about: 'user' },
          { id: 'd', text: 'old', state: 'superseded' },
        ] },
      },
    }), 'utf8');
    const out = audit(file);
    assert.equal(out.active, 3);
    assert.equal(out.missingSubject, 2);
    assert.equal(out.missingAudience, 2);
    assert.equal(out.groupOwnerAbout, 1);
    assert.equal(out.byScope[0].active, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
