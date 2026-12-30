/* Shared chat-completions client for hosted and local model providers.
   This module deliberately uses only web-standard APIs so the same code runs in
   the standalone Node server and the legacy Worker entry. */

export const PROVIDER_PRESETS = Object.freeze([
  {
    id: 'deepseek', label: 'DeepSeek', protocol: 'openai', keyRequired: true,
    baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-flash'],
    note: 'OpenAI 兼容协议，支持 JSON 输出。',
  },
  {
    id: 'openai', label: 'OpenAI', protocol: 'openai', keyRequired: true,
    baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
    note: 'OpenAI 官方接口，也兼容多数 OpenAI 协议网关。',
  },
  {
    id: 'qwen', label: '通义千问', protocol: 'openai', keyRequired: true,
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen-long'],
    note: '阿里云百炼 DashScope 兼容模式。',
  },
  {
    id: 'moonshot', label: 'Kimi / 月之暗面', protocol: 'openai', keyRequired: true,
    baseUrl: 'https://api.moonshot.cn/v1', defaultModel: 'moonshot-v1-8k',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k', 'kimi-latest'],
    note: 'Moonshot 开放平台，OpenAI 兼容。',
  },
  {
    id: 'zhipu', label: '智谱 GLM', protocol: 'openai', keyRequired: true,
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-4-flash',
    models: ['glm-4-flash', 'glm-4-air', 'glm-4-plus', 'glm-4.5'],
    note: '智谱开放平台，OpenAI 兼容。',
  },
  {
    id: 'siliconflow', label: '硅基流动', protocol: 'openai', keyRequired: true,
    baseUrl: 'https://api.siliconflow.cn/v1', defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    models: ['Qwen/Qwen2.5-7B-Instruct', 'deepseek-ai/DeepSeek-V3', 'THUDM/GLM-4-9B-0414'],
    note: '聚合多种开源模型，OpenAI 兼容。',
  },
  {
    id: 'claude', label: 'Anthropic Claude', protocol: 'anthropic', keyRequired: true,
    baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-3-5-haiku-latest',
    models: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest', 'claude-sonnet-4-5'],
    note: 'Anthropic Messages API。',
  },
  {
    id: 'gemini', label: 'Google Gemini', protocol: 'google', keyRequired: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-2.0-flash',
    models: ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-pro'],
    note: 'Google Generative Language API。',
  },
  {
    id: 'ollama', label: 'Ollama 本地模型', protocol: 'openai', keyRequired: false,
    baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen2.5:7b',
    models: ['qwen2.5:7b', 'llama3.1:8b', 'deepseek-r1:7b'],
    note: '本机 Ollama，需先 ollama serve 并拉取模型。',
  },
  {
    id: 'custom', label: '自定义 OpenAI 兼容接口', protocol: 'openai', keyRequired: false,
    baseUrl: '', defaultModel: '', models: [],
    note: '填写兼容 /chat/completions 的服务地址；密钥可留空。',
  },
]);

const OPENAI_COMPATIBLE = new Set(['deepseek', 'openai', 'qwen', 'moonshot', 'zhipu', 'siliconflow', 'ollama', 'custom']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class ModelError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
    this.status = status;
  }
}

export function presetFor(provider) {
  const id = String(provider || '').trim().toLowerCase();
  return PROVIDER_PRESETS.find(item => item.id === id) || null;
}

export function providerLabel(provider) {
  return presetFor(provider)?.label || '自定义模型服务';
}

function localHost(hostname) {
  return LOCAL_HOSTS.has(String(hostname || '').toLowerCase());
}

function checkBaseUrl(raw, provider) {
  let url;
  try { url = new URL(String(raw || '')); }
  catch { throw new ModelError('invalid_configuration', '模型服务地址格式不正确。', 503); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ModelError('invalid_configuration', '模型服务地址必须是不含凭据、参数和锚点的 HTTP(S) 地址。', 503);
  }
  if (url.protocol === 'http:' && !localHost(url.hostname)) {
    throw new ModelError('invalid_configuration', '远程模型服务必须使用 HTTPS；仅本机 Ollama 等地址允许 HTTP。', 503);
  }
  if (!url.hostname) throw new ModelError('invalid_configuration', '模型服务地址缺少主机名。', 503);
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url;
}

