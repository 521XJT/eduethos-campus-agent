import http from 'node:http';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCourseSystemPrompt, createApi } from '../worker/api.mjs';
import { createRetriever } from '../worker/retrieval.mjs';
import { openStore } from './store.mjs';
import { createAccountApi } from './accounts-api.mjs';
import { createCourseApi } from './course-api.mjs';
import { createAssignmentApi } from './assignment-api.mjs';
import { createModelConfig } from './model-config.mjs';
import { createModelApi } from './model-api.mjs';
import { createTeachingApi } from './teaching-agent.mjs';
import { createBriefingApi } from './briefing.mjs';
import { demoDataEnabled, seedDemoData } from './demo-data.mjs';

const root = new URL('../', import.meta.url);
const files = ['index.html', 'styles.css', 'app.js', 'data.js', 'analytics.js', 'achievement.js', 'report.js', 'vendor/alpine.min.js'];
const responseHeaders = {
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
};
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...responseHeaders, 'content-type': 'application/json; charset=utf-8' } });
}

export const BUILTIN_COURSE_ID = 'course-open-source-practice';
const DEMO_CLASS_NAME = '开源协作演示班';
const DEMO_DEFAULT_PASSWORD = 'Demo12345678';
const DEMO_ACCOUNT_SPECS = [
  { username: 'demo_admin', displayName: '演示管理员', role: 'admin' },
  { username: 'demo_teacher', displayName: '演示教师', role: 'teacher' },
  { username: 'demo_student', displayName: '演示学生', role: 'student' },
];

function demoLoginEnabled(env) {
  return ['1', 'true', 'yes', 'on'].includes(String(env.DEMO_LOGIN_ENABLED || '').trim().toLowerCase());
}

function seedDemoAccounts(store, env) {
  if (!demoLoginEnabled(env)) return { enabled: false, accounts: [], password: '' };
  const password = String(env.DEMO_LOGIN_PASSWORD || DEMO_DEFAULT_PASSWORD).slice(0, 128);
  const accounts = [];
  for (const spec of DEMO_ACCOUNT_SPECS) {
    let user = store.getUserByUsername(spec.username);
    if (!user) {
      const salt = randomBytes(16);
      const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      user = store.createUser({
        id: randomUUID(), username: spec.username, displayName: spec.displayName, role: spec.role,
        passwordSalt: salt.toString('base64url'), passwordHash: hash.toString('base64url'),
      });
    }
    if (user.role !== spec.role) {
      console.warn('Demo account role mismatch, skipped:', spec.username);
      continue;
    }
    accounts.push({ username: user.username, displayName: user.displayName, role: user.role });
  }
  let classroom = store.overview().classes.find(item => item.name === DEMO_CLASS_NAME);
  if (!classroom) classroom = store.createClass({ id: randomUUID(), name: DEMO_CLASS_NAME });
  for (const account of accounts) {
    if (account.role === 'admin') continue;
    const user = store.getUserByUsername(account.username);
    if (user) store.setMembership({ classId: classroom.id, userId: user.id });
  }
  console.log('Demo accounts ready:', accounts.map(item => item.username).join(', '));
  return { enabled: true, accounts, password };
}
// 完全合成的演示课程画像与考核设置，不对应任何真实高校课程。
const builtinObjectives = [
  { id: 'os-obj-1', code: '目标1', description: '能理解开源协作的基本流程，并区分常见开源许可证的使用条件。', weight: 0.4 },
  { id: 'os-obj-2', code: '目标2', description: '能提交清晰、范围明确的变更，并用可复核的证据参与代码评审。', weight: 0.35 },
  { id: 'os-obj-3', code: '目标3', description: '能为小型开源项目编写基本测试与使用文档。', weight: 0.25 },
];
const builtinAssessments = [
  { id: 'os-as-1', name: '协作实践记录', kind: 'homework', maxScore: 100, objectives: [{ code: '目标1', weight: 0.5 }, { code: '目标2', weight: 0.2 }, { code: '目标3', weight: 0.3 }] },
  { id: 'os-as-2', name: '开源项目实践', kind: 'lab', maxScore: 100, objectives: [{ code: '目标1', weight: 0.2 }, { code: '目标2', weight: 0.45 }, { code: '目标3', weight: 0.35 }] },
];

