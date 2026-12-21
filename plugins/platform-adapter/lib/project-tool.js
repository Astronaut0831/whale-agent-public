import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const allowed = /^(?:README\.md|package\.json|(?:src|plugins|tools)\/[\w./-]+\.(?:js|mjs|ts)|docs\/architecture\/[\w./-]+\.md)$/;

export function projectTool(root) {
  return {
    name: 'whale_project',
    description: 'Inspect this local whale_gril checkout. List tracked code/docs by path prefix or read one exact file. Never use web search as a substitute.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'read'] }, path: { type: 'string' },
      start: { type: 'integer', minimum: 1, description: 'First line or list item (1-based)' },
    }, required: ['action'], additionalProperties: false },
    output: { schema: { type: 'object', properties: { root: { type: 'string' }, content: { type: 'string' }, total: { type: 'integer' } } },
      render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }] },
    async execute({ action, path: file = '', start = 1 }) {
      if (!Number.isSafeInteger(start) || start < 1 || typeof file !== 'string') throw Error('Invalid parameters');
      const { stdout } = await run('git', ['ls-files', '-z'], { cwd: root, timeout: 3000, windowsHide: true });
      const files = stdout.split('\0').filter(f => allowed.test(f) && !f.split('/').some(part => part.startsWith('.')));
      let rows;
      if (action === 'list') rows = files.filter(f => f.startsWith(file));
      else {
        if (action !== 'read' || !files.includes(file)) throw Error('Outside tracked project sources');
        const full = path.join(await fs.realpath(root), file);
        const stat = await fs.lstat(full);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024 || await fs.realpath(full) !== full)
          throw Error('Unsafe or oversized source');
        rows = (await fs.readFile(full, 'utf8')).split(/\r?\n/);
      }
      return { root, total: rows.length, content: rows.slice(start - 1, start + 79).join('\n').slice(0, 8000) };
    },
  };
}
