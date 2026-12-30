import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server/index.mjs';
import { createRetriever } from '../worker/retrieval.mjs';
import { createApi } from '../worker/api.mjs';
import vm from 'node:vm';

const COURSE_ID = 'course-open-source-practice';
const jsonHeaders = { 'content-type': 'application/json', origin: 'http://127.0.0.1' };

async function login(base, origin, username, password = 'Demo12345678', extra = {}) {
  const response = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json', origin, ...extra },
    body: JSON.stringify({ username, password }),
  });
  const body = await response.json();
  const setCookie = response.headers.get('set-cookie') || '';
  return { response, body, setCookie, cookie: setCookie.split(';')[0] };
}

test('服务端端到端：认证、课程权限、合成数据、检索问答与重启幂等', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'eduethos-e2e-'));
  const port = 18700 + Math.floor(Math.random() * 1000);
  const origin = 'http://127.0.0.1:' + port;
  const env = {
    PUBLIC_ORIGIN: origin,
    DATABASE_PATH: join(dir, 'eduethos.sqlite'),
    MODEL_CONFIG_PATH: join(dir, 'model.json'),
    DEMO_LOGIN_ENABLED: 'true', DEMO_DATA_ENABLED: 'true',
  };
  let app;
  const base = origin;
  async function start() {
    app = await createServer({ env });
    await new Promise((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(port, '127.0.0.1', resolve);
    });
  }
  try {
    await start();
    await t.test('静态白名单、健康检查与初始未登录状态', async () => {
      const home = await fetch(base + '/');
      assert.equal(home.status, 200);
      const html = await home.text();
      assert.match(html, /开源软件协作实践/);
      assert.match(html, /EDUETHOS_ACCOUNT_MODE='isolated'/);
      const denied = await fetch(base + '/server/index.mjs');
      assert.equal(denied.status, 404);
      const health = await (await fetch(base + '/api/health')).json();
      assert.equal(health.accountMode, 'isolated');
      assert.equal(health.requiresSignIn, true);
      assert.equal(health.configured, false);
      assert.equal(health.knowledgeCount, 6);
      assert.equal(health.demoLoginEnabled, true);
      assert.deepEqual(health.demoAccounts.map(a => a.username), ['demo_admin', 'demo_teacher', 'demo_student']);
      assert.equal((await fetch(base + '/api/courses')).status, 401);
    });

    let student;
    await t.test('登录来源校验、会话 Cookie 与合成课程读取', async () => {
      const badOrigin = await login(base, origin, 'demo_student', 'Demo12345678', { origin: 'https://evil.invalid' });
      assert.equal(badOrigin.response.status, 403);
      assert.equal(badOrigin.body.code, 'cross_origin');
      const wrong = await login(base, origin, 'demo_student', 'wrong-password-123');
      assert.equal(wrong.response.status, 401);
      student = await login(base, origin, 'demo_student');
      assert.equal(student.response.status, 200);
      assert.equal(student.body.user.username, 'demo_student');
      assert.match(student.setCookie, /HttpOnly/);
      assert.match(student.setCookie, /SameSite=Strict/);
      const session = await (await fetch(base + '/api/auth/session', { headers: { cookie: student.cookie } })).json();
      assert.equal(session.user.username, 'demo_student');
      const list = await (await fetch(base + '/api/courses', { headers: { cookie: student.cookie } })).json();
      const builtin = list.courses.find(course => course.id === COURSE_ID);
      assert.ok(builtin);
      assert.equal(builtin.title, '开源软件协作实践');
      assert.match(builtin.description, /虚构|合成/);
      const detailRes = await fetch(base + '/api/courses/' + COURSE_ID, { headers: { cookie: student.cookie } });
      assert.equal(detailRes.status, 200);
      const detail = await detailRes.json();
      assert.equal(detail.canEdit, false);
      assert.equal(detail.documents.length, 6);
      assert.equal(detail.objectives.length, 3);
      assert.equal(detail.assessments.length, 2);
      assert.equal(detail.scores, undefined);
      assert.equal(detail.students, undefined);
      assert.ok(detail.documents.every(doc => doc.id.startsWith('demo-doc-')));
    });

    await t.test('未配置模型时的认证聊天与检索证据', async () => {
      const unauth = await fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ question: '开源许可证需要保留哪些信息？' }) });
      assert.equal(unauth.status, 401);
      const headers = { 'content-type': 'application/json', origin, cookie: student.cookie, 'x-expected-user-id': student.body.user.id };
      const mismatch = await fetch(base + '/api/chat', { method: 'POST', headers: { ...headers, 'x-expected-user-id': 'someone-else' }, body: JSON.stringify({ question: '开源许可证需要保留哪些信息？', courseId: COURSE_ID }) });
      assert.equal(mismatch.status, 409);
      assert.equal((await mismatch.json()).code, 'identity_mismatch');
      const res = await fetch(base + '/api/chat', { method: 'POST', headers, body: JSON.stringify({ question: '开源许可证需要保留哪些信息？', courseId: COURSE_ID }) });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-eduethos-user-id'), student.body.user.id);
      const payload = await res.json();
      assert.equal(payload.answer.mode, 'retrieval');
      assert.equal(payload.answer.label, '文档检索 · 模型未配置');
      assert.equal(payload.answer.supported, true);
      assert.ok(payload.answer.sourceIds.includes('demo-doc-05'));
      assert.ok(payload.sources.some(source => source.id === 'demo-doc-05' && /Apache-2\.0/.test(source.text)));
      assert.ok(payload.answer.paragraphs.join(' ').includes('开源许可证'));
    });

    let teacher;
    let teacherDetail;
    await t.test('教师权限、合成班级与初始 7 条成绩', async () => {
      teacher = await login(base, origin, 'demo_teacher');
      assert.equal(teacher.response.status, 200);
      const res = await fetch(base + '/api/courses/' + COURSE_ID, { headers: { cookie: teacher.cookie } });
      assert.equal(res.status, 200);
      teacherDetail = await res.json();
      assert.equal(teacherDetail.canEdit, true);
      assert.equal(teacherDetail.students.length, 4);
      assert.deepEqual(teacherDetail.students.map(s => s.username).sort(), ['demo_peer_1', 'demo_peer_2', 'demo_peer_3', 'demo_student']);
      assert.ok(teacherDetail.students.every(s => /^合成学生/.test(s.displayName) || s.displayName === '演示学生'));
      assert.equal(teacherDetail.scores.length, 7);
      const demoRow = teacherDetail.scores.find(row => row.userId === student.body.user.id && row.assessmentId === 'os-as-1');
      assert.equal(demoRow.score, 86);
      const putForbidden = await fetch(base + '/api/courses/' + COURSE_ID + '/scores', {
        method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: student.cookie }, body: JSON.stringify({ scores: [] }),
      });
      assert.equal(putForbidden.status, 403);
      assert.equal((await putForbidden.json()).code, 'forbidden');
    });

    await t.test('教师无模型课程草案回退与新建课程', async () => {
      const headers = { 'content-type': 'application/json', origin, cookie: teacher.cookie, 'x-expected-user-id': teacher.body.user.id };
      const draftRes = await fetch(base + '/api/courses/draft', { method: 'POST', headers, body: JSON.stringify({ title: '合成测试课程', subject: '演示', description: '仅用于自动化验证的合成课程' }) });
      assert.equal(draftRes.status, 200);
      const draftPayload = await draftRes.json();
      assert.equal(draftPayload.fallback, true);
      assert.equal(draftPayload.draft.title, '合成测试课程');
      assert.equal(draftPayload.draft.objectives.length, 4);
      const createRes = await fetch(base + '/api/courses', { method: 'POST', headers, body: JSON.stringify({
        title: '合成测试课程', subject: '测试', description: '自动化测试创建的合成课程',
        objectives: [{ code: '目标1', description: '理解合成演示', weight: 0.5 }, { code: '目标2', description: '完成合成练习', weight: 0.5 }],
        assessments: [{ name: '合成作业', kind: 'homework', maxScore: 100, objectives: [{ code: '目标1', weight: 0.4 }, { code: '目标2', weight: 0.6 }] }],
        documents: [{ title: '合成测试资料', section: '测试', text: '这是一条完全合成的测试资料，用于验证教师创建课程、保存资料与读取课程的流程。' }],
      }) });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      assert.equal(created.course.title, '合成测试课程');
      assert.equal(created.documents.length, 1);
      assert.equal(created.objectives.length, 2);
      assert.equal(created.assessments.length, 1);
    });

    await t.test('重启后不重复播种且保留教师已修改的合成成绩', async () => {
      const target = teacherDetail.scores.find(row => row.userId === student.body.user.id && row.assessmentId === 'os-as-1');
      const put = await fetch(base + '/api/courses/' + COURSE_ID + '/scores', {
        method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: teacher.cookie, 'x-expected-user-id': teacher.body.user.id },
        body: JSON.stringify({ scores: [{ assessmentId: 'os-as-1', userId: target.userId, score: 88 }] }),
      });
      assert.equal(put.status, 200);
      await app.close();
      app = null;
      await start();
      const again = await login(base, origin, 'demo_teacher');
      const detail = await (await fetch(base + '/api/courses/' + COURSE_ID, { headers: { cookie: again.cookie } })).json();
      assert.equal(detail.students.length, 4);
      assert.equal(detail.scores.length, 7);
      const modified = detail.scores.find(row => row.userId === target.userId && row.assessmentId === 'os-as-1');
      assert.equal(modified.score, 88);
      const list = await (await fetch(base + '/api/courses', { headers: { cookie: again.cookie } })).json();
      assert.equal(list.courses.length, 2);
    });
  } finally {
    if (app) await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('检索模块对合成资料的主题排序与通用中文查询', () => {
  const documents = JSON.parse(readFileSync(new URL('../worker/documents.json', import.meta.url), 'utf8'));
  assert.equal(documents.length, 6);
  assert.ok(documents.every(doc => doc.synthetic === true && String(doc.sourceFile).startsWith('synthetic:')));
  const retriever = createRetriever(documents);
  const license = retriever.search('开源许可证需要保留哪些信息？', { limit: 6 });
  assert.equal(license[0].id, 'demo-doc-05');
  const testing = retriever.search('单元测试和集成测试有什么区别？', { limit: 6 });
  assert.ok(testing.slice(0, 2).some(doc => doc.id === 'demo-doc-06'));
  const unrelated = retriever.search('明天天气和股票行情如何？', { limit: 6 });
  assert.ok(unrelated.every(doc => doc.id !== 'demo-doc-05'));
});

test('worker API 模块可独立导入，保持无模型检索输出合同', async () => {
  const documents = JSON.parse(readFileSync(new URL('../worker/documents.json', import.meta.url), 'utf8'));
  const handle = createApi({ retriever: createRetriever(documents), knowledgeCount: documents.length });
  const request = new Request('http://127.0.0.1/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' }, body: JSON.stringify({ question: '开源许可证需要保留哪些信息？' }) });
  const response = await handle(request, {});
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.answer.mode, 'retrieval');
  assert.equal(payload.answer.label, '文档检索 · 模型未配置');
  assert.ok(payload.sources.some(source => source.id === 'demo-doc-05'));
});

