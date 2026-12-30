// 通用课程资料检索：英文词元 + 中文二元组，不含任何特定学校或课程的专有规则。
const STOP = new Set('为什么 怎么 如何 什么 哪些 哪个 吗 呢 的 了 是 与 和 及 有 在 对 本课程 课程 介绍 说明'.split(' '));
const ALIASES = [
  [/课时|课程时长|总课时/, '学时'],
  [/成绩|评分|考试|平时分|作业分|怎么考|如何考/, '考核 评价 成绩'],
  [/实验|动手实践|实践项目/, '实践 项目'],
  [/参考书|书目|推荐教材/, '参考书 教材'],
  [/版本控制|git/i, '版本控制 git 提交'],
  [/代码审查|代码评审|评审意见|pull request|合并请求/i, '代码评审 评审 合并请求'],
  [/开源许可证|许可协议|license/i, '开源许可证 许可证 MIT Apache'],
  [/持续集成|continuous integration|ci/i, '持续集成 CI 自动检查'],
  [/单元测试|自动化测试/, '测试 单元测试 集成测试'],
];
const SHORT_FOLLOWUP = /^(?:那|那么)(?:实践课|理论课|没命中|未命中|版本控制|许可证|它|这个|上述|该)[^？?。！!]{0,8}(?:呢)?[？?。！!]*$|^(?:这个|上述|它|该)(?:内容|问题|原因)?(?:呢)?[？?。！!]*$|^(?:继续|还有呢|为什么呢|怎么理解|然后呢|举个例子|举例|再说说|详细说说|能展开吗|有何区别|区别呢)[？?。！!]*$/iu;
const GENERIC = /^(你好|谢谢|再见|早上好|晚上好|在吗|你是谁|你能做什么)[？?。！!]*$/u;
const OFF_TOPIC = /天气|气温|下雨|足球|篮球|NBA|英超|世界杯|股票|股价|API\s*密钥|密钥|api\s*key|密码|token|写论文|新闻|电影|外卖|旅游/i;
const CONCEPTS = ['教学大纲', '课程目标', '学时分配', '学分', '理论课', '实践课', '期末考试', '评分标准', '考核方式', '版本控制', '代码评审', '开源许可证', '持续集成', '单元测试', '集成测试', '实践项目', '参考书'];

function tokens(text) {
  const normalized = String(text).toLowerCase().replace(/[‐‑‒–—]/g, '-');
  const out = new Set();
  for (const match of normalized.matchAll(/[a-z][a-z0-9+._-]*/g)) {
    if (match[0].length > 1) out.add(match[0]);
  }
  for (const run of normalized.matchAll(/[\u3400-\u9fff]+/g)) {
    const value = run[0];
    if (value.length === 1) out.add(value);
    else {
      for (let i = 0; i < value.length - 1; i++) out.add(value.slice(i, i + 2));
      for (const term of CONCEPTS) if (value.includes(term)) out.add(term);
    }
  }
  for (const [pattern, addition] of ALIASES) if (pattern.test(normalized)) {
    for (const item of tokensRaw(addition)) out.add(item);
  }
  for (const stop of STOP) out.delete(stop);
  return out;
}

function tokensRaw(text) {
  const out = [];
  for (const match of String(text).matchAll(/[a-z][a-z0-9+._-]*|[\u3400-\u9fff]+/gi)) {
    const value = match[0].toLowerCase();
    if (value.length === 1) out.push(value);
    else if (/^[\u3400-\u9fff]+$/u.test(value)) {
      for (let i = 0; i < value.length - 1; i++) out.push(value.slice(i, i + 2));
    } else out.push(value);
  }
  return out;
}

function getHistoryQuestions(history) {
  if (!Array.isArray(history)) return [];
  return history.slice(-6).map(item => typeof item === 'string' ? item : item?.question ?? '')
    .filter(value => typeof value === 'string' && value.trim()).slice(-1);
}

export function contextualQuestion(question, history = []) {
  const query = question.trim();
  const prior = SHORT_FOLLOWUP.test(query) ? getHistoryQuestions(history) : [];
  return prior.length ? `${prior.join(' ')} ${query}` : query;
}

export function isOutOfScopeQuestion(question) {
  return GENERIC.test(question.trim()) || OFF_TOPIC.test(question);
}

export function createRetriever(chunks) {
  const docs = (Array.isArray(chunks) ? chunks : []).filter(d => d && typeof d.text === 'string' && typeof d.id === 'string');
  const docTokens = docs.map(d => tokenCounts(`${d.title || ''} ${d.section || ''} ${d.text}`));
  const avgLength = docTokens.reduce((sum, t) => sum + t.size, 0) / Math.max(1, docs.length);
  const df = new Map();
  for (const terms of docTokens) for (const term of terms.keys()) df.set(term, (df.get(term) || 0) + 1);

  function search(question, { history = [], limit = 6 } = {}) {
    if (typeof question !== 'string' || !question.trim() || GENERIC.test(question.trim()) || OFF_TOPIC.test(question)) return [];
    const query = contextualQuestion(question, history);
    const terms = tokens(query);
    if (!terms.size) return [];
    const topicTerms = topicTokens(terms, df);
    if (!topicTerms.length) return [];
    const maxResults = Math.max(1, Math.min(6, Math.floor(Number(limit) || 6)));
    const scored = [];
    for (let i = 0; i < docs.length; i++) {
      const words = docTokens[i];
      const bodyTerms = tokenCounts(docs[i].text);
      const topicMatches = topicTerms.filter(term => bodyTerms.has(term));
      if (!topicMatches.length) continue;
      let score = 0;
      for (const term of terms) {
        if (!words.has(term)) continue;
        const idf = Math.log(1 + (docs.length - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));
        const tf = words.get(term);
        const length = Math.max(1, words.size);
        score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * length / Math.max(1, avgLength)));
      }
      if (topicTerms.length > 1 && topicMatches.length / topicTerms.length < 0.15) continue;
      if (score >= 0.8) scored.push({ ...docs[i], score });
    }
    scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return scored.slice(0, maxResults).map(({ id, title, section, locator, text, sourceId, sourceFile, score, teachingTopic, teachingPoint }) => ({
      id, title, section, locator, text: text.slice(0, 1500), sourceId, sourceFile, score,
      ...(teachingTopic ? { teachingTopic, teachingPoint } : {}),
    }));
  }
  return { search };
}

export function tokenFrequencies(text) {
  const counts = new Map();
  const add = token => { if (!STOP.has(token)) counts.set(token, (counts.get(token) || 0) + 1); };
  for (const token of tokensRaw(text)) add(token);
  const normalized = String(text).toLowerCase();
  for (const term of CONCEPTS) {
    for (const _match of normalized.matchAll(new RegExp(term, 'g'))) add(term);
  }
  for (const [pattern, addition] of ALIASES) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    for (const match of normalized.matchAll(new RegExp(pattern.source, flags))) {
      for (const token of tokensRaw(addition)) if (token !== match[0].toLowerCase()) add(token);
    }
  }
  return counts;
}

const tokenCounts = tokenFrequencies;

function topicTokens(queryTerms, corpusFrequency) {
  // 仅依据当前载入资料筛选词汇，不设置课程专用白名单。
  return [...queryTerms].filter(term => corpusFrequency.has(term) && !STOP.has(term));
}
