const DAY = 24 * 60 * 60 * 1000;
const LEGACY_COURSE_ID = 'course-open-source-practice';
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function fail(status, code, message) { throw new HttpError(status, code, message); }

function text(value, max = 160) {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max) + '…' : flat;
}

function round1(value) { return Number.isFinite(value) ? Math.round(value * 10) / 10 : null; }
function pct(value) { return Number.isFinite(value) ? (Math.round(value * 1000) / 10) + '%' : '—'; }

function dateParts(now) {
  const date = new Date(now);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(date));
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' }).format(date);
  const [, month, dateNumber] = day.split('-').map(Number);
  return { day, hour, dateLabel: month + '月' + dateNumber + '日 ' + weekday, greeting: hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好' };
}

function timeLabel(value, now) {
  const stamp = Date.parse(value || '');
  if (!Number.isFinite(stamp)) return '';
  const diff = Math.max(0, now - stamp);
  if (diff < 60 * 60 * 1000) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前';
  if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + ' 小时前';
  const date = new Date(stamp);
  return (date.getMonth() + 1) + '月' + date.getDate() + '日';
}

function scoreStats(students, assessments, scores) {
  const scoreMap = new Map(scores.map(row => [row.assessmentId + '|' + row.userId, row.score]));
  let filled = 0;
  const per = assessments.map(assessment => {
    const values = students.map(student => scoreMap.get(assessment.id + '|' + student.id)).filter(Number.isFinite);
    filled += values.length;
    const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    return { id: assessment.id, name: assessment.name, maxScore: assessment.maxScore, count: values.length, average: round1(average), rate: average === null ? null : average / assessment.maxScore };
  });
  return { scoreMap, cells: students.length * assessments.length, filled, missing: Math.max(0, students.length * assessments.length - filled), per };
}

