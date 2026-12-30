/* Local teacher analytics for explicit demo data. This module never writes sessions. */
(function (root) {
  // 与合成演示课程《开源软件协作实践》对应的默认统计类别与主题词。
  const CATEGORIES = [
    { id: 'basics', label: '协作基础' },
    { id: 'review', label: '代码评审' },
    { id: 'release', label: '公开发布' },
    { id: 'other', label: '其他/待归类' }
  ];
  const TOPIC_CATEGORY = {
    'version-control': 'basics', issue: 'basics', review: 'review',
    license: 'release', testing: 'release', documentation: 'release', ci: 'release'
  };
  const GENERAL_CATEGORIES = [
    { id: 'concept', label: '概念与原理', keywords: ['概念', '原理', '定义', '含义', '区别', '为什么', '是什么'] },
    { id: 'method', label: '方法与过程', keywords: ['如何', '怎么', '步骤', '过程', '方法', '流程', '拆解'] },
    { id: 'practice', label: '实验与实践', keywords: ['实验', '实践', '上机', '项目', '操作', '调试', '测试'] },
    { id: 'assessment', label: '考核与成绩', keywords: ['考试', '考核', '成绩', '占比', '评分', '作业', '学分'] },
    { id: 'application', label: '拓展与应用', keywords: ['应用', '案例', '实际', '场景', '综合'] },
    { id: 'other', label: '其他/待归类' }
  ];
  const KEYWORDS = [
    { key: '版本控制', aliases: ['版本控制', '版本管理', 'git'] },
    { key: '提交', aliases: ['提交', 'commit', '提交说明'] },
    { key: '分支', aliases: ['分支', '合并', '变基', 'branch', 'merge'] },
    { key: 'Issue', aliases: ['issue', '议题'] },
    { key: '任务拆解', aliases: ['任务拆解', '拆解', '完成标准'] },
    { key: '代码评审', aliases: ['代码评审', '代码审查', 'code review', '评审'] },
    { key: '合并请求', aliases: ['合并请求', 'pull request'] },
    { key: '开源许可证', aliases: ['许可证', '许可协议', 'license'] },
    { key: 'MIT', aliases: ['mit '] },
    { key: 'Apache-2.0', aliases: ['apache-2.0', 'apache 2.0', 'apache'] },
    { key: '署名', aliases: ['署名', '版权声明', '保留声明'] },
    { key: '单元测试', aliases: ['单元测试'] },
    { key: '集成测试', aliases: ['集成测试'] },
    { key: '自动化测试', aliases: ['自动化测试', '测试'] },
    { key: 'README', aliases: ['readme', '文档', '使用说明'] },
    { key: '持续集成', aliases: ['持续集成', '自动检查', 'ci'] },
    { key: '隐私保护', aliases: ['隐私', '用户数据'] },
    { key: '凭据安全', aliases: ['凭据', '密钥', '密码'] },
    { key: '许可证合规', aliases: ['合规', '第三方许可证', '修改标注'] }
  ];

  function parseNow(value) {
    const d = value instanceof Date ? new Date(value.getTime()) : new Date(value == null ? Date.now() : value);
    return Number.isFinite(d.getTime()) ? d : new Date();
  }

  function parseExplicitISO(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return null;
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return null;
    // Reject normalized impossible calendar dates (for example 2026-02-31).
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    const calendar = new Date(Date.UTC(year, month - 1, day));
    if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
    return time;
  }

  function normalizeCategories(input) {
    if (!Array.isArray(input) || !input.length) return CATEGORIES;
    const seen = new Set();
    const categories = [];
    for (const item of input) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim().slice(0, 40);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      categories.push({
        id,
        label: String(item.label || id).trim().slice(0, 40) || id,
        keywords: Array.isArray(item.keywords) ? item.keywords.map(value => String(value).trim()).filter(Boolean).slice(0, 30) : []
      });
    }
    if (!categories.length) return CATEGORIES;
    if (!categories.some(item => item.id === 'other')) categories.push({ id: 'other', label: '其他/待归类', keywords: [] });
    return categories;
  }

  function classify(message, categories) {
    const list = categories || CATEGORIES;
    const topic = message && message.answer && typeof message.answer.topic === 'string' ? message.answer.topic : '';
    if (topic) {
      if (list.some(item => item.id === topic)) return topic;
      const mapped = TOPIC_CATEGORY[topic];
      if (mapped && list.some(item => item.id === mapped)) return mapped;
    }
    const q = String(message && message.question || '').toLowerCase();
    if (list === CATEGORIES) {
      const matchers = [
        ['review', /代码评审|代码审查|评审|合并请求|pull\s*request|code\s*review/i],
        ['release', /许可证|许可协议|license|\bmit\b|apache|开源发布|持续集成|\bci\b|自动化测试|单元测试|集成测试|readme|文档/],
        ['basics', /版本控制|\bgit\b|提交|分支|issue|任务拆解|协作基础/],
      ];
      const found = matchers.find(([, regex]) => regex.test(q));
      return found ? found[0] : 'other';
    }
    for (const category of list) {
      if (category.id === 'other') continue;
      if ((category.keywords || []).some(keyword => q.includes(keyword.toLowerCase()))) return category.id;
    }
    return 'other';
  }

  function isEligible(message) {
    return !!message && message.isDemo !== true && (message.authorRole === 'student' || message.authorRole === undefined);
  }

  function build(sessions, options) {
    options = options || {};
    const categories = normalizeCategories(options.categories);
    const range = ['7', '30'].includes(String(options.range)) ? String(options.range) : 'all';
    const now = parseNow(options.now).getTime();
    const cutoff = range === 'all' ? -Infinity : now - Number(range) * 24 * 60 * 60 * 1000;
    const seen = new Set();
    const messages = [];
    let untimedCount = 0;
    let legacyRoleCount = 0;
    const countedSessions = new Set();

    for (const session of Array.isArray(sessions) ? sessions : []) {
      const list = Array.isArray(session && session.messages) ? session.messages : [];
      for (let i = 0; i < list.length; i++) {
        const message = list[i];
        if (!isEligible(message)) continue;
        const id = message.id == null ? null : String(message.id);
        if (id != null && seen.has(id)) continue;
        if (id != null) seen.add(id);
        const timestamp = parseExplicitISO(message.createdAt);
        if (timestamp == null) untimedCount++;
        if (range !== 'all' && timestamp == null) continue;
        if (range !== 'all' && (timestamp < cutoff || timestamp > now)) continue;
        messages.push(message);
        if (message.authorRole === undefined) legacyRoleCount++;
        if (session && session.id != null) countedSessions.add(String(session.id));
      }
    }

    const total = messages.length;
    const counts = Object.fromEntries(categories.map(c => [c.id, 0]));
    const questionCounts = new Map();
    const keywordCounts = new Map(KEYWORDS.map(k => [k.key, 0]));
    let unresolvedCount = 0;
    for (const message of messages) {
      const category = classify(message, categories);
      counts[category]++;
      if (message.answer && message.answer.supported === false) unresolvedCount++;
      const question = String(message.question || '').trim();
      if (question) {
        const normalized = `${question.toLocaleLowerCase()}\u0000${category}`;
        const entry = questionCounts.get(normalized) || { question, count: 0, category: category };
        entry.count++;
        questionCounts.set(normalized, entry);
      }
      const lower = question.toLowerCase();
      for (const keyword of KEYWORDS) {
        if (keyword.aliases.some(alias => lower.includes(alias.toLowerCase()))) keywordCounts.set(keyword.key, keywordCounts.get(keyword.key) + 1);
      }
    }

    const reportCategories = categories.map(c => ({ id: c.id, label: c.label, count: counts[c.id] || 0, percent: total ? Math.round((counts[c.id] || 0) * 1000 / total) / 10 : 0 }));
    const rankedKeywords = Array.from(keywordCounts, ([text, count]) => ({ text, count })).filter(k => k.count > 0).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'zh-CN')).slice(0, 20);
    const maxKeyword = rankedKeywords.length ? rankedKeywords[0].count : 0;
    const minKeyword = rankedKeywords.length ? rankedKeywords[rankedKeywords.length - 1].count : 0;
    // Stretch the observed frequency range: equal counts keep equal sizes.
    const keywords = rankedKeywords.map(k => ({ ...k, size: maxKeyword === minKeyword ? 30 : Math.round(14 + 34 * Math.pow((k.count - minKeyword) / (maxKeyword - minKeyword), 0.8)) }));
    const questions = Array.from(questionCounts.values()).sort((a, b) => b.count - a.count || a.question.localeCompare(b.question, 'zh-CN')).slice(0, 800).map(({ question, count, category }) => ({ question, count, categoryId: category, categoryLabel: categories.find(c => c.id === category)?.label || '其他/待归类' }));
    const topCategory = reportCategories.filter(c => c.count).sort((a, b) => b.count - a.count)[0];
    const summary = total === 0
      ? (range === 'all' ? '当前没有可统计的学生提问。' : `近 ${range} 天没有可统计的学生提问。`)
      : `${range === 'all' ? '全部记录' : `近 ${range} 天`}共统计 ${total} 条学生提问，涉及 ${countedSessions.size} 个会话；${topCategory ? `提问较多的类别是“${topCategory.label}”（${topCategory.count} 条）。` : ''}当前有 ${unresolvedCount} 条被标记为暂未解答。${untimedCount ? (range === 'all' ? `其中 ${untimedCount} 条旧记录缺少可用日期，但仍纳入全部记录统计。` : `另有 ${untimedCount} 条旧记录缺少可用日期，未纳入本次范围。`) : ''}`;
    return { total, sessionCount: countedSessions.size, unresolvedCount, untimedCount, legacyRoleCount, categories: reportCategories, keywords, questions, summary };
  }

  // 完全合成的示例问答，仅用于展示统计页，不代表真实学生行为。
  function sampleSessions(now) {
    const base = parseNow(now);
    const qas = [
      ['为什么提交要小步且写清说明？','version-control',true], ['版本控制如何保存可追溯记录？','version-control',true],
      ['提交前要检查哪些内容？','version-control',true], ['为什么提交说明要写清原因？','version-control',true],
      ['一次提交应该包含哪些改动？','version-control',true], ['公共分支改写历史前要注意什么？','version-control',true],
      ['为什么提交要小步且写清说明？','version-control',true], ['提交前需要检查凭据吗？','version-control',true],
      ['Issue 应包含哪些信息？','issue',true], ['缺少细节时怎样改进 Issue？','issue',true],
      ['一个较大的任务怎样拆解？','issue',true], ['Issue 中怎样描述复现步骤？','issue',true], ['Issue 应包含哪些信息？','issue',true],
      ['代码评审应关注什么？','review',true], ['评审意见如何区分重要程度？','review',true],
      ['代码评审是对人的评价吗？','review',true], ['评审时怎样提出具体改进意见？','review',true],
      ['评审如何对事不对人？','review',true], ['代码评审怎样检查边界情况？','review',true], ['为什么代码评审要说明测试证据？','review',true],
      ['开源许可证需要保留哪些信息？','license',true], ['MIT 和 Apache-2.0 有什么区别？','license',true],
      ['Apache-2.0 对修改文件有什么要求？','license',true], ['MIT 许可证要求保留版权声明吗？','license',true],
      ['发布前怎样核对第三方许可证？','license',true], ['开源许可证可以公开他人专有代码吗？','license',true],
      ['自动化测试有什么作用？','testing',true], ['单元测试和集成测试有什么区别？','testing',true],
      ['测试应覆盖哪些情况？','testing',true], ['为什么测试不能证明没有缺陷？','testing',true], ['自动化测试有什么作用？','testing',true],
      ['持续集成有什么作用？','ci',true], ['持续集成先配置哪些检查？','ci',true], ['持续集成有什么作用？','ci',true],
      ['README 应该写什么？','documentation',true], ['README 为什么要标注演示数据和限制？','documentation',true]
    ];
    const offsets = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 10, 12, 15, 18, 21, 24, 27, 30, 33, 36, 40, 45, 52, 60, 75, 95, 120, 180];
    return offsets.map((days, index) => {
      const qa = qas[index];
      const created = new Date(base.getTime() - days * 24 * 60 * 60 * 1000 - (index % 7) * 13 * 60 * 1000);
      return {
        id: `sample-session-${index + 1}`,
        isSample: true,
        synthetic: true,
        messages: [{
          id: `sample-message-${index + 1}`,
          question: qa[0],
          answer: { topic: qa[1], supported: qa[2] },
          authorRole: 'student',
          createdAt: created.toISOString(),
          isDemo: false,
        }],
      };
    });
  }

  root.CourseAnalytics = { build, sampleSessions, generalCategories: GENERAL_CATEGORIES, defaultCategories: CATEGORIES };
})(window);
