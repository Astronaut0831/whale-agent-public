import { randomUUID, randomBytes, createHmac } from 'node:crypto';

const cycleEvents = {
  'chat-cycle-skip':'model_skip', 'chat-cycle-empty':'empty',
  'chat-cycle-publish-fail':'publish_fail', 'chat-cycle-fail':'generation_fail',
  'chat-cycle-discard':'discard', 'chat-cycle-external-invalidated':'interrupted',
  'chat-cycle-cancel-unsent':'cancelled',
};

// Volatile, bounded, no message content, external IDs, prompts, or raw errors.
export function createDiagnostics(limit = 200, now = Date.now) {
  const salt = randomBytes(32);
  const rows = new Map();
  const since = now();
  function begin(platform, type, chat) {
    const id = randomUUID();
    const scope = createHmac('sha256',salt).update([platform,type,chat].join(':')).digest('hex').slice(0,6);
    rows.set(id,{id,platform,type,scope,ts:now(),events:[],acks:new Set(),expected:0});
    if (rows.size > limit) rows.delete(rows.keys().next().value);
    step(id,'received');
    return id;
  }
  function step(id,code) {
    const row = rows.get(id);
    if (!row || typeof code !== 'string' || !/^[a-z_]{1,40}$/.test(code) || row.events.at(-1)?.code===code) return;
    if (row.events.length >= 32) row.events.splice(1,1);
    row.events.push({code,ms:Math.max(0,now()-row.ts)});
  }
  function bind(cycle) {
    for (const item of cycle.snapshot || []) {
      const row = rows.get(item.diagnosticId);
      if (!row) continue;
      row.cycle = cycle.cycleId;
      row.key = cycle.key;
      row.expected = 0;
      row.acks.clear();
      step(row.id,'generating');
    }
  }
  function matching(cycleId,key,fn) {
    if (!cycleId || !key) return;
    for (const row of rows.values()) if (row.cycle === cycleId && row.key === key) fn(row);
  }
  function log(entry) {
    const code = cycleEvents[entry.kind];
    if (code) matching(entry.cycleId,entry.key,row => step(row.id,code));
  }
  function publish(cycle,count) {
    matching(cycle.cycleId,cycle.key,row=>{
      row.expected = count;
      step(row.id,count ? 'outbox' : 'empty');
    });
  }
  function acknowledge(result) {
    for (const item of result.failed || []) matching(item.cycleId,item.chatKey,row=>step(row.id,'send_fail'));
    for (const item of result.acked || []) matching(item.cycleId,item.chatKey,row=>{
      if (!row.expected || item.bubbleIndex >= row.expected || item.bubbleIndex < 0 || !Number.isInteger(item.bubbleIndex)) return;
      if (row.acks.has(item.bubbleIndex)) return;
      row.acks.add(item.bubbleIndex);
      step(row.id,row.acks.size === row.expected ? 'ack' : 'partial');
    });
  }
  function snapshot() {
    return {since,limit,rows:[...rows.values()].reverse().map(({id,platform,type,scope,ts,events})=>({id,platform,type,scope,ts,events:[...events]}))};
  }
  return {begin,step,bind,log,publish,acknowledge,snapshot};
}