function flattenQuestions(data, courseId) {
  const messages = [];
  for (const session of data?.sessions || []) {
    for (const message of session.messages || []) {
      if (courseId && message.courseId && message.courseId !== courseId) continue;
      messages.push(message);
    }
  }
  return messages.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function uniqueQuestions(messages, now) {
  const seen = new Map();
  for (const item of messages) {
    const question = text(item.question, 120);
    if (!question) continue;
    const key = question.toLowerCase();
    if (seen.has(key)) { seen.get(key).count += 1; continue; }
    seen.set(key, { question, time: timeLabel(item.createdAt, now), supported: item.answer?.supported !== false, count: 1 });
  }
  return [...seen.values()].map(item => ({
    question: item.question,
    meta: [item.time, item.count > 1 ? item.count + ' 次提问' : '', item.supported ? '已回答' : '暂未解答'].filter(Boolean).join(' · '),
  }));
}

function courseActionItems(course) {
  return [
    { label: '生成今天简报', prompt: '今天情况怎么样？' },
    { label: '查看未交名单', prompt: '还有谁没交平时作业？' },
    { label: '看章节大纲', prompt: course && course.title ? '第三章教学大纲发我看看' : '列出课程' },
    { label: '生成一份教案', prompt: '帮我生成第三章教案' },
  ];
}

function teacherBriefing(store, user, requestedId, parts, now) {
  const courses = store.listCourses(user);
  const course = courses.find(item => item.id === requestedId) || courses[0] || null;
  const classes = store.teacherClasses(user.id).map(item => item.name);
  const students = course ? store.courseStudents(course.id) : [];
  const assessments = course ? store.courseAssessments(course.id) : [];
  const scores = course ? store.courseScores(course.id) : [];
  const stats = scoreStats(students, assessments, scores);
  const questionData = store.teacherQuestions(user.id, course ? course.id : '');
  const questions = flattenQuestions(questionData, course ? course.id : '');
  const since = now - DAY;
  const todayQuestions = questions.filter(item => Number.isFinite(Date.parse(item.createdAt || '')) && Date.parse(item.createdAt) >= since);
  const unanswered = todayQuestions.filter(item => item.answer?.supported === false).length;
  const coverage = stats.cells ? stats.filled / stats.cells : null;

  const todo = [];
  if (stats.missing > 0) {
    todo.push({ title: '还有 ' + stats.missing + ' 个成绩待补录', text: '已录 ' + stats.filled + ' / ' + stats.cells + ' 个，补录后达成度会自动更新。', badge: '待办' });
  }
  const weak = stats.per.filter(item => item.rate !== null && item.rate < 0.7).sort((a, b) => a.rate - b.rate).slice(0, 2);
  for (const item of weak) {
    todo.push({ title: '“' + item.name + '”平均得分率 ' + pct(item.rate), text: '共 ' + item.count + ' 人已录，平均 ' + item.average + ' 分。', badge: '关注' });
  }
  if (unanswered > 0) todo.push({ title: '今天有 ' + unanswered + ' 条提问没在资料里找到答案', text: '可以补充课程资料，或在教学助手里查看原问题。', badge: '待处理' });
  if (!todo.length) todo.push({ title: '今天没有紧急待办', text: '成绩与问答数据都已同步，可以继续备课或查看学生提问。', badge: '正常' });

  const panels = [
    { title: '今天要先看什么', note: '按未完成与风险自动排序', items: todo },
    {
      title: course ? course.title : '还没有课程',
      note: course ? '当前课程概况' : '课程创建后这里会显示数据',
      items: course ? [
        { title: students.length + ' 名学生 · ' + assessments.length + ' 个考核点', text: (course.className || '未绑定班级') + ' · ' + course.documentCount + ' 条课程资料', badge: '课程' },
        { title: '成绩覆盖 ' + pct(coverage), text: '总达成度与目标达成度在“数据总结”里查看和导出。', badge: '成绩' },
        { title: '授权班级：' + (classes.length ? classes.join('、') : '暂无'), text: '教师统计只包含这些班级的学生提问。', badge: '班级' },
      ] : [{ title: '从“课程设计”创建第一门课', text: '上传大纲或填写课程信息，系统会生成课程目标、考核点与资料。', badge: '开始' }],
    },
  ];

  return {
    role: user.role,
    dateLabel: parts.dateLabel,
    greeting: parts.greeting + '，' + user.displayName,
    headline: course ? course.title + ' · 今日教学简报' : '今日教学简报',
    subline: course ? '今天有 ' + todayQuestions.length + ' 条学生提问，' + (stats.missing ? stats.missing + ' 个成绩待补录。' : '成绩已全部录入。') : '还没有可管理的课程。',
    course: course ? { id: course.id, title: course.title } : null,
    metrics: [
      { label: '学生数', value: String(students.length), note: course ? course.className || '当前课程' : '当前课程' },
      { label: '成绩覆盖', value: pct(coverage), note: stats.filled + ' / ' + stats.cells + ' 个成绩' },
      { label: '待补录', value: String(stats.missing), note: '不会自动按 0 分补入' },
      { label: '今日提问', value: String(todayQuestions.length), note: unanswered ? unanswered + ' 条暂未解答' : '全部有资料支撑' },
    ],
    panels,
    questions: uniqueQuestions(questions, now).slice(0, 6),
    actions: courseActionItems(course),
    generatedAt: new Date(now).toISOString(),
  };
}

function studentBriefing(store, user, requestedId, parts, now) {
  const courses = store.listCourses(user);
  const course = courses.find(item => item.id === requestedId) || courses[0] || null;
  const state = store.getState(user.id).state || {};
  const sessions = (state.sessions || []).filter(session => !course || session.courseId === course.id || (course.id === LEGACY_COURSE_ID && !session.courseId));
  const messages = [];
  for (const session of sessions) {
    for (const message of session.messages || []) {
      if (message.authorRole === 'student' && (!course || !message.courseId || message.courseId === course.id)) messages.push(message);
    }
  }
  messages.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const todayCount = messages.filter(item => Number.isFinite(Date.parse(item.createdAt || '')) && Date.parse(item.createdAt) >= now - DAY).length;
  const docs = course ? store.courseDocuments(course.id) : [];
  const titles = [...new Set(docs.map(doc => text(doc.title, 40)).filter(Boolean))].slice(0, 4);
  const suggestions = titles.map(title => ({ label: '复习「' + title + '」', prompt: '请梳理「' + title + '」的核心知识点。' }));
  if (course && suggestions.length < 3) suggestions.push({ label: '这门课的重点是什么？', prompt: '这门课的重点内容有哪些？' });

  return {
    role: user.role,
    dateLabel: parts.dateLabel,
    greeting: parts.greeting + '，' + user.displayName,
    headline: course ? course.title + ' · 继续学习' : '今天学点什么',
    subline: course ? '这门课有 ' + docs.length + ' 条资料，已保存 ' + sessions.length + ' 个对话。' : '课程开放后会显示在这里。',
    course: course ? { id: course.id, title: course.title } : null,
    metrics: [
      { label: '在学课程', value: String(courses.length), note: '按班级开放' },
      { label: '本课程提问', value: String(messages.length), note: '含历史对话' },
      { label: '今日提问', value: String(todayCount), note: '最近 24 小时' },
      { label: '课程资料', value: String(docs.length), note: '回答限定在这些资料内' },
    ],
    panels: [
      {
        title: '我的课程',
        note: '只能看到已开放的课程',
        items: courses.slice(0, 4).map(item => ({ title: item.title, text: (item.className || '所有登录用户可见') + ' · ' + item.documentCount + ' 条资料', badge: item.id === course?.id ? '当前' : '课程' })),
      },
      {
        title: '最近对话',
        note: sessions.length ? '点“学习问答”继续' : '还没有对话记录',
        items: sessions.slice(0, 3).map(session => {
          const first = (session.messages || []).find(message => message.question);
          return { title: text(first?.question || '未命名对话', 60), text: (session.messages || []).length + ' 条消息', badge: '对话' };
        }),
      },
    ],
    questions: suggestions.map(item => ({ question: item.prompt, meta: '复习建议' })),
    actions: suggestions.slice(0, 3),
    generatedAt: new Date(now).toISOString(),
  };
}

function adminBriefing(store, user, parts, now) {
  const overview = store.overview();
  const courses = store.listCourses(user);
  const students = overview.users.filter(item => item.role === 'student').length;
  const teachers = overview.users.filter(item => item.role === 'teacher').length;
  const model = null;
  const configured = false;
  return {
    role: user.role,
    dateLabel: parts.dateLabel,
    greeting: parts.greeting + '，' + user.displayName,
    headline: '平台今日简报',
    subline: overview.users.length + ' 个账号、' + overview.classes.length + ' 个班级、' + courses.length + ' 门课程。',
    course: null,
    metrics: [
      { label: '账号', value: String(overview.users.length), note: students + ' 名学生 · ' + teachers + ' 名教师' },
      { label: '班级', value: String(overview.classes.length), note: '含演示班级' },
      { label: '课程', value: String(courses.length), note: '按班级或全站开放' },
      { label: '模型', value: configured ? '已接入' : '未配置', note: model?.label || '等待管理员配置' },
    ],
    panels: [
      {
        title: '模型接入',
        note: '管理员可切换供应商并测试连接',
        items: [
          { title: (model?.label || '未配置') + ' · ' + (model?.model || '—'), text: configured ? '当前配置已生效，学生问答会调用该模型。' : '未配置密钥时使用课程资料检索回答。', badge: configured ? '已启用' : '待配置' },
          { title: '配置来源：' + (model?.source === 'file' ? '管理页保存' : '服务器环境变量'), text: '密钥只保存在服务器，浏览器只能看到脱敏结果。', badge: '安全' },
        ],
      },
      {
        title: '账号与班级',
        note: '最近变化可在账号管理中查看',
        items: [
          { title: overview.classes.length + ' 个班级', text: overview.classes.map(item => item.name).slice(0, 4).join('、') || '暂无班级', badge: '班级' },
          { title: overview.users.length + ' 个账号', text: '学生 ' + students + ' 人，教师 ' + teachers + ' 人。', badge: '账号' },
        ],
      },
    ],
    questions: [],
    actions: [{ label: '打开模型接入', view: 'model' }, { label: '打开账号管理', view: 'admin' }],
    generatedAt: new Date(now).toISOString(),
  };
}

export function createBriefingApi({ store, origin, resolveUser, modelConfig, now = () => Date.now() } = {}) {
  async function currentUser(request) {
    const user = await resolveUser(request);
    if (!user) fail(401, 'unauthorized', '请先登录。');
    const expected = request.headers.get('x-expected-user-id');
    if (expected && expected !== user.id) fail(409, 'identity_mismatch', '账号状态已变化，请刷新后重试。');
    return user;
  }

  return async function handle(request) {
    const url = new URL(request.url, origin);
    try {
      if (url.pathname !== '/api/briefing') fail(404, 'not_found', '接口不存在。');
      if (request.method !== 'GET') fail(405, 'method_not_allowed', '请求方法不支持。');
      const user = await currentUser(request);
      const parts = dateParts(now());
      const requested = text(url.searchParams.get('courseId'), 80);
      const value = user.role === 'teacher' ? teacherBriefing(store, user, requested, parts, now())
        : user.role === 'student' ? studentBriefing(store, user, requested, parts, now())
          : adminBriefing(store, user, parts, now());
      if (value.role === 'admin' && modelConfig) {
        const status = modelConfig.describe();
        value.metrics[3] = { label: '模型', value: status.configured ? '已接入' : '未配置', note: status.label || '等待管理员配置' };
        value.panels[0].items = [
          { title: (status.label || '未配置') + ' · ' + (status.model || '—'), text: status.configured ? '当前配置已生效，学生问答会调用该模型。' : '未配置密钥时使用课程资料检索回答。', badge: status.configured ? '已启用' : '待配置' },
          { title: '配置来源：' + (status.source === 'file' ? '管理页保存' : '服务器环境变量'), text: '密钥只保存在服务器，浏览器只能看到脱敏结果。', badge: '安全' },
        ];
      }
      return json(value);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, code: error.code }, error.status);
      return json({ error: '简报生成失败，请稍后重试。', code: 'briefing_failed' }, 500);
    }
  };
}
