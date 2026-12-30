import { randomUUID } from 'node:crypto';
import { readSessionCookie } from './accounts-api.mjs';
import { ModelError, completeChat, parseJsonContent, resolveModelSettings } from '../worker/model-client.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const responseHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const KINDS = new Set(['homework', 'quiz', 'lab', 'midterm', 'final', 'project', 'participation']);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}
class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function fail(status, code, message) { throw new HttpError(status, code, message); }

function validateOrigin(request, origin, method) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const requestOrigin = request.headers.get('origin');
    if ((requestOrigin && requestOrigin !== origin) || request.headers.get('sec-fetch-site') === 'cross-site') fail(403, 'cross_origin', '请求来源不受信任。');
    return;
  }
  if (request.headers.get('origin') !== origin || request.headers.get('sec-fetch-site') === 'cross-site') {
    fail(403, 'cross_origin', '请从课程学习页面提交请求。');
  }
}

async function readJson(request, maxBytes = MAX_BODY_BYTES) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().startsWith('application/json')) fail(415, 'json_required', '请使用页面表单提交。');
  const body = await request.arrayBuffer();
  if (body.byteLength > maxBytes) fail(413, 'payload_too_large', '请求内容过大。');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { fail(400, 'invalid_json', '请求内容格式不正确。'); }
}

function text(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, max);
}
function oneLine(value, max) { return text(value, max).replace(/\s+/g, ' '); }
function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function inferAssessmentKind(name, fallback = 'homework') {
  const label = String(name || '').trim();
  if (/期末|final/i.test(label)) return 'final';
  if (/期中|midterm/i.test(label)) return 'midterm';
  if (/实验|上机|实践|lab/i.test(label)) return 'lab';
  if (/项目|课程设计|大作业|project/i.test(label)) return 'project';
  if (/测验|小测|quiz/i.test(label)) return 'quiz';
  if (/课堂|参与|participation/i.test(label)) return 'participation';
  if (/作业|homework/i.test(label)) return 'homework';
  return KINDS.has(fallback) ? fallback : 'homework';
}

// ---- 课程设计：AI 生成 + 无模型时的规则回退 --------------------------------

