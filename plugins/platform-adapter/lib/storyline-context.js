import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_FILE = path.join(process.cwd(), 'data', 'storyline-block-versions.json');

export function loadApproved(file = DEFAULT_FILE) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const v = (d.versions || []).find((x) => x.version === d.current);
    if (!v || v.status !== 'approved' || !Array.isArray(v.blocks) || !v.blocks.length) return null;
    return v;
  } catch (e) {
    return null;
  }
}

export async function hidden({ file = DEFAULT_FILE, enabled = false } = {}) {
  if (!enabled) return [];
  const v = loadApproved(file);
  if (!v) return [];
  const body = v.blocks.map((b) => String(b.month || '?') + '：' + String(b.text || '').replace(/\[E\d+\]/g, '').replace(/\s+/g, ' ').trim()).join('\n');
  return ['【成长背景（参考，不要逐条复述）】\n' + body];
}