function seedBuiltinCourse(store, documents) {
  const owner = store.overview().users.find(user => user.role === 'teacher') || store.overview().users.find(user => user.role === 'admin');
  if (!owner) return null;
  const matrix = [];
  for (const assessment of builtinAssessments) for (const row of assessment.objectives) {
    const objective = builtinObjectives.find(item => item.code === row.code);
    matrix.push({ assessmentId: assessment.id, objectiveId: objective.id, weight: row.weight });
  }
  return store.ensureBuiltinCourse({
    id: BUILTIN_COURSE_ID, ownerId: owner.id, title: '开源软件协作实践', subject: '计算机类实践课程（合成演示）',
    description: '完全虚构的入门演示课程：围绕版本控制、Issue、代码评审、许可证、测试与文档，展示课程智能体的资料检索与教学辅助流程。',
    profile: {
      persona: '你是「开源软件协作实践」合成演示课程的助教，面向正在学习开源协作的学生。先直接回答问题，再解释原因、步骤或限制。',
      scope: '版本控制、Issue 与任务拆解、代码评审、开源许可证、测试、文档与持续集成等一般性入门内容。超出课程范围的问题只作简短说明。',
      valueOrientation: '强调署名、许可证合规、尊重协作者与不泄露他人隐私；只依据引用资料表述，不编造事实、授权或项目成果。',
      objectives: builtinObjectives.map(item => ({ code: item.code, description: item.description, weight: item.weight })),
    },
    documents: documents.map(doc => ({ id: doc.id, title: doc.title, section: doc.locator || doc.section || '', text: doc.text })),
    objectives: builtinObjectives.map(item => ({ ...item })),
    assessments: builtinAssessments.map(item => ({ id: item.id, name: item.name, kind: item.kind, maxScore: item.maxScore })),
    matrix,
  });
}

function makeCourseContexts(store) {
  const cache = new Map();
  return function contextFor(course) {
    const key = String(course.updatedAt);
    const cached = cache.get(course.id);
    if (cached && cached.key === key) return cached.value;
    const chunks = store.courseContent(course.id).map(row => ({
      id: row.id, title: row.title, section: row.section || '', locator: row.section || '',
      text: row.text, sourceId: course.id, sourceFile: '',
    }));
    const value = { retriever: createRetriever(chunks), systemPrompt: buildCourseSystemPrompt(course), title: course.title, knowledgeCount: chunks.length,
      valueOrientation: typeof course.profile?.valueOrientation === 'string' ? course.profile.valueOrientation : '' };
    cache.set(course.id, { key, value });
    if (cache.size > 50) cache.delete(cache.keys().next().value);
    return value;
  };
}

