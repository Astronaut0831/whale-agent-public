import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Persist the inbound original under media-temp/<safeChat>/ and return its path. */
export function saveInboundImage({ mediaTempRoot, chatId, rawImage = '', imagePath = '', mime = 'image/jpeg' } = {}) {
  if (!mediaTempRoot) throw new Error('mediaTempRoot is required');
  if (!chatId) throw new Error('chatId is required');
  const type = String(mime || 'image/jpeg').split(';')[0];
  const ext = type.includes('png') ? 'png' : (type.includes('gif') ? 'gif' : 'jpg');
  const safeChat = String(chatId).replace(/[^A-Za-z0-9._@-]/g, '_');
  const hash = imagePath
    ? crypto.createHash('sha1').update(imagePath + ':' + String(fs.statSync(imagePath).size)).digest('hex').slice(0, 16)
    : crypto.createHash('sha1').update(String(rawImage)).digest('hex').slice(0, 16);
  const dir = path.join(mediaTempRoot, safeChat);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, hash + '.' + ext);
  if (!fs.existsSync(target)) {
    if (imagePath && fs.existsSync(imagePath)) fs.copyFileSync(imagePath, target);
    else fs.writeFileSync(target, Buffer.from(String(rawImage), 'base64'));
  }
  return target;
}
