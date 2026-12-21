'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('startup hydrates user env and prunes oversized logs', () => {
  const launcher = read('tools/start-all.ps1');
  const manager = read('tools/manage-services.ps1');
  const lifecycle = read('tools/service-lifecycle.ps1');
  const runtime = read('tools/runtime-services.ps1');
  for (const name of ['WHALE_WECHAT_INBOUND_TOKEN', 'WHALE_DOUYIN_INBOUND_TOKEN', 'WHALE_DEEPSEEK_API_KEY']) {
    assert.match(runtime, new RegExp(name));
  }
  assert.match(launcher, /manage-services\.ps1/);
  assert.match(manager, /Initialize-WhaleRuntimeEnvironment/);
  assert.match(lifecycle, /runtime-services\.ps1/);
  assert.match(launcher, /prune-logs\.js'\) --apply/);
});

test('launcher and watchdog share lifecycle policy and keep diagnostics separate', () => {
  const launcher = read('tools/start-all.ps1');
  const manager = read('tools/manage-services.ps1');
  const watchdog = read('tools/adapter-watchdog.ps1');
  const lifecycle = read('tools/service-lifecycle.ps1');
  const runtime = read('tools/runtime-services.ps1');
  assert.match(runtime, /\$WhaleConsoleHealthUrl = 'http:\/\/127\.0\.0\.1:3100\/api\/health'/);
  assert.match(runtime, /StatusCode -eq 200/);
  assert.match(launcher, /manage-services\.ps1/);
  for (const name of ['runtime-services.ps1', 'bridge-stop.flag', 'qq-stop.flag', 'stack-stop.flag']) {
    assert.match(lifecycle, new RegExp(name.replace('.', '\\.')));
  }
  assert.match(manager, /service-lifecycle\.ps1/);
  assert.match(watchdog, /service-lifecycle\.ps1/);
  assert.match(read('tools/start-all-hidden.vbs'), /-Automatic/);
  for (const entry of ['stop-all', 'gui-supervisor', 'restart-gui', 'restart-adapter-delayed', 'restart-bridge-fast', 'restart-bridge-delayed']) {
    const script = read('tools/' + entry + '.ps1');
    assert.match(script, /manage-services\.ps1/);
    assert.doesNotMatch(script, /Start-Process|Stop-Process|taskkill|while\s*\(/i);
  }
  assert.doesNotMatch(read('tools/platform-console/services.mjs'), /taskkill|spawn\(/);
  for (const script of [launcher, manager, watchdog]) {
    assert.doesNotMatch(script, /127\.0\.0\.1:3100\/api\/status/);
  }
});

test('bridges keep env token and bounded hang/crash logs', () => {
  assert.match(read('examples/wechaty-bridge.js'), /process\.env\.WHALE_WECHAT_INBOUND_TOKEN/);
  const py = read('examples/wechatauto_bridge.py');
  assert.match(py, /WHALE_WECHAT_INBOUND_TOKEN/);
  assert.match(py, /repeat=False/);
  assert.match(py, /32 \* 1024 \* 1024/);
  assert.match(py, /8 \* 1024 \* 1024/);
});
