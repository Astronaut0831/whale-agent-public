// Persist only provider choices. Credentials are resolved in the service process.
export function createModelRegistry({ api, config, Client, auxiliary, legacy, env = process.env }) {
  const settings = () => api?.loadSettings(config) || {};
  const selected = () => settings().judge ?? legacy ?? { follow: true };
  function normalize(input, judge) {
    if (input.apiKey || input.keys) throw Error('请在电脑端配置环境变量，控制台不保存密钥。');
    if (judge && input.follow === true) return { follow:true };
    const provider = String(input.provider || '').trim();
    const preset = Object.hasOwn(api.PROVIDERS,provider) && api.PROVIDERS[provider];
    if (!preset) throw Error('请选择有效的服务商。');
    const baseUrl = String(input.baseUrl || preset.baseUrl).trim().replace(/\/+$/, '');
    const model = String(input.model || preset.model).trim();
    if (!model || !URL.canParse(baseUrl)) throw Error('请填写模型名称和完整服务地址。');
    const url = new URL(baseUrl);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw Error('服务地址只接受无凭据和查询参数的 HTTP 或 HTTPS 地址。');
    if (preset.baseUrl && baseUrl !== preset.baseUrl.replace(/\/+$/, ''))
      throw Error('该服务商只使用预设地址，其他地址请选自定义。');
    const timeoutMs = Number(input.timeoutMs ?? 8000);
    if (judge && (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000))
      throw Error('初筛超时应在 1000 至 60000 毫秒之间。');
    return { provider, baseUrl, model, ...(judge ? {timeoutMs} : {}) };
  }
  function build(choice) {
    if (choice.follow) return null;
    const {provider,baseUrl,model,timeoutMs} = choice;
    const runtimeConfig = {
      ...config, provider, llm:{}, env:{...env, WHALE_API_KEY:'', OPENAI_API_KEY:''},
      deepseek:{timeoutMs, maxTokens:512},
    };
    const client = new Client({ config:runtimeConfig, fixedSettings:{provider,baseUrl,model,mock:false},
      logger:{ info(){}, warn(){}, debug(){} } });
    if (client.isMock) throw Error('对应服务商的环境密钥不可用，请在电脑端配置后重新加载。');
    return client;
  }
  let dedicated = null, warning = '';
  try {
    const input = selected();
    if (input.provider && !input.follow) dedicated = build(normalize(input,true));
  } catch (e) { warning = e.message; }
  const current = () => dedicated || auxiliary;
  const budget = () => dedicated?.timeoutMs || 8000;
  function describe() {
    const input = selected();
    const client = current();
    return {
      judge:{provider:input.provider || '',baseUrl:input.baseUrl || '',model:input.model || '',timeoutMs:input.timeoutMs || 8000},
      judgeCurrent:client ? {provider:client.provider,model:client.model,mock:client.isMock,timeoutMs:budget()} : null,
      judgeFallback:!dedicated, judgeWarning:warning,
    };
  }
  function save(input, judge) {
    const choice = normalize(input,judge);
    if (judge) {
      const next = build(choice);
      api.saveSettings(config,{judge:choice});
      dedicated = next;
      warning = '';
    } else {
      if (!auxiliary) throw Error('辅助模型尚未初始化。');
      const existing = settings();
      if (existing.apiKey || Object.keys(existing.keys || {}).length)
        throw Error('检测到旧版文件密钥，请先迁移至环境变量。');
      const rt = api.resolveRuntime(config,{...choice,mock:false});
      if (rt.mock || (rt.needsKey && !rt.apiKey)) throw Error('该服务商尚未配置环境密钥。');
      if (choice.provider === 'custom' && rt.apiKey && choice.baseUrl !== auxiliary.baseUrl)
        throw Error('请先在电脑端核对自定义地址与密钥绑定。');
      api.saveSettings(config,{...choice,mock:false});
      auxiliary.reload();
    }
    return {ok:true,current:auxiliary?.describe(), ...describe()};
  }
  return {current,describe,save,budget};
}
