import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {writeFileAtomic} from '../../../src/atomic-write.js';

const boundary = /^##[ \t]+(?:幕后能力规则|Agent 运行规则)[ \t]*\r?$/m;
function split(text) {
  const index = text.search(boundary);
  return {persona:(index<0 ? text : text.slice(0,index)).trim(),protectedText:index<0 ? '' : text.slice(index),
    revision:createHash('sha256').update(text).digest('hex')};
}
export function readPersona(cfg) {
  return split(readFileSync(cfg.personaFile,'utf8'));
}
export function savePersona(cfg,input) {
  const original = readFileSync(cfg.personaFile,'utf8');
  const current = split(original);
  if (input.revision !== current.revision) throw Error('人设已更新，请刷新核对后再保存。');
  const persona = String(input.persona || '').trim();
  if (persona.length<30 || boundary.test(persona)) throw Error('正文至少 30 个字符，不能包含保留的运行规则标题。');
  if (persona===current.persona) return current;
  writeFileAtomic(join(cfg.dataDir,'persona-backups',Date.now()+'-'+randomUUID()+'.md'),original);
  const next = persona+(current.protectedText ? '\n\n'+current.protectedText : '\n');
  writeFileAtomic(cfg.personaFile,next);
  return split(next);
}
