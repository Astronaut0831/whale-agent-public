import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Copy a current-chat image into data/downloads with a content-derived name. */
export function saveOriginalImage(sourceFile, { dataDir } = {}) {
  if (!dataDir) throw new Error('dataDir is required');
  if (!sourceFile || !fs.existsSync(sourceFile)) throw new Error('no current image');
  const buf = fs.readFileSync(sourceFile);
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
  const dir = path.join(dataDir, 'downloads');
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(sourceFile) || '.jpg';
  const dest = path.join(dir, Date.now() + '_' + hash + ext);
  fs.copyFileSync(sourceFile, dest);
  return dest;
}
