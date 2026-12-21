import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import configApi from '../../../src/config.js';
import llm from '../../../src/llm.js';
import {createModelRegistry} from '../lib/model-registry.js';
import {createDiagnostics} from '../lib/diagnostics.js';

test('judge config survives restart, respects provider, never writes an environment key', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'judge-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const settingsFile=path.join(root,'settings.json');
  const config={paths:{settingsFile},provider:'cfff',deepseek:{},env:{}};
  const auxiliary={provider:'cfff',model:'flash',describe(){return {};}};
  const create=(env={WHALE_ZHIPU_API_KEY:'unit-secret'})=>createModelRegistry({
    api:configApi,config,env,Client:llm.DeepSeekClient,auxiliary,legacy:{provider:'ollama'},
  });
  const a=create();
  assert.equal(a.current().provider,'ollama');
  a.save({provider:'zhipu',model:'test',timeoutMs:3000},true);
  const b=create();
  assert.equal(b.current().provider,'zhipu');
  assert.equal(b.current().apiKey,'unit-secret');
  assert.equal(b.current().timeoutMs,3000);
  assert.equal(b.budget(),3000);
  assert.equal(b.current().switchFallback(),null);
  assert.ok(!(fs.readFileSync(settingsFile,'utf8')+JSON.stringify(b.describe())).includes('unit-secret'));
  assert.ok(create({}).describe().judgeWarning);
  assert.throws(()=>b.save({provider:'zhipu',baseUrl:'https://elsewhere.invalid'},true));
  assert.throws(()=>b.save({provider:'cfff',apiKey:'secret'},false));
  b.save({follow:true},true);
  assert.equal(create().current(),auxiliary);
  assert.equal(create().budget(),8000);
});
test('diagnostics match merged messages, isolate cycles, require full ack, cap records',()=>{
  const d=createDiagnostics(2);
  const first=d.begin('qq','group','secret-chat');
  const second=d.begin('qq','group','secret-chat');
  const cycle={cycleId:'secret-cycle',key:'secret-key',snapshot:[first,second].map(diagnosticId=>({diagnosticId}))};
  d.bind(cycle);
  d.publish(cycle,2);
  const item={cycleId:cycle.cycleId,chatKey:cycle.key,bubbleIndex:0};
  const last=()=>d.snapshot().rows.map(r=>r.events.at(-1).code);
  d.acknowledge({acked:[item,item,{...item,bubbleIndex:1,chatKey:'other'}]});
  assert.deepEqual(last(),['partial','partial']);
  d.acknowledge({failed:[{...item,bubbleIndex:1}]});
  assert.deepEqual(last(),['send_fail','send_fail']);
  d.acknowledge({acked:[{...item,bubbleIndex:1}]});
  assert.deepEqual(last(),['ack','ack']);
  d.log({...cycle,kind:'chat-cycle-skip',text:'secret-content'});
  assert.deepEqual(last(),['model_skip','model_skip']);
  assert.ok(!JSON.stringify(d.snapshot()).includes('secret'));
  d.begin('wechat','private','test');
  assert.deepEqual(last(),['received','model_skip']);
});

import { participation, participationVerdict } from '../lib/group-address.js';
import { getAccess, setAccessFiles, updateAccess } from '../lib/platform-access.js';
import { labelMemory, listReplies } from '../lib/style-replies.js';

test('per-group participation respects address precedence and group removal', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'groups-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  setAccessFiles(root);
  updateAccess('qq',{groups:['1','2'],participation:{1:'quiet',2:'direct',3:'lively'}});
  assert.deepEqual(getAccess('qq').participation,{1:'quiet',2:'direct'});
  updateAccess('qq',{groups:['2']});
  assert.deepEqual(getAccess('qq').participation,{2:'direct'});
  assert.equal(participation({reason:'at_self',reply:true},'direct',[],1).reply,true);
  assert.equal(participation({reason:'followup',reply:true},'direct',[],1).reply,false);
  assert.equal(participation({reason:'at_other',reply:false},'lively',[],1).reply,false);
  assert.equal(participation({reply:null},'quiet',[{role:'assistant',ts:100}],101).reply,false);
  assert.equal(participationVerdict({raw:'MAYBE',reply:true},'quiet').reply,false);
  assert.equal(participationVerdict({raw:'MAYBE',reply:true},'natural').reply,true);
});
test('memory labels reference a single reply without copying text or changing style',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'labels-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const style={getFeedback:()=>[]};
  fs.writeFileSync(path.join(root,'memory-episodes.jsonl'),JSON.stringify({scope:'gui:whale',id:'a',ts:1,user:'今天吃什么',assistant:'包子'}));
  const page=await listReplies(root,style);
  const input={key:page.items[0].key,source:page.source,label:'wrong',revision:0};
  await assert.rejects(labelMemory(root,{...input,source:'other'}));
  const saved=await labelMemory(root,input);
  assert.equal((await listReplies(root,style)).items[0].memoryLabel,'wrong');
  assert.ok(!fs.readFileSync(path.join(root,'memory-reply-feedback.json'),'utf8').includes('包子'));
  await assert.rejects(labelMemory(root,input),/刷新/);
  await labelMemory(root,{...input,label:'',revision:saved.revision});
  assert.equal((await listReplies(root,style)).items[0].memoryLabel,undefined);
});

