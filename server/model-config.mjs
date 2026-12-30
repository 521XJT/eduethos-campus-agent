import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  ModelError, PROVIDER_PRESETS, completeChat, maskSecret, presetFor,
  providerLabel, resolveModelSettings,
} from '../worker/model-client.mjs';

const VERSION = 1;

function clean(value, max = 500) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function publicPresets() {
  return PROVIDER_PRESETS.map(item => ({
    id: item.id, label: item.label, protocol: item.protocol, baseUrl: item.baseUrl,
    defaultModel: item.defaultModel, models: item.models.slice(), keyRequired: item.keyRequired, note: item.note,
  }));
}

function envConfig(env) {
  return {
    provider: clean(env.LLM_PROVIDER || 'deepseek', 40).toLowerCase() || 'deepseek',
    protocol: clean(env.LLM_PROTOCOL, 20).toLowerCase(),
    model: clean(env.LLM_MODEL, 120),
    baseUrl: clean(env.LLM_BASE_URL || env.DEEPSEEK_BASE_URL, 500),
    apiKey: clean(env.LLM_API_KEY || env.DEEPSEEK_API_KEY, 500),
    updatedAt: '',
  };
}

function normalizeFileConfig(value) {
  if (!value || typeof value !== 'object' || value.version !== VERSION) return null;
  const provider = clean(value.provider, 40).toLowerCase();
  if (!provider || (!presetFor(provider) && provider !== 'custom')) return null;
  return {
    provider,
    protocol: clean(value.protocol, 20).toLowerCase(),
    model: clean(value.model, 120),
    baseUrl: clean(value.baseUrl, 500),
    apiKey: clean(value.apiKey, 500),
    updatedAt: clean(value.updatedAt, 40),
  };
}

