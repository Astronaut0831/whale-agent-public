// 手动触发一次摘要（force），用来验证记忆链路
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));

(async () => {
  const token = process.env.WHALE_WECHAT_INBOUND_TOKEN
    || (cfg.gateway && cfg.gateway.wechat && cfg.gateway.wechat.inboundToken)
    || '';
  const url = 'http://127.0.0.1:8791/digest/run';
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': token },
    body: JSON.stringify({ force: true }),
  });
  const d = await r.json();
  console.log('HTTP', r.status);
  console.log(JSON.stringify(d).slice(0, 600));
})();
