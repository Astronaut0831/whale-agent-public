import test from 'node:test';
import assert from 'node:assert/strict';
import { createStyleModel } from '../lib/style-model.js';

const runtime = { provider:'cfff', model:'flash', apiKey:'fake-key', needsKey:true, baseUrl:'https://example.invalid/v1/' };
test('style learning follows auxiliary runtime and keeps credentials private', async () => {
  const client = {...runtime};
  const model = createStyleModel(client, {}, {}, async (url, init) => {
    assert.equal(url, runtime.baseUrl + 'chat/completions');
    assert.equal(init.headers.authorization,'Bearer fake-key');
    assert.equal(JSON.parse(init.body).model,'flash');
    return Response.json({choices:[{message:{content:'result'}}]});
  });
  assert.equal(model.info.configured,true);
  assert.ok(!JSON.stringify(model.info).includes(runtime.apiKey));
  assert.equal(await model.complete({system:'test'}),'result');
  client.isMock = true;
  assert.equal(createStyleModel(client).info.configured,false);
  assert.equal(createStyleModel({...runtime,apiKey:''}).info.configured,false);
});
test('dedicated endpoint never inherits auxiliary key', async () => {
  const custom = {baseUrl:'https://other.invalid/chat/completions'};
  await assert.rejects(createStyleModel(runtime,custom,{}).complete({}),/WHALE_STYLE_API_KEY/);
  const model = createStyleModel(runtime,custom,{WHALE_STYLE_API_KEY:'second'},async (url,init)=>{
    assert.equal(url,custom.baseUrl);
    assert.equal(init.headers.authorization,'Bearer second');
    return new Response('private',{status:429});
  });
  await assert.rejects(model.complete({}), e=>/429/.test(e.message) && !e.message.includes('private'));
});
test('keyless local model handles timeout and malformed responses',async()=>{
  const local = {...runtime,provider:'local',needsKey:false,apiKey:''};
  for (const [result,pattern] of [[new DOMException('test','TimeoutError'),/120/],[new Response('invalid'),/解析/],[Response.json({}),/没有返回/]]) {
    const model = createStyleModel(local,{}, {},async (_,init)=>{
      assert.ok(!init.headers.authorization);
      if (result instanceof Error) throw result;
      return result;
    });
    await assert.rejects(model.complete({}),pattern);
  }
});