export async function createModelConfig({ filePath, env = {}, fetchImpl = fetch } = {}) {
  if (!filePath) throw new TypeError('A model configuration file path is required.');
  const fromEnv = envConfig(env);
  let stored = null;
  try {
    stored = normalizeFileConfig(JSON.parse(await readFile(filePath, 'utf8')));
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn('Model configuration ignored:', error?.code || error?.name || 'invalid');
  }

  function current() {
    return stored ? { ...stored } : { ...fromEnv, updatedAt: '' };
  }

  function toEnv() {
    const value = current();
    // Do not let a stale DEEPSEEK_API_KEY leak into a different provider.
    return {
      ...env,
      LLM_PROVIDER: value.provider,
      LLM_PROTOCOL: value.protocol || presetFor(value.provider)?.protocol || 'openai',
      LLM_MODEL: value.model || presetFor(value.provider)?.defaultModel || '',
      LLM_BASE_URL: value.baseUrl || presetFor(value.provider)?.baseUrl || '',
      LLM_API_KEY: value.apiKey || '',
      DEEPSEEK_API_KEY: '',
      DEEPSEEK_BASE_URL: '',
    };
  }

  function settings() {
    return resolveModelSettings(toEnv());
  }

  function describe() {
    const value = current();
    const preset = presetFor(value.provider);
    let resolved = null;
    let error = '';
    try { resolved = settings(); }
    catch (caught) { error = caught?.message || '模型配置不可用。'; }
    return {
      provider: value.provider,
      label: preset?.label || providerLabel(value.provider),
      protocol: value.protocol || preset?.protocol || 'openai',
      model: value.model || preset?.defaultModel || '',
      baseUrl: value.baseUrl || preset?.baseUrl || '',
      configured: Boolean(resolved?.configured),
      hasKey: Boolean(value.apiKey),
      keyMasked: maskSecret(value.apiKey),
      source: stored ? 'file' : 'env',
      updatedAt: value.updatedAt,
      error,
      presets: publicPresets(),
    };
  }

  async function save(input = {}) {
    const provider = clean(input.provider, 40).toLowerCase();
    if (!provider || (!presetFor(provider) && provider !== 'custom')) {
      throw new ModelError('invalid_provider', '请选择受支持的模型供应商。', 400);
    }
    const preset = presetFor(provider);
    const protocol = clean(input.protocol || preset?.protocol || 'openai', 20).toLowerCase();
    if (!['openai', 'anthropic', 'google'].includes(protocol)) {
      throw new ModelError('invalid_protocol', '模型协议不正确。', 400);
    }
    const model = clean(input.model, 120) || preset?.defaultModel || '';
    if (!model) throw new ModelError('invalid_model', '请填写模型名称。', 400);
    const baseUrl = clean(input.baseUrl, 500) || preset?.baseUrl || '';
    if (!baseUrl) throw new ModelError('invalid_base_url', '请填写模型服务地址。', 400);
    const had = current();
    const suppliedKey = typeof input.apiKey === 'string' && input.apiKey.trim();
    let apiKey = had.apiKey;
    if (input.clearKey === true) apiKey = '';
    else if (suppliedKey) apiKey = clean(input.apiKey, 500);
    // A switch without a new key must not carry the old provider's credential,
    // especially when the new provider is a local/keyless endpoint.
    if (provider !== had.provider && !suppliedKey) apiKey = '';
    // A key belongs to one provider. Never silently reuse the previous provider's
    // credential after a switch, otherwise a test can look successful for the wrong service.
    if (provider !== had.provider && !suppliedKey && input.clearKey !== true
      && had.apiKey && preset?.keyRequired !== false) {
      throw new ModelError('api_key_required', '切换供应商后请重新填写该供应商的 API Key。', 400);
    }
    if (preset?.keyRequired !== false && !apiKey) {
      throw new ModelError('api_key_required', '请填写该供应商的 API Key。', 400);
    }
    const next = {
      version: VERSION, provider, protocol, model, baseUrl, apiKey,
      updatedAt: new Date().toISOString(),
    };
    // Validate before writing so a typo cannot break chat for every user.
    const check = { ...next };
    const previous = stored;
    stored = check;
    try { settings(); }
    catch (error) { stored = previous; throw error; }
    stored = next;
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    const temp = filePath + '.' + process.pid + '.tmp';
    await writeFile(temp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    await chmod(temp, 0o600).catch(() => {});
    await rename(temp, filePath);
    return describe();
  }

  async function reset() {
    try { await unlink(filePath); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
    stored = null;
    return describe();
  }

  async function test(input = {}) {
    const value = current();
    const provider = clean(input.provider || value.provider, 40).toLowerCase();
    const preset = presetFor(provider);
    const suppliedKey = typeof input.apiKey === 'string' && input.apiKey.trim();
    const candidateKey = suppliedKey ? clean(input.apiKey, 500) : (provider === value.provider ? value.apiKey : '');
    const probe = {
      ...toEnv(),
      LLM_PROVIDER: provider,
      LLM_PROTOCOL: clean(input.protocol || value.protocol || preset?.protocol || 'openai', 20),
      LLM_MODEL: clean(input.model || value.model || preset?.defaultModel, 120),
      LLM_BASE_URL: clean(input.baseUrl || value.baseUrl || preset?.baseUrl, 500),
      LLM_API_KEY: candidateKey,
    };
    const started = Date.now();
    try {
      if (provider !== value.provider && !suppliedKey && value.apiKey && preset?.keyRequired !== false) {
        throw new ModelError('api_key_required', '切换供应商后请重新填写该供应商的 API Key。', 400);
      }
      if (preset?.keyRequired !== false && !candidateKey) {
        throw new ModelError('api_key_required', '请填写该供应商的 API Key。', 400);
      }
      const config = resolveModelSettings(probe);
      const result = await completeChat({
        settings: config,
        messages: [
          { role: 'system', content: '你是连接测试助手。' },
          { role: 'user', content: '请只回复四个字：连接成功。' },
        ],
        maxTokens: 32,
        temperature: 0,
        timeoutMs: 20000,
        fetchImpl,
      });
      return {
        ok: true, provider: config.provider, label: config.label, model: config.model,
        latencyMs: Date.now() - started, reply: result.content.slice(0, 160),
      };
    } catch (error) {
      return {
        ok: false, provider, label: preset?.label || providerLabel(provider),
        latencyMs: Date.now() - started,
        code: error?.code || 'model_error',
        error: error?.message || '连接测试失败。',
      };
    }
  }

  return { filePath, describe, save, reset, test, settings, toEnv, current: () => current() };
}
