import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bridgeDisplay} from './src/bridge-status.js';

test('legacy status payload cannot look offline, ready or enable bridge controls', () => {
  for (const data of [null, {connected:true, selfId:'123'}, {ready:true, running:true}]) {
    for (const kind of ['qq','wechat']) {
      const result = bridgeDisplay(data,kind);
      assert.equal(result.controllable,false);
      assert.equal(result.tone,'');
      assert.match(result.label,/未知|不完整/);
    }
  }
});
test('distinguishes deliberate pause, process loss and end-to-end readiness', () => {
  const status = {alive:true,running:true,ready:true,stopFlag:false,unverified:false,heartbeatFresh:true,connected:true,authenticated:true};
  const label = changes => bridgeDisplay({...status,...changes},'qq').label;
  assert.equal(label({}),'在线');
  assert.equal(label({heartbeatFresh:false}),'等待有效轮询');
  assert.equal(label({authenticated:false}),'等待登录确认');
  assert.equal(label({unverified:true}),'进程归属未知');
  assert.equal(label({alive:false,running:false,ready:false}),'进程离线');
  assert.equal(label({alive:false,running:false,ready:false,stopFlag:true}),'已暂停');
});