export function fallbackDraft(input = {}) {
  const title = oneLine(input.title, 60) || '新课程';
  const subject = oneLine(input.subject, 40);
  const description = text(input.description, 600);
  const syllabus = text(input.syllabus, 20000);
  const objectives = [
    { code: '目标1', description: '理解' + title + '的核心概念、基本理论与知识体系', weight: 0.3 },
    { code: '目标2', description: '能够运用' + title + '的方法分析并解决课程相关问题', weight: 0.3 },
    { code: '目标3', description: '具备实验实践、规范表达与团队协作能力', weight: 0.25 },
    { code: '目标4', description: '形成科学精神、工程伦理与家国情怀的价值认同', weight: 0.15 },
  ];
  const codes = objectives.map(item => item.code);
  const assessments = [
    { name: '平时作业', kind: 'homework', maxScore: 100, objectives: [{ code: codes[0], weight: 0.4 }, { code: codes[1], weight: 0.3 }, { code: codes[2], weight: 0.2 }, { code: codes[3], weight: 0.1 }] },
    { name: '实验实践', kind: 'lab', maxScore: 100, objectives: [{ code: codes[0], weight: 0.2 }, { code: codes[1], weight: 0.35 }, { code: codes[2], weight: 0.35 }, { code: codes[3], weight: 0.1 }] },
    { name: '期末考试', kind: 'final', maxScore: 100, objectives: [{ code: codes[0], weight: 0.4 }, { code: codes[1], weight: 0.35 }, { code: codes[2], weight: 0.15 }, { code: codes[3], weight: 0.1 }] },
  ];
  const documents = [];
  const source = syllabus || description;
  if (source) {
    const blocks = source.split(/\n\s*\n/).map(block => block.trim()).filter(block => block.length >= 20).slice(0, 8);
    blocks.forEach((block, index) => {
      const firstLine = block.split(/\n/)[0].replace(/^[#*\-\s]+/, '').trim();
      const heading = firstLine.split(/[：:。；;]/)[0].trim();
      const docTitle = heading.length >= 4 && heading.length <= 40 ? heading : title + '课程资料 ' + (index + 1);
      documents.push({ title: docTitle, section: heading === docTitle ? '' : heading, text: block.slice(0, 6000) });
    });
  }
  if (!documents.length) {
    documents.push({
      title: title + '课程说明',
      section: '课程概览',
      text: [title + (subject ? '（' + subject + '）' : '') + '课程智能体。', description || '本课程围绕核心知识、实验实践与考核要求组织教学，具体章节以教师上传的讲义为准。'].join('\n'),
    });
  }
  return {
    title, subject, description,
    profile: {
      persona: '你是「' + title + '」课程助教，面向正在学习的学生，先直接回答问题，再解释原因、机制与应用边界。',
      scope: description || '本课程的教学内容、实验实践与考核要求',
      valueOrientation: '结合课程知识自然融入科学精神、工程伦理、团队协作与家国情怀，不空喊口号',
    },
    objectives, assessments, documents,
    questions: ['这门课的核心概念怎么理解？', '课程的考核方式和成绩构成是什么？', '能结合一个例子说明本课程的方法吗？'],
    fallback: true,
  };
}

export function normalizeDraft(raw, fallback) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const draft = fallbackDraft({
    title: oneLine(source.title, 60) || fallback.title,
    subject: oneLine(source.subject, 40) || fallback.subject,
    description: text(source.description, 600) || fallback.description,
    syllabus: '',
  });
  const profile = source.profile && typeof source.profile === 'object' ? source.profile : {};
  draft.profile = {
    persona: oneLine(profile.persona, 300) || fallback.profile.persona,
    scope: text(profile.scope, 600) || fallback.profile.scope,
    valueOrientation: text(profile.valueOrientation, 600) || fallback.profile.valueOrientation,
  };
  const objectives = Array.isArray(source.objectives) ? source.objectives : [];
  const objectivesOut = [];
  objectives.slice(0, 8).forEach((item, index) => {
    const description = oneLine(item?.description, 200);
    if (!description) return;
    objectivesOut.push({
      code: oneLine(item?.code, 20) || '目标' + (index + 1),
      description,
      weight: positiveNumber(item?.weight, 0.25),
    });
  });
  if (objectivesOut.length >= 2) {
    const total = objectivesOut.reduce((sum, item) => sum + item.weight, 0);
    objectivesOut.forEach(item => { item.weight = Math.round((item.weight / total) * 1000) / 1000; });
    draft.objectives = objectivesOut;
  }
  const codes = new Set(draft.objectives.map(item => item.code));
  const assessments = Array.isArray(source.assessments) ? source.assessments : [];
  const assessmentsOut = [];
  assessments.slice(0, 8).forEach((item, index) => {
    const name = oneLine(item?.name, 40);
    if (!name) return;
    const kind = inferAssessmentKind(name, item?.kind);
    const rows = Array.isArray(item?.objectives) ? item.objectives : [];
    const weights = rows.map(row => ({ code: oneLine(row?.code, 20), weight: Math.max(0, Math.min(1, Number(row?.weight) || 0)) }))
      .filter(row => codes.has(row.code) && row.weight > 0);
    if (!weights.length) return;
    assessmentsOut.push({ name, kind, maxScore: 100, objectives: weights, sort: index });
  });
  if (assessmentsOut.length >= 1) draft.assessments = assessmentsOut;
  for (const assessment of draft.assessments) {
    if (!assessment.objectives) {
      assessment.objectives = draft.objectives.map((item, index) => ({ code: item.code, weight: Math.max(0.1, 1 / draft.objectives.length - index * 0.05) }));
    }
    const total = assessment.objectives.reduce((sum, row) => sum + row.weight, 0) || 1;
    assessment.objectives = assessment.objectives.map(row => ({ code: row.code, weight: Math.round((row.weight / total) * 1000) / 1000 }));
  }
  const documents = Array.isArray(source.documents) ? source.documents : [];
  const documentsOut = [];
  documents.slice(0, 12).forEach((doc, index) => {
    const body = text(doc?.text, 8000);
    if (body.length < 20) return;
    documentsOut.push({ title: oneLine(doc?.title, 120) || draft.title + '课程资料 ' + (index + 1), section: oneLine(doc?.section, 120), text: body });
  });
  if (documentsOut.length) draft.documents = documentsOut;
  const questions = Array.isArray(source.questions) ? source.questions : [];
  const questionsOut = questions.map(item => oneLine(item, 120)).filter(Boolean).slice(0, 4);
  if (questionsOut.length) draft.questions = questionsOut;
  return draft;
}

export const DESIGN_SYSTEM_PROMPT = [
  '你是高校课程教学设计专家，负责把教师提供的课程信息转化为“课程专属智能体”的配置草案。',
  '只输出一个有效 JSON 对象，不使用代码围栏、注释或尾随逗号。',
  '结构：{"title":"课程名","subject":"学科","description":"一句话课程简介","profile":{"persona":"助教身份与语气，80字内","scope":"学生可提问的课程范围","valueOrientation":"本课程可自然融入的育人方向"},"objectives":[{"code":"目标1","description":"可观察的学习成果，不含空话","weight":0.3}],"assessments":[{"name":"平时作业","kind":"homework","maxScore":100,"objectives":[{"code":"目标1","weight":0.5}]}],"documents":[{"title":"资料标题","section":"章节或来源","text":"课程范围/考核要求等可引用原文"}],"questions":["学生示例问题"]}',
  '要求：',
  '1. 3–5 个课程目标，权重合计为 1；描述使用“理解/能/具备”等可评价动词，避免“掌握一切”式空话。',
  '2. 3–6 个考核点，覆盖过程性（作业、实验、测验）与终结性（考试/项目）；每个考核点给出对课程目标的支撑权重。kind 只能取 homework、quiz、lab、midterm、final、project、participation；期末考试用 final，实验实践用 lab。',
  '3. 每个考核点的 maxScore 统一填 100；课程总评占比（如“期末 40%”）只写进 documents，不要用 maxScore 表示占比。',
  '4. documents 最多 10 条：只能摘录或概括教师提供的大纲与描述中的内容，不得编造教材页码、章节号、人物、年份或数据；每条 30–1500 字。',
  '5. valueOrientation 要具体到本课程可以结合的知识点（如工程伦理、科学精神、国家需求），不要口号。',
  '6. questions 给出 3 个学生真实会问的问题。',
].join('\n');

async function requestDraft({ env, fetchImpl, input }) {
  const title = oneLine(input.title, 60);
  const subject = oneLine(input.subject, 40);
  const description = text(input.description, 1000);
  const syllabus = text(input.syllabus, 14000);
  if (!title) fail(400, 'invalid_course', '请先填写课程名称。');
  const fallbackInput = { title, subject, description, syllabus };
  let config;
  try { config = resolveModelSettings(env); }
  catch { return { draft: fallbackDraft(fallbackInput), fallback: true, notice: '模型接入配置不完整，已按通用模板生成可编辑草案。请管理员在“模型接入”中检查供应商、模型名与密钥。' }; }
  if (!config.configured) return { draft: fallbackDraft(fallbackInput), fallback: true, notice: '当前未配置模型密钥，已按通用模板生成可编辑草案。' };
  const messages = [
    { role: 'system', content: DESIGN_SYSTEM_PROMPT },
    { role: 'user', content: ['课程名称：' + title, '学科方向：' + (subject || '未填写'), '课程简介：' + (description || '未填写'), '教学大纲或课程说明：', syllabus || '（未提供，请只依据名称与简介生成通用草案，并在 documents 中说明需要教师补充讲义）'].join('\n') },
  ];
  let completion;
  try {
    completion = await completeChat({ settings: config, messages, maxTokens: 3000, temperature: 0.2, json: true, timeoutMs: 60000, fetchImpl });
  } catch (error) {
    const notice = error instanceof ModelError && error.code === 'model_timeout' ? '模型服务响应超时，已按通用模板生成可编辑草案。'
      : error instanceof ModelError && error.code === 'model_balance' ? '模型账户余额不足，已按通用模板生成可编辑草案。'
      : error instanceof ModelError && ['model_credentials', 'model_not_found'].includes(error.code) ? '模型配置不可用（密钥被拒绝或模型名不存在），已按通用模板生成可编辑草案。'
      : error instanceof ModelError && error.code === 'model_rate_limit' ? '模型服务繁忙，已按通用模板生成可编辑草案。'
      : '模型服务暂不可用，已按通用模板生成可编辑草案。';
    return { draft: fallbackDraft(fallbackInput), fallback: true, notice };
  }
  const fallback = fallbackDraft(fallbackInput);
  let parsed;
  try { parsed = parseJsonContent(completion.content); }
  catch { return { draft: fallback, fallback: true, notice: '模型输出格式不正确，已按通用模板生成草案。' }; }
  if (!parsed || typeof parsed !== 'object') return { draft: fallback, fallback: true, notice: '模型输出格式不正确，已按通用模板生成草案。' };
  return { draft: normalizeDraft(parsed, fallback), fallback: false, provider: config.label, model: config.model };
}

// ---- 校验保存的课程设计 -----------------------------------------------------

function normalizeDesign(body) {
  const title = oneLine(body?.title, 60);
  const subject = oneLine(body?.subject, 40);
  const description = text(body?.description, 1000);
  if (!title) fail(400, 'invalid_course', '课程名称不能为空。');
  const profileInput = body?.profile && typeof body.profile === 'object' ? body.profile : {};
  const profile = {
    persona: oneLine(profileInput.persona, 500),
    scope: text(profileInput.scope, 1200),
    valueOrientation: text(profileInput.valueOrientation, 1200),
    objectives: [],
  };
  const objectivesInput = Array.isArray(body?.objectives) ? body.objectives : [];
  if (objectivesInput.length < 2 || objectivesInput.length > 10) fail(400, 'invalid_objectives', '课程目标需要 2–10 条。');
  const seenCodes = new Set();
  const objectives = objectivesInput.map((item, index) => {
    const code = oneLine(item?.code, 20) || '目标' + (index + 1);
    if (seenCodes.has(code)) fail(400, 'invalid_objectives', '课程目标编号重复。');
    seenCodes.add(code);
    const descriptionText = oneLine(item?.description, 200);
    if (!descriptionText) fail(400, 'invalid_objectives', '每条课程目标都需要描述。');
    return { id: randomUUID(), code, description: descriptionText, weight: positiveNumber(item?.weight, 0.25) };
  });
  const totalWeight = objectives.reduce((sum, item) => sum + item.weight, 0);
  objectives.forEach(item => { item.weight = Math.round((item.weight / totalWeight) * 1000) / 1000; });
  profile.objectives = objectives.map(item => ({ code: item.code, description: item.description, weight: item.weight }));

  const assessmentsInput = Array.isArray(body?.assessments) ? body.assessments : [];
  if (assessmentsInput.length < 1 || assessmentsInput.length > 10) fail(400, 'invalid_assessments', '考核点需要 1–10 个。');
  const assessmentIds = new Set();
  const assignments = [];
  const assessments = assessmentsInput.map((item, index) => {
    const name = oneLine(item?.name, 40);
    if (!name) fail(400, 'invalid_assessments', '考核点名称不能为空。');
    const id = randomUUID();
    assessmentIds.add(id);
    const kind = KINDS.has(item?.kind) ? item.kind : inferAssessmentKind(name, item?.kind);
    const objectiveRows = Array.isArray(item?.objectives) ? item.objectives : [];
    let weights = objectiveRows.map(row => ({ code: oneLine(row?.code, 20), weight: Math.max(0, Math.min(1, Number(row?.weight) || 0)) }))
      .filter(row => seenCodes.has(row.code) && row.weight > 0);
    if (!weights.length) weights = objectives.map(objective => ({ code: objective.code, weight: 1 / objectives.length }));
    const total = weights.reduce((sum, row) => sum + row.weight, 0) || 1;
    weights = weights.map(row => ({ code: row.code, weight: Math.round((row.weight / total) * 1000) / 1000 }));
    for (const row of weights) {
      const objective = objectives.find(entry => entry.code === row.code);
      assignments.push({ assessmentId: id, objectiveId: objective.id, weight: row.weight });
    }
    return { id, name, kind, maxScore: positiveNumber(item?.maxScore, 100), sort: index, objectives: weights };
  });
  const documentsInput = Array.isArray(body?.documents) ? body.documents : [];
  const documents = documentsInput.slice(0, 30).map((doc, index) => {
    const docText = text(doc?.text, 12000);
    if (docText.length < 20) fail(400, 'invalid_document', '课程资料正文过短（至少 20 字）。');
    return { id: randomUUID(), title: oneLine(doc?.title, 120) || title + '课程资料 ' + (index + 1), section: oneLine(doc?.section, 120), text: docText };
  });
  return { title, subject, description, profile, objectives, assessments, assignments, documents };
}

// ---- API --------------------------------------------------------------------

export function createCourseApi({ store, origin, env = {}, modelConfig = null, fetchImpl = fetch, now = () => Date.now() }) {
  if (!store || typeof store.listCourses !== 'function') throw new TypeError('A course-capable store is required.');
  const canonicalOrigin = new URL(origin).origin;

  async function currentUser(request) {
    const token = readSessionCookie(request, canonicalOrigin);
    if (!token) return null;
    const user = store.getUserForToken(token);
    if (!user) return null;
    const expected = request.headers.get('x-expected-user-id');
    if (expected && expected !== user.id) fail(409, 'identity_mismatch', '账号已切换，请刷新页面后重试。');
    return user;
  }
  async function requireUser(request, roles) {
    const user = await currentUser(request);
    if (!user) fail(401, 'sign_in_required', '请先登录账号。');
    if (roles && !roles.includes(user.role)) fail(403, 'forbidden', '此账号无权执行该操作。');
    return user;
  }
  function editable(course, user) { return user.role === 'admin' || course.ownerId === user.id; }
  function loadCourse(id, user) {
    const course = store.getCourse(id);
    if (!course) fail(404, 'course_not_found', '课程不存在或已删除。');
    if (!store.courseAccess(course, user)) fail(403, 'forbidden', '你没有访问这门课程的权限。');
    return course;
  }
  function detail(course, user) {
    const canEdit = editable(course, user);
    const payload = {
      course,
      documents: store.courseDocuments(course.id),
      objectives: store.courseObjectives(course.id),
      assessments: store.courseAssessments(course.id),
      matrix: store.courseMatrix(course.id),
      canEdit,
    };
    if (canEdit) {
      payload.scores = store.courseScores(course.id);
      payload.students = store.courseStudents(course.id).map(student => ({
        id: student.id, username: student.username, displayName: student.displayName,
      }));
    }
    return payload;
  }

  async function handle(request) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();
      validateOrigin(request, canonicalOrigin, method);
      const segments = path.split('/').filter(Boolean).slice(1); // ['courses', ...]

      if (path === '/api/courses' && method === 'GET') {
        const user = await requireUser(request, ['teacher', 'student', 'admin']);
        return json({ courses: store.listCourses(user) });
      }
      if (path === '/api/courses/draft' && method === 'POST') {
        const user = await requireUser(request, ['teacher', 'admin']);
        const body = await readJson(request, 60000);
        const result = await requestDraft({ env: modelConfig ? modelConfig.toEnv() : env, fetchImpl, input: body });
        return json({ ...result, ownerId: user.id });
      }
      if (path === '/api/courses' && method === 'POST') {
        const user = await requireUser(request, ['teacher', 'admin']);
        const body = await readJson(request);
        const design = normalizeDesign(body);
        const classId = typeof body.classId === 'string' && body.classId ? body.classId : null;
        if (classId && user.role !== 'admin' && !store.classMember(classId, user.id)) {
          fail(403, 'forbidden', '只能把课程发布到你所在的班级。');
        }
        const id = randomUUID();
        const course = store.createCourse({ id, title: design.title, subject: design.subject, description: design.description,
          profile: design.profile, ownerId: user.id, classId, visibility: body.visibility === 'all' ? 'all' : 'class' });
        if (design.documents.length) store.addDocuments(id, design.documents);
        store.replaceObjectives(id, design.objectives);
        store.replaceAssessments(id, design.assessments, design.assignments);
        return json(detail(store.getCourse(id), user), 201);
      }
      if (segments[0] === 'courses' && segments.length >= 2) {
        const user = await requireUser(request, ['teacher', 'student', 'admin']);
        const course = loadCourse(segments[1], user);
        if (segments.length === 2 && method === 'GET') return json(detail(course, user));
        if (segments.length === 2 && method === 'PUT') {
          if (!editable(course, user)) fail(403, 'forbidden', '只有课程负责人可以修改课程设计。');
          const body = await readJson(request);
          if (Array.isArray(body.objectives) || Array.isArray(body.assessments)) {
            const design = normalizeDesign({ ...body, title: body.title || course.title });
            store.updateCourse({ id: course.id, ownerId: course.ownerId, title: design.title, subject: design.subject,
              description: design.description, profile: design.profile, classId: body.classId ?? course.classId });
            store.replaceObjectives(course.id, design.objectives);
            store.replaceAssessments(course.id, design.assessments, design.assignments);
      
          } else {
            const profileInput = body.profile && typeof body.profile === 'object' ? body.profile : course.profile;
            store.updateCourse({ id: course.id, ownerId: course.ownerId,
              title: oneLine(body.title, 60) || course.title,
              subject: oneLine(body.subject, 40),
              description: text(body.description, 1000),
              profile: profileInput, classId: body.classId ?? course.classId });
          }
          return json(detail(store.getCourse(course.id), user));
        }
        if (segments.length === 2 && method === 'DELETE') {
          if (!editable(course, user)) fail(403, 'forbidden', '只有课程负责人可以删除课程。');
          if (!store.deleteCourse(course.id, user.role === 'admin' ? course.ownerId : user.id)) fail(403, 'forbidden', '只有课程负责人可以删除课程。');
          return json({ removed: true });
        }
        if (segments[2] === 'documents' && segments.length === 3 && method === 'POST') {
          if (!editable(course, user)) fail(403, 'forbidden', '只有课程负责人可以维护课程资料。');
          const body = await readJson(request);
          const docText = text(body?.text, 12000);
          if (docText.length < 20) fail(400, 'invalid_document', '课程资料正文至少 20 字。');
          const documents = store.addDocuments(course.id, [{ id: randomUUID(), title: oneLine(body?.title, 120) || '课程资料', section: oneLine(body?.section, 120), text: docText }]);
          return json({ documents }, 201);
        }
        if (segments[2] === 'documents' && segments.length === 4 && method === 'DELETE') {
          if (!editable(course, user)) fail(403, 'forbidden', '只有课程负责人可以维护课程资料。');
          if (!store.removeDocument(course.id, segments[3])) fail(404, 'document_not_found', '资料不存在。');
          return json({ removed: true });
        }
        if (segments[2] === 'scores' && method === 'PUT') {
          if (!editable(course, user)) fail(403, 'forbidden', '只有课程负责人可以录入成绩。');
          const body = await readJson(request);
          const rows = Array.isArray(body?.scores) ? body.scores.slice(0, 5000) : [];
          const assessmentMap = new Map(store.courseAssessments(course.id).map(item => [item.id, item]));
          const assessmentIds = new Set(assessmentMap.keys());
          const studentIds = new Set(store.courseStudents(course.id).map(item => item.id));
          const clean = [];
          for (const row of rows) {
            if (!assessmentIds.has(row?.assessmentId) || !studentIds.has(row?.userId)) continue;
            const score = row?.score === null || row?.score === '' ? null : Number(row?.score);
            if (score !== null && (!Number.isFinite(score) || score < 0)) fail(400, 'invalid_score', '成绩必须为非负数。');
            if (score !== null && score > assessmentMap.get(row.assessmentId).maxScore) fail(400, 'invalid_score', '成绩不能超过该考核点的满分。');
            clean.push({ assessmentId: row.assessmentId, userId: row.userId, score });
          }
          return json({ scores: store.upsertScores(course.id, clean) });
        }
      }
      return json({ error: '接口不存在。', code: 'not_found' }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, code: error.code }, error.status);
      console.error('Course API failed:', error?.code || error?.name || 'Error');
      return json({ error: '课程服务暂不可用，请稍后重试。', code: 'internal_error' }, 500);
    }
  }

  return Object.assign(handle, { detail });
}