/**
 * Episode spool：turn/end 先落盘，再异步投递到 memory-server。
 *
 * 目标不是“重试一下”，而是：
 * - 进程重启后还能 replay
 * - 同一 episode 重试不重复写入
 * - 4xx 永久失败进 dead-letter，不无限重试
 * - task/coding scope 不产生队列
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function hashId(id) {
  return crypto.createHash('sha1').update(String(id)).digest('hex');
}

function isPermanent(status) {
  return status === 400 || status === 401 || status === 403 || status === 422;
}

export function createEpisodeSpool({
  dir,
  deadDir,
  memoryUrl,
  token = '',
  fetchImpl = fetch,
  logger = console,
  timeoutMs = 3000,
  maxAttempts = 20,
  maxFiles = 1000,
  retryBaseMs = 1000,
  retryMaxMs = 60000,
} = {}) {
  if (!dir) throw new Error('episode spool: dir required');
  const spoolDir = String(dir);
  const deadLetterDir = String(deadDir || path.join(path.dirname(spoolDir), 'memory-spool-dead'));
  const url = String(memoryUrl || '').replace(/\/+$/, '') + '/observe';
  let draining = false;
  let timer = null;
  let closed = false;

  const fileFor = (episodeId) => path.join(spoolDir, hashId(episodeId) + '.json');

  const ensureDirs = () => {
    fs.mkdirSync(spoolDir, { recursive: true });
    fs.mkdirSync(deadLetterDir, { recursive: true });
  };

  const list = () => {
    try {
      return fs.readdirSync(spoolDir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => path.join(spoolDir, name));
    } catch {
      return [];
    }
  };

  const write = (file, item) => {
    ensureDirs();
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(item), 'utf8');
    fs.renameSync(tmp, file);
  };

  const remove = (file) => {
    try { fs.unlinkSync(file); } catch { /* already gone */ }
  };

  const deadLetter = (file, item, error) => {
    try {
      ensureDirs();
      const target = path.join(deadLetterDir, path.basename(file));
      write(target, { ...item, error: String(error || 'unknown'), deadAt: Date.now() });
      remove(file);
    } catch (e) {
      logger.warn && logger.warn('[memory-spool] dead-letter failed: ' + (e && e.message));
    }
  };

  const cap = () => {
    const files = list();
    if (files.length <= maxFiles) return;
    const excess = files
      .map((file) => ({ file, at: Number(fs.statSync(file).mtimeMs) || 0 }))
      .sort((a, b) => a.at - b.at)
      .slice(0, files.length - maxFiles);
    for (const { file } of excess) {
      let item = {};
      try { item = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { logger.warn && logger.warn('[memory-spool] corrupt spool during cap: ' + (e && e.message)); }
      deadLetter(file, item, 'spool_capacity');
    }
  };

  const schedule = (ms) => {
    if (closed) return;
    const delay = Math.max(25, Number(ms) || 0);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      drain().catch((e) => { logger.warn && logger.warn('[memory-spool] drain failed: ' + (e && e.message)); });
    }, delay);
    if (timer.unref) timer.unref();
  };

  const backoff = (attempts) => Math.min(retryMaxMs, retryBaseMs * Math.pow(2, Math.max(0, attempts - 1)));

  const sendOne = async (file) => {
    let item;
    try {
      item = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      deadLetter(file, {}, 'corrupt_spool');
      return { done: true };
    }
    if (!item || !item.episodeId || !item.scope || !item.user) {
      deadLetter(file, item, 'invalid_spool_item');
      return { done: true };
    }
    try {
      const body = {
        episodeId: item.episodeId,
        scope: item.scope,
        user: item.user,
        assistant: item.assistant || '',
        ts: item.ts || Date.now(),
      };
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res && res.ok) {
        remove(file);
        return { done: true };
      }
      const status = Number(res && res.status) || 0;
      if (isPermanent(status)) {
        deadLetter(file, item, 'http_' + status);
        return { done: true };
      }
      throw new Error('http_' + status);
    } catch (e) {
      const attempts = Number(item.attempts || 0) + 1;
      item.attempts = attempts;
      if (attempts >= maxAttempts) {
        deadLetter(file, item, String((e && e.message) || e));
        return { done: true };
      }
      item.nextAt = Date.now() + backoff(attempts);
      try { write(file, item); } catch (werr) {
        logger.warn && logger.warn('[memory-spool] persist retry failed: ' + (werr && werr.message));
      }
      return { done: false, nextAt: item.nextAt };
    }
  };

  const drain = async () => {
    if (draining || closed) return;
    draining = true;
    let nextAt = 0;
    try {
      for (const file of list()) {
        if (closed) break;
        let item = {};
        try { item = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* sendOne handles */ }
        if (Number(item.nextAt) > Date.now()) {
          nextAt = nextAt ? Math.min(nextAt, Number(item.nextAt)) : Number(item.nextAt);
          continue;
        }
        const r = await sendOne(file);
        if (r && !r.done) nextAt = nextAt ? Math.min(nextAt, r.nextAt) : r.nextAt;
      }
    } finally {
      draining = false;
      if (!closed && list().length) schedule(nextAt ? Math.max(25, nextAt - Date.now()) : 5000);
    }
  };

  const enqueue = (episode, { immediate = false } = {}) => {
    if (closed) return false;
    const episodeId = String(episode && episode.episodeId || '');
    if (!episodeId) throw new Error('episode spool: episodeId required');
    ensureDirs();
    const file = fileFor(episodeId);
    if (fs.existsSync(file)) return false;
    write(file, {
      episodeId,
      scope: String(episode.scope || ''),
      user: String(episode.user || ''),
      assistant: String(episode.assistant || ''),
      ts: Number(episode.ts) || Date.now(),
      attempts: 0,
      nextAt: 0,
    });
    cap();
    schedule(immediate ? 25 : 250);
    return true;
  };

  const stats = () => {
    const dead = (() => {
      try { return fs.readdirSync(deadLetterDir).filter((x) => x.endsWith('.json')).length; } catch { return 0; }
    })();
    return { pending: list().length, dead };
  };

  return {
    enqueue,
    drain,
    start: () => schedule(25),
    stop: () => { closed = true; if (timer) clearTimeout(timer); timer = null; },
    stats,
    dir: spoolDir,
    deadDir: deadLetterDir,
  };
}