function endpointFor(settings) {
  const url = checkBaseUrl(settings.baseUrl, settings.provider);
  const base = url.href.replace(/\/+$/, '');
  if (settings.protocol === 'anthropic') return base.endsWith('/messages') ? base : base + '/messages';
  if (settings.protocol === 'google') {
    const root = base.replace(/\/models\/[^/]+(?::generateContent)?$/, '');
    return root + '/models/' + encodeURIComponent(settings.model) + ':generateContent';
  }
  return base.endsWith('/chat/completions') ? base : base + '/chat/completions';
}

/**
 * Resolve model settings from environment-style values. New names win over the
 * historical DEEPSEEK_* keys so existing deployments keep working unchanged.
 */
export function resolveModelSettings(env = {}) {
  const provider = String(env.LLM_PROVIDER || 'deepseek').trim().toLowerCase() || 'deepseek';
  const preset = presetFor(provider);
  const protocol = String(env.LLM_PROTOCOL || preset?.protocol || 'openai').trim().toLowerCase();
  if (!['openai', 'anthropic', 'google'].includes(protocol)) {
    throw new ModelError('invalid_configuration', '模型协议只能是 openai、anthropic 或 google。', 503);
  }
  if (!preset && !OPENAI_COMPATIBLE.has(provider)) {
    throw new ModelError('invalid_configuration', '未知的模型供应商。', 503);
  }
  const key = String(env.LLM_API_KEY || env.DEEPSEEK_API_KEY || '').trim();
  const baseUrl = String(env.LLM_BASE_URL || env.DEEPSEEK_BASE_URL || preset?.baseUrl || '').trim();
  const model = String(env.LLM_MODEL || preset?.defaultModel || '').trim();
  if (!baseUrl) throw new ModelError('invalid_configuration', '请填写模型服务地址。', 503);
  if (!model) throw new ModelError('invalid_configuration', '请填写模型名称。', 503);
  const label = preset?.label || providerLabel(provider);
  const settings = {
    provider, protocol, label, key, model, baseUrl,
    configured: Boolean(key) || preset?.keyRequired === false,
  };
  settings.endpoint = endpointFor(settings);
  return settings;
}

export function maskSecret(value) {
  const text = String(value || '');
  if (!text) return '';
  if (text.length <= 8) return '••••';
  return text.slice(0, 4) + '••••' + text.slice(-4);
}

function authHeaders(settings) {
  const headers = { 'content-type': 'application/json' };
  if (settings.protocol === 'anthropic') {
    if (settings.key) headers['x-api-key'] = settings.key;
    headers['anthropic-version'] = '2023-06-01';
  } else if (settings.protocol === 'google') {
    if (settings.key) headers['x-goog-api-key'] = settings.key;
  } else if (settings.key) {
    headers.authorization = 'Bearer ' + settings.key;
  }
  return headers;
}

function splitSystem(messages) {
  const system = messages.filter(item => item.role === 'system').map(item => String(item.content || '')).join('\n\n');
  const rest = messages.filter(item => item.role !== 'system').map(item => ({ role: item.role === 'assistant' ? 'assistant' : 'user', content: String(item.content || '') }));
  return { system, rest };
}

function requestBody(settings, messages, { json, maxTokens, temperature }) {
  if (settings.protocol === 'anthropic') {
    const { system, rest } = splitSystem(messages);
    return {
      model: settings.model,
      max_tokens: maxTokens,
      temperature,
      ...(system ? { system } : {}),
      messages: rest,
    };
  }
  if (settings.protocol === 'google') {
    const { system, rest } = splitSystem(messages);
    return {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: rest.map(item => ({ role: item.role === 'assistant' ? 'model' : 'user', parts: [{ text: item.content }] })),
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...(json ? { responseMimeType: 'application/json' } : {}),
      },
    };
  }
  return {
    model: settings.model,
    messages,
    stream: false,
    max_tokens: maxTokens,
    ...(temperature == null ? {} : { temperature }),
    ...(json ? { response_format: { type: 'json_object' } } : {}),
    ...(settings.provider === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
  };
}