test('前端离线合成回答：命中、引用快照、范围外与资料不可用', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../dist/data.js', import.meta.url), 'utf8'), sandbox);
  const { COURSE_DATA, answerQuestion } = sandbox.window;
  assert.equal(COURSE_DATA.synthetic, true);
  assert.equal(COURSE_DATA.chapters.length, 3);
  assert.equal(COURSE_DATA.docs.length, 6);
  assert.ok(COURSE_DATA.docs.every(doc => doc.id.startsWith('demo-doc-') && doc.enabled));
  const license = answerQuestion('开源许可证需要保留哪些信息？', {});
  assert.equal(license.supported, true);
  assert.deepEqual(Array.from(license.sourceIds), ['demo-doc-05']);
  assert.equal(license.label, '预置合成讲义回答');
  assert.ok(license.valueTitle.startsWith('课程思政 ·') && license.value.length > 0);
  const unrelated = answerQuestion('帮我写一篇论文', {});
  assert.equal(unrelated.supported, false);
  assert.equal(unrelated.sourceIds.length, 0);
  const removed = answerQuestion('开源许可证需要保留哪些信息？', { docs: COURSE_DATA.docs.filter(doc => doc.id !== 'demo-doc-05') });
  assert.equal(removed.supported, false);
  assert.equal(removed.label, '相关资料不可用');
  const follow = answerQuestion('那许可证呢', { lastTopic: 'license' });
  assert.equal(follow.topic, 'license');
  for (const chapter of COURSE_DATA.chapters) {
    for (const question of chapter.questions) {
      const answer = answerQuestion(question, {});
      assert.equal(answer.supported, true, '合成预置问题应可回答: ' + question);
    }
  }
});

test('前端统计模块对合成样本可构建报告', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../dist/analytics.js', import.meta.url), 'utf8'), sandbox);
  const analytics = sandbox.window.CourseAnalytics;
  const sessions = analytics.sampleSessions('2026-12-30T10:00:00.000Z');
  assert.equal(sessions.length, 36);
  assert.ok(sessions.every(session => session.synthetic === true && session.isSample === true));
  const report = analytics.build(sessions, { now: '2026-12-30T10:00:00.000Z', range: 'all' });
  assert.equal(report.total, 36);
  assert.equal(report.unresolvedCount, 0);
  const byId = Object.fromEntries(report.categories.map(category => [category.id, category.count]));
  assert.equal(byId.basics, 13);
  assert.equal(byId.review, 7);
  assert.equal(byId.release, 16);
  assert.equal(byId.other, 0);
  assert.ok(report.keywords.some(item => item.text === '开源许可证' && item.count > 0));
  const week = analytics.build(sessions, { now: '2026-12-30T10:00:00.000Z', range: '7' });
  assert.ok(week.total > 0 && week.total < 36);
});