export async function createServer({ env = process.env, fetchImpl, store: suppliedStore } = {}) {
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://127.0.0.1:8767').origin;
  if (!/^https?:\/\//.test(origin) || (env.NODE_ENV === 'production' && !env.PUBLIC_ORIGIN)) throw new Error('PUBLIC_ORIGIN is required in production.');
  const databasePath = resolve(env.DATABASE_PATH || fileURLToPath(new URL('runtime/eduethos.sqlite', root)));
  if (!suppliedStore) await mkdir(dirname(databasePath), { recursive: true, mode: 0o700 });
  const store = suppliedStore || openStore(databasePath);
  const modelConfigPath = resolve(env.MODEL_CONFIG_PATH || resolve(dirname(databasePath), 'model.json'));
  const modelConfig = await createModelConfig({ filePath: modelConfigPath, env, ...(fetchImpl ? { fetchImpl } : {}) });
  const documents = JSON.parse(await readFile(new URL('worker/documents.json', root), 'utf8'));
  const demo = seedDemoAccounts(store, env);
  const seeded = seedBuiltinCourse(store, documents);
  if (seeded) {
    const teachers = store.overview().users.filter(user => user.role === 'teacher');
    const builtin = store.getCourse(BUILTIN_COURSE_ID);
    const owner = builtin ? store.overview().users.find(user => user.id === builtin.ownerId) : null;
    if (builtin && teachers.length && owner?.role !== 'teacher') store.setCourseOwner(builtin.id, teachers[0].id);
    console.log('Builtin course ready:', seeded.id);
  }
  const demoData = seedDemoData(store, {
    enabled: demoDataEnabled(env),
    password: demo?.password || env.DEMO_LOGIN_PASSWORD || 'Demo12345678',
    builtinDocuments: documents,
  });
  const contextFor = makeCourseContexts(store);
  const identities = new WeakMap();
  const model = createApi({ retriever: createRetriever(documents), knowledgeCount: documents.length,
    ...(fetchImpl ? { fetchImpl } : {}), resolveIdentity: request => identities.get(request) || null });
  // Explicit allowlist: only model credentials reach the chat handler. LOCAL_PREVIEW,
  // platform headers, and shared demo secrets must never authorize a standalone request.
  function modelEnv() {
    const value = modelConfig.toEnv();
    return Object.fromEntries(['LLM_PROVIDER', 'LLM_PROTOCOL', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM_API_KEY',
      'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL'].map(key => [key, value[key] || '']));
  }
  const accountApi = createAccountApi({ store, origin, chat: async (request, user) => {
    identities.set(request, user.id);
    try {
      let courseId = '';
      try { const payload = await request.clone().json(); courseId = typeof payload?.courseId === 'string' ? payload.courseId : ''; } catch { courseId = ''; }
      let courseContext;
      if (courseId) {
        const course = store.getCourse(courseId);
        if (!course || !store.courseAccess(course, user)) return json({ error: '无权访问该课程。', code: 'forbidden' }, 403);
        courseContext = contextFor(course);
      }
      const response = await model(request, { ...modelEnv(), ...(courseContext ? { COURSE_CONTEXT: courseContext } : {}) });
      response.headers.set('x-eduethos-user-id', user.id);
      return response;
    } finally { identities.delete(request); }
  } });
  const courseApi = createCourseApi({ store, origin, env, modelConfig, ...(fetchImpl ? { fetchImpl } : {}) });
  const assignmentApi = createAssignmentApi({ store, origin, env, modelConfig, ...(fetchImpl ? { fetchImpl } : {}) });
  const modelApi = createModelApi({ config: modelConfig, origin, resolveUser: request => accountApi.resolveUser(request) });
  const teachingApi = createTeachingApi({ store, origin, resolveUser: request => accountApi.resolveUser(request), modelConfig, ...(fetchImpl ? { fetchImpl } : {}) });
  const briefingApi = createBriefingApi({ store, origin, resolveUser: request => accountApi.resolveUser(request), modelConfig });
  const assets = new Map();
  for (const name of files) {
    let text = await readFile(new URL('dist/' + name, root), 'utf8');
    if (name === 'index.html') text = text.replace('<head>', "<head>\n  <script>window.EDUETHOS_ACCOUNT_MODE='isolated';</script>");
    const type = name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript';
    assets.set('/' + name, { text, type: type + '; charset=utf-8' });
  }
  assets.set('/', assets.get('/index.html'));

  const server = http.createServer(async (req, res) => {
    try {
      const path = new URL(req.url, origin);
      // The configured external origin is authoritative; forwarded headers cannot
      // make a request same-origin or switch cookie security on their own.
      if (path.origin !== origin) { res.writeHead(400); res.end(); return; }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      for (const name of ['oai-authenticated-user-id', 'oai-authenticated-user-email', 'cf-connecting-ip', 'x-forwarded-for', 'x-forwarded-proto']) headers.delete(name);
      // Trusted Caddy connects only over loopback; never trust this header from a
      // direct network peer. The service itself binds loopback by default.
      const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
      headers.set('x-client-ip', env.TRUST_PROXY === 'loopback' && loopback
        ? String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim()
        : req.socket.remoteAddress || 'unknown');
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) { res.writeHead(413, responseHeaders); res.end('Payload too large'); return; }
        chunks.push(chunk);
      }
      const request = new Request(path, { method: req.method, headers,
        ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}) });
      let response;
      if (path.pathname === '/api/health') {
        if (req.method !== 'GET') response = json({ error: '方法不支持。' }, 405);
        else {
          const user = await accountApi.resolveUser(request);
          const modelState = modelConfig.describe();
          response = json({ accountMode: 'isolated', user, configured: modelState.configured,
            model: modelState.model, protocol: modelState.protocol, modelSource: modelState.source,
            modelError: modelState.error || undefined, knowledgeCount: documents.length,
            courseCount: user ? store.listCourses(user).length : 0,
            requiresSignIn: !user, demoLoginEnabled: demo.enabled,
            demoAccounts: demo.enabled ? demo.accounts : [], demoPassword: demo.enabled ? demo.password : '',
            provider: modelState.label });
        }
      } else if (path.pathname.startsWith('/api/admin/model')) response = await modelApi(request);
      else if (path.pathname.startsWith('/api/briefing')) response = await briefingApi(request);
      else if (path.pathname.startsWith('/api/teaching')) response = await teachingApi(request);
      else if (path.pathname.startsWith('/api/courses')) response = await courseApi(request);
      else if (path.pathname.startsWith('/api/assignments') || path.pathname.startsWith('/api/notifications')) response = await assignmentApi(request);
      else if (path.pathname.startsWith('/api/')) response = await accountApi(request);
      else {
        const asset = assets.get(path.pathname);
        response = asset && ['GET', 'HEAD'].includes(req.method)
          ? new Response(req.method === 'HEAD' ? null : asset.text, { headers: { 'content-type': asset.type } })
          : new Response('Not found', { status: 404 });
      }
      for (const [key, value] of Object.entries(responseHeaders)) response.headers.set(key, value);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error('Request failed:', error?.code || error?.name || 'Error');
      if (!res.headersSent) res.writeHead(500, { ...responseHeaders, 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: '服务暂不可用，请稍后重试。', code: 'internal_error' }));
    }
  });
  server.requestTimeout = 70000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  return { server, store, close: async () => {
    await new Promise(resolveClose => server.listening ? server.close(resolveClose) : resolveClose());
    if (!suppliedStore) store.close();
  } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  if (process.env.ENV_FILE) process.loadEnvFile(process.env.ENV_FILE);
  const app = await createServer();
  const port = Number(process.env.PORT || 8767);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  app.server.listen(port, process.env.HOST || '127.0.0.1', () => console.log('EduEthos accounts listening on ' + (process.env.HOST || '127.0.0.1') + ':' + port));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await app.close(); process.exit(0); });
}
