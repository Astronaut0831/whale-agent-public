import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as style from '../../lib/style-learning.js';
import {listReplies,rateReply} from '../lib/style-replies.js';

test('rating uses one exact episode and does not duplicate feedback', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reply-review-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  style.setStyleDataDir(dir);
  const message={id:'a',scope:'gui:whale',ts:100,user:'这道题会吗',assistant:'当然'};
  const group={...message,scope:'qq:g:123',user:'群里的题会吗',ts:200};
  const file=path.join(dir,'memory-episodes.jsonl');
  fs.writeFileSync(file,[message,group,message,{...message,id:'b',assistant:'[SKIP]'},
    {...message,id:'c',user:'验证码'}, {...message,id:'d',scope:'task:1'},
    {...message,id:'e',userPreviewTruncated:true}, {...message,id:'f',user:'【身份绑定】提示'}]
    .map(x=>JSON.stringify(x)).join('\n')+'\n{');
  const page=await listReplies(dir,style);
  assert.equal(page.items.length,1);
  assert.equal(page.sources.length,2);
  assert.equal(page.items[0].context,message.user);
  assert.equal(style.getFeedback().length,0);
  const input={source:page.source,key:page.items[0].key,revision:0,score:5,text:'forged'};
  await assert.rejects(rateReply(dir,style,{...input,source:page.sources[0].id}));
  const saved=await rateReply(dir,style,input);
  assert.equal(saved.text,message.assistant);
  assert.equal(saved.context,'');
  await assert.rejects(rateReply(dir,style,input));
  assert.equal((await listReplies(dir,style)).items.length,0);
  const rated=await listReplies(dir,style,{rated:true});
  const updated=await rateReply(dir,style,{...input,revision:rated.items[0].revision,score:1,includeContext:true});
  assert.equal(updated.context,message.user);
  assert.equal(style.stats().feedback,1);
  assert.equal(style.stats().low,1);
  assert.equal(style.stats().high,0);
  fs.writeFileSync(file,'');
  await assert.rejects(rateReply(dir,style,{...input,revision:updated.ts}));
});
