import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { projectTool } from '../lib/project-tool.js';

test('project reads are local, tracked and bounded', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-read-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'src'));
  const put = file => fs.writeFileSync(path.join(root, file), 'one\ntwo');
  for (const f of ['src/a.js', 'config.json', 'src/.hidden.js']) put(f);
  const git = (...args) => execFileSync('git', args, {cwd: root, stdio: 'ignore'});
  git('init');
  git('add', '-f', '.');
  put('src/untracked.js');
  const tool = projectTool(root);
  assert.equal((await tool.execute({ action: 'list' })).content, 'src/a.js');
  assert.equal((await tool.execute({action:'read',path:'src/a.js',start:2})).content, 'two');
  for (const file of ['config.json','src/.hidden.js','src/untracked.js','../README.md','src/../config.json'])
    await assert.rejects(tool.execute({ action:'read', path:file }));
  fs.linkSync(path.join(root, 'src/a.js'), path.join(root, 'hardlink'));
  await assert.rejects(tool.execute({action:'read', path:'src/a.js'}));
});