import * as store from '../../lib/tasks.js';
import { taskCommand, taskScopeOf, processTask } from '../lib/task-routing.js';
import { readPersona,savePersona } from '../lib/persona-editor.js';
test('QQ tasks require explicit authenticated owner DM and return only to their original platform',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'task-scope-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  store.setDataDir(root);
  const payload={platform:'qq',sender_id:'123',chat_id:'123',chat_type:'private',text:'/task check',msg_id:'1'};
  const opts={authenticated:true,owner:'123',store,reply:(_id,_type,text)=>text};
  for (const change of [{chat_id:'bad'},{sender_id:'4'},{chat_type:'group'},{group_id:123},{chat_type:''},{msg_id:''},{text:'@鲸鲸 /task check'}]) {
    assert.equal(taskCommand({...payload,...change},opts).ignored,true);
  }
  for (const change of [{authenticated:false},{owner:''}]) assert.equal(taskCommand(payload,{...opts,...change}).ignored,true);
  assert.equal(store.list().length,0);
  const wx=store.enqueue({ownerId:'123',chatId:'123',instruction:'private'});
  taskCommand(payload,opts);
  assert.ok(!taskCommand({...payload,text:'/task list'},opts).includes('private'));
  const qq=store.next(item=>item.platform==='qq');
  assert.notEqual(taskScopeOf(qq),taskScopeOf(wx));
  const messages=[];
  const deps={store,owner:()=> '123',send:x=>messages.push(x),split:t=>[t],run:async()=>({text:'ok'})};
  await processTask(qq,deps);
  assert.equal(messages.length,1);
  assert.equal(messages[0].platform,'qq');
  assert.equal(messages[0].chatId,'123');
  taskCommand(payload,opts);
  const running=store.next(item=>item.platform==='qq');
  taskCommand({...payload,text:'/task cancel'},opts);
  await processTask(running,deps);
  assert.equal(messages.length,1);
  assert.equal(store.get(wx.id).status,'queued');
  assert.equal(store.get(running.id).status,'cancelled');
});
test('persona editing preserves current and legacy rule boundaries, rejects stale saves',t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'persona-'));
  t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
  const cfg={dataDir,personaFile:path.join(dataDir,'persona.md')};
  for (const title of ['幕后能力规则','Agent 运行规则']) {
    const rules='## '+title+'\r\nfixed\n## later\nappendix';
    fs.writeFileSync(cfg.personaFile,'example\n'+rules);
    const view=readPersona(cfg);
    assert.equal(view.persona,'example');
    const input={revision:view.revision,persona:'y'.repeat(35)};
    assert.equal(savePersona(cfg,input).protectedText,rules);
    assert.throws(()=>savePersona(cfg,input),/刷新/);
  }
});

test('judge deadline cancels an in-flight request and forbids further retries',async()=>{
  const client=new llm.DeepSeekClient({config:{provider:'ollama',deepseek:{},env:{}},fixedSettings:{provider:'ollama'}});
  const controller=new AbortController();
  let attempts=0;
  client._open=async (_payload,{signal})=>{
    attempts++;
    assert.equal(signal,controller.signal);
    controller.abort();
    throw new llm.LlmError('network',{retryable:true});
  };
  await assert.rejects(client.complete({turns:[],signal:controller.signal}),{code:'aborted'});
  assert.equal(attempts,1);
});
