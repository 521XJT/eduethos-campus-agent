import { ModelError } from '../worker/model-client.mjs';

const MAX_BODY = 16 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function fail(status, code, message) {
  return json({ error: message, code }, status);
}

async function readJson(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new ModelError('json_required', '请使用 JSON 格式提交模型配置。', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY) {
      await reader.cancel();
      throw new ModelError('input_too_large', '请求内容过长。', 413);
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ModelError('invalid_json', '模型配置格式不正确。', 400); }
}

export function createModelApi({ config, resolveUser, origin } = {}) {
  if (!config || typeof config.describe !== 'function') throw new TypeError('A model configuration is required.');
  if (typeof resolveUser !== 'function') throw new TypeError('A user resolver is required.');
  const canonicalOrigin = new URL(origin).origin;

  async function admin(request) {
    if (request.method !== 'GET') {
      const requestOrigin = request.headers.get('origin');
      if ((requestOrigin && requestOrigin !== canonicalOrigin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        throw new ModelError('cross_origin', '请从管理页面提交模型配置。', 403);
      }
    }
    const user = await resolveUser(request);
    if (!user) throw new ModelError('sign_in_required', '请先登录管理员账号。', 401);
    const expected = request.headers.get('x-expected-user-id');
    if (expected && expected !== user.id) throw new ModelError('identity_mismatch', '账号已切换，请刷新页面后重试。', 409);
    if (user.role !== 'admin') throw new ModelError('forbidden', '只有管理员可以配置模型接入。', 403);
    return user;
  }

  return async function handle(request) {
    try {
      const path = new URL(request.url).pathname.replace(/\/+$/, '');
      const method = request.method.toUpperCase();
      await admin(request);
      if (path === '/api/admin/model' && method === 'GET') return json(config.describe());
      if (path === '/api/admin/model' && method === 'PUT') {
        const body = await readJson(request);
        return json(await config.save(body));
      }
      if (path === '/api/admin/model/test' && method === 'POST') {
        const body = await readJson(request);
        return json(await config.test(body));
      }
      if (path === '/api/admin/model/reset' && method === 'POST') {
        return json(await config.reset());
      }
      return fail(404, 'not_found', '接口不存在。');
    } catch (error) {
      if (error instanceof ModelError) return fail(error.status || 400, error.code, error.message);
      console.error('Model API failed:', error?.code || error?.name || 'Error');
      return fail(500, 'internal_error', '模型配置服务暂不可用，请稍后重试。');
    }
  };
}