function readContent(settings, payload) {
  if (settings.protocol === 'anthropic') {
    const blocks = Array.isArray(payload?.content) ? payload.content : [];
    const text = blocks.filter(item => item?.type === 'text' && typeof item.text === 'string').map(item => item.text).join('');
    const reason = String(payload?.stop_reason || '');
    const incomplete = reason === 'max_tokens';
    return { content: text, incomplete, reason };
  }
  if (settings.protocol === 'google') {
    const candidate = payload?.candidates?.[0];
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const text = parts.filter(item => typeof item?.text === 'string').map(item => item.text).join('');
    const reason = String(candidate?.finishReason || '');
    return { content: text, incomplete: reason === 'MAX_TOKENS', reason };
  }
  const choice = payload?.choices?.[0];
  let content = choice?.message?.content;
  if (Array.isArray(content)) content = content.map(item => typeof item === 'string' ? item : item?.text || '').join('');
  const reason = String(choice?.finish_reason || '');
  return { content: typeof content === 'string' ? content : '', incomplete: reason === 'length', reason };
}

function httpError(settings, status) {
  if (status === 401 || status === 403) return new ModelError('model_credentials', settings.label + ' 密钥不可用，请检查模型接入配置。', 503);
  if (status === 402) return new ModelError('model_balance', settings.label + ' 账户余额不足，请联系管理员。', 503);
  if (status === 429) return new ModelError('model_rate_limit', settings.label + ' 请求过于频繁，请稍后重试。', 429);
  if (status === 404) return new ModelError('model_not_found', settings.label + ' 找不到该模型或接口地址，请检查模型名称与地址。', 502);
  if (status === 400 || status === 422) return new ModelError('model_error', settings.label + ' 拒绝了本次请求，请检查模型名称与参数。', 502);
  return new ModelError('model_error', settings.label + ' 暂未完成回答，请稍后重试。', 502);
}

/**
 * Send one non-streaming chat request. Returns the assistant text plus provider
 * metadata. The caller is responsible for parsing a JSON payload.
 */
export async function completeChat({ settings, messages, maxTokens = 2200, temperature = 0.2, json = false, timeoutMs = 55000, fetchImpl = fetch } = {}) {
  if (!settings || typeof settings !== 'object') throw new ModelError('invalid_configuration', '模型配置缺失。', 503);
  if (!Array.isArray(messages) || !messages.length) throw new ModelError('invalid_input', '模型消息不能为空。', 400);
  const started = Date.now();
  const deadline = started + Math.max(1000, Number(timeoutMs) || 55000);
  let allowJson = Boolean(json);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await fetchImpl(settings.endpoint, {
        method: 'POST',
        headers: authHeaders(settings),
        body: JSON.stringify(requestBody(settings, messages, { json: allowJson, maxTokens, temperature })),
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        redirect: 'manual',
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new ModelError('model_timeout', settings.label + ' 回答超时，请稍后重试或缩小问题范围。', 504);
      }
      throw new ModelError('model_unreachable', '暂时无法连接 ' + settings.label + '，请检查网络与模型地址。', 502);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ModelError('model_redirect', '模型服务地址发生重定向，请联系管理员检查配置。', 502);
    }
    if (!response.ok) {
      // Some compatible gateways reject response_format. Retry once without it,
      // then let the caller's JSON parser report a useful format error.
      if (response.status === 400 && allowJson) {
        await response.body?.cancel();
        allowJson = false;
        lastError = httpError(settings, response.status);
        continue;
      }
      await response.body?.cancel().catch(() => {});
      throw httpError(settings, response.status);
    }
    let payload;
    try { payload = await response.json(); }
    catch { throw new ModelError('invalid_model_output', '模型服务返回格式异常，请重试。', 502); }
    const parsed = readContent(settings, payload);
    if (parsed.incomplete) throw new ModelError('incomplete_model_output', '模型回答未完整生成，请缩小问题范围后重试。', 502);
    if (!parsed.content.trim()) throw new ModelError('incomplete_model_output', '模型未返回可用内容，请重试。', 502);
    return {
      content: parsed.content,
      finishReason: parsed.reason,
      provider: settings.provider,
      label: settings.label,
      model: settings.model,
      latencyMs: Date.now() - started,
      usage: payload?.usage || null,
    };
  }
  throw lastError || new ModelError('model_error', settings.label + ' 暂未完成回答，请稍后重试。', 502);
}

export function parseJsonContent(content) {
  const text = String(content || '').trim().replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(text); }
  catch { throw new ModelError('invalid_model_output', '模型回答格式异常，请重试。', 502); }
}
