// Read the current auxiliary runtime for each request, including after a settings reload.
// An explicit style endpoint must never receive another provider's credentials.
export function createStyleModel(client, override = {}, env = process.env, request = fetch) {
  const custom = Boolean(override.baseUrl || override.apiKey || override.model);
  const base = String(custom ? override.baseUrl || 'https://api.deepseek.com' : client?.baseUrl || '').trim().replace(/\/+$/, '');
  const model = String(custom ? override.model || 'deepseek-chat' : client?.model || '').trim();
  const key = String(custom ? env.WHALE_STYLE_API_KEY || override.apiKey || '' : client?.apiKey || '').trim();
  const endpoint = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
  const source = custom ? '独立风格模型' : '辅助模型';
  const provider = custom ? 'style' : String(client?.provider || '');
  let error = '';
  if (!model || !/^https?:\/\//i.test(base) || !URL.canParse(endpoint)) {
    error = source + '缺少有效的服务地址或模型名称。';
  } else if (custom && !key) {
    error = '独立风格模型缺少 WHALE_STYLE_API_KEY，请检查运行环境。';
  } else if (!custom && (client?.isMock || (client?.needsKey && !key))) {
    error = '辅助模型未启用或缺少密钥，请在「模型设置」检查辅助模型。';
  }
  return {
    info: { source, provider, model, configured: !error, error },
    async complete({ system, turns = [], maxTokens = 900 }) {
      if (error) throw Error(error);
      const messages = [...(system ? [{role:'system',content:system}] : []), ...turns];
      let response, data;
      try {
        response = await request(endpoint, {
          method:'POST', redirect:'error',
          headers: { 'content-type':'application/json', ...(key ? {authorization:'Bearer ' + key} : {}) },
          body: JSON.stringify({ model, messages, temperature:0.2, max_tokens:maxTokens }),
          signal:AbortSignal.timeout(120000),
        });
        if (response.ok) data = await response.json();
      } catch (e) {
        if (e.name === 'TimeoutError' || e.name === 'AbortError') throw Error('归纳超过 120 秒，请稍后重试。');
        if (e instanceof SyntaxError) throw Error('模型服务返回了无法解析的响应，请检查服务地址。');
        throw Error(provider === 'cfff' ? '无法连接 CFFF，请检查电脑是否能访问校园网。' : '无法连接模型服务，请检查网络和服务地址。');
      }
      if (!response.ok) {
        const hints = { 401:'密钥无效，请检查模型配置。', 403:'没有权限使用此模型。', 404:'服务地址或模型名称有误。', 429:'服务繁忙或额度不足，请稍后重试或检查额度。' };
        throw Error(source + '请求失败（HTTP ' + response.status + '）。' + (hints[response.status] || '请检查服务状态后重试。'));
      }
      const output = data?.choices?.[0]?.message?.content;
      if (typeof output !== 'string' || !output.trim()) throw Error('模型没有返回归纳结果，请稍后重试或更换模型。');
      return output;
    },
  };
}
