import { createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { inflateRawSync } from 'node:zlib';
import { readSessionCookie } from './accounts-api.mjs';
import { completeChat, parseJsonContent } from '../worker/model-client.mjs';
import { DESIGN_SYSTEM_PROMPT, fallbackDraft, normalizeDraft } from './course-api.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const PROPOSAL_TTL = 5 * 60 * 1000;
const ROSTER_TTL = 10 * 60 * 1000;
const responseHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const scryptAsync = promisify(scrypt);
const INTENTS = new Set(['brief', 'unsubmitted', 'student_score', 'assessment_stats', 'list_students', 'list_courses', 'list_classes', 'syllabus', 'lesson_plan', 'set_score', 'delete_score', 'batch_score', 'create_class', 'create_student', 'create_course', 'help']);
const RISK_META = {
  create_course: { level: 'medium', label: '中风险 · 建课', impact: '会新建课程、课程目标、考核点和课程资料，不改动已有课程。' },
  create_class: { level: 'low', label: '低风险 · 新增', impact: '只会新增一个空班级，不改动已有名单。' },
  create_student: { level: 'medium', label: '中风险 · 账号', impact: '会创建可登录账号并加入班级，初始密码只显示一次。' },
  batch_score: { level: 'high', label: '高风险 · 成绩', impact: '会同时改写多名学生的成绩，并影响课程目标达成度。' },
  set_score: { level: 'high', label: '高风险 · 成绩', impact: '会改写学生成绩，并影响课程目标达成度。' },
  delete_score: { level: 'high', label: '高风险 · 成绩', impact: '会删除成绩记录，并影响课程目标达成度。' },
};
function riskOf(type) { return RISK_META[type] || { level: 'high', label: '高风险 · 写入', impact: '会写入业务数据。' }; }
function proposalCard(id, type, summary, action) {
  const risk = riskOf(type);
  return { id, type, summary, action, risk: risk.level, riskLabel: risk.label, impact: risk.impact };
}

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
    fail(403, 'cross_origin', '请从教学工作台提交请求。');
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
function compact(value) { return String(value || '').replace(/\s+/g, '').toLowerCase(); }
function editDistance(left, right) {
  const a = [...String(left || '')];
  const b = [...String(right || '')];
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}
function pct(value) { return value === null || value === undefined || !Number.isFinite(Number(value)) ? '—' : (Number(value) * 100).toFixed(1) + '%'; }
function round(value, digits = 1) { const base = 10 ** digits; return Math.round(Number(value) * base) / base; }

function classCode(name) {
  const alnum = (String(name || '').match(/[A-Za-z0-9]+/g) || []).join('').toLowerCase();
  if (alnum) return alnum.slice(0, 12);
  return 'c' + createHash('sha1').update(String(name || 'class')).digest('hex').slice(0, 5);
}

function normalizeUsername(value) {
  const candidate = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 32);
  return candidate.length >= 3 ? candidate : '';
}

function makePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(9);
  let suffix = '';
  for (const byte of bytes) suffix += alphabet[byte % alphabet.length];
  return 'Edu@' + suffix;
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return { passwordSalt: salt.toString('base64url'), passwordHash: hash.toString('base64url') };
}

async function hashInBatches(items, work, limit = 4) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await work(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---- 轻量 Excel / CSV 解析：不引入第三方依赖，覆盖 .xlsx 与粘贴表格 ----------

function readZipEntries(buffer) {
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65558); index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) { eocd = index; break; }
  }
  if (eocd < 0) throw new Error('invalid_zip');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, method === 0 ? raw : method === 8 ? inflateRawSync(raw) : Buffer.alloc(0));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function xmlUnescape(value) {
  return String(value || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

function sharedStrings(xml) {
  const values = [];
  const blockRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let block;
  while ((block = blockRe.exec(xml))) {
    const parts = [];
    const textRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let part;
    while ((part = textRe.exec(block[1]))) parts.push(xmlUnescape(part[1]));
    values.push(parts.join(''));
  }
  return values;
}

function columnIndex(ref) {
  const letters = String(ref || '').match(/^[A-Z]+/i)?.[0]?.toUpperCase() || 'A';
  let value = 0;
  for (const letter of letters) value = value * 26 + (letter.charCodeAt(0) - 64);
  return value - 1;
}

function parseSheet(xml, shared) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch;
  while ((rowMatch = rowRe.exec(xml))) {
    const cells = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const attrs = cellMatch[1];
      const inner = cellMatch[2] || '';
      const ref = /\br="([^"]+)"/.exec(attrs)?.[1] || '';
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] || '';
      let value = '';
      if (type === 'inlineStr') {
        value = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(match => xmlUnescape(match[1])).join('');
      } else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1] || '';
        value = type === 's' ? (shared[Number(raw)] ?? '') : xmlUnescape(raw);
      }
      const index = columnIndex(ref);
      while (cells.length < index) cells.push('');
      cells[index] = String(value).trim();
    }
    if (cells.some(cell => cell !== '')) rows.push(cells);
    if (rows.length >= 400) break;
  }
  return rows;
}

function parseXlsx(buffer) {
  const entries = readZipEntries(buffer);
  const workbook = entries.get('xl/workbook.xml')?.toString('utf8') || '';
  const rels = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const sheetId = /<sheet\b[^>]*r:id="([^"]+)"/.exec(workbook)?.[1] || '';
  const target = sheetId ? new RegExp('<Relationship\\b[^>]*Id="' + sheetId.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&') + '"[^>]*Target="([^"]+)"').exec(rels)?.[1] || '' : '';
  const candidates = [target, 'xl/worksheets/sheet1.xml', ...entries.keys()].filter(Boolean);
  let sheetXml = '';
  for (const name of candidates) {
    const normalized = String(name).replace(/^\/?xl\//, 'xl/').replace(/^xl\/\.\.\//, 'xl/');
    if (entries.has(normalized)) { sheetXml = entries.get(normalized).toString('utf8'); break; }
    if (entries.has(name)) { sheetXml = entries.get(name).toString('utf8'); break; }
  }
  if (!sheetXml) throw new Error('xlsx_sheet_missing');
  const shared = sharedStrings(entries.get('xl/sharedStrings.xml')?.toString('utf8') || '');
  return parseSheet(sheetXml, shared);
}

function parseDelimited(input) {
  const source = String(input || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const firstLine = source.split('\n').find(line => line.trim()) || '';
  const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (char === '\n') { row.push(cell.trim()); cell = ''; if (row.some(item => item !== '')) rows.push(row); row = []; }
    else cell += char;
  }
  row.push(cell.trim());
  if (row.some(item => item !== '')) rows.push(row);
  return rows;
}

const HEADER_ALIASES = {
  name: ['姓名', '学生姓名', '学生名字', '名字', '学生', 'name', 'studentname', 'student'],
  studentId: ['学号', '学生学号', '编号', 'studentid', 'studentno', 'sid', 'id'],
  username: ['账号', '用户名', '登录名', '登录账号', 'username', 'account', 'login'],
  className: ['班级', '班级名称', '行政班', 'class', 'classname'],
};

function normalizeHeader(value) {
  return compact(value).replace(/[（）()：:·._-]/g, '');
}
function headerKey(value) {
  const normalized = normalizeHeader(value);
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some(alias => normalizeHeader(alias) === normalized)) return key;
  }
  return '';
}
function tableToRoster(rows) {
  let headerIndex = -1;
  let mapping = {};
  for (let index = 0; index < Math.min(rows.length, 8); index += 1) {
    const current = {};
    rows[index].forEach((cell, column) => { const key = headerKey(cell); if (key && current[key] === undefined) current[key] = column; });
    if (current.name !== undefined) { headerIndex = index; mapping = current; break; }
  }
  if (headerIndex < 0) fail(400, 'roster_header_missing', '没有找到姓名列。请把表头写成“姓名”“学号”“账号”等常见名称。');
  const data = [];
  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    const name = oneLine(row[mapping.name], 40);
    if (!name) continue;
    data.push({
      displayName: name,
      studentId: mapping.studentId !== undefined ? oneLine(row[mapping.studentId], 40) : '',
      username: mapping.username !== undefined ? oneLine(row[mapping.username], 40) : '',
      className: mapping.className !== undefined ? oneLine(row[mapping.className], 60) : '',
    });
    if (data.length >= 300) break;
  }
  if (!data.length) fail(400, 'roster_empty', '表格里没有可导入的学生行。');
  return data;
}

function rosterClassFromFilename(filename) {
  const base = String(filename || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return base.slice(0, 40) || '导入班级';
}

// ---- 教学查询与动作 ---------------------------------------------------------

function intentText(message) {
  return String(message || '')
    .replace(/成级/g, '成绩').replace(/分树/g, '分数').replace(/作页/g, '作业')
    .replace(/教按/g, '教案').replace(/大刚/g, '大纲').replace(/知时/g, '知识')
    .replace(/学声/g, '学生').replace(/学升/g, '学生');
}

function extractScore(message) {
  const patterns = [
    /(?:改成|改为|修改为|换成|录入|登记|设置为|设为|记为|记成|打分为|给(?:他|她)?(?:打)?)\s*(-?\d{1,3}(?:\.\d+)?)\s*分?/,
    /(-?\d{1,3}(?:\.\d+)?)\s*分(?:的|成绩|分数)?/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(String(message || ''));
    if (match && Number.isFinite(Number(match[1]))) return Number(match[1]);
  }
  return null;
}

function extractBatchScores(message, students = [], assessment = null) {
  const source = String(message || '');
  const max = Number(assessment?.maxScore) > 0 ? Number(assessment.maxScore) : 100;
  const rows = new Map();
  const add = (name, score) => {
    const student = findStudent(name, students);
    const value = Number(score);
    if (!student || !Number.isFinite(value) || value < 0 || value > max) return;
    rows.set(student.id, { student, studentId: student.id, displayName: student.displayName, score: value });
  };
  const pair = /([\u4e00-\u9fa5·]{2,8})\s*(?:和|与|、|,|，)\s*([\u4e00-\u9fa5·]{2,8})[^0-9]{0,14}(-?\d{1,3}(?:\.\d+)?)(?!\d)/g;
  for (const match of source.matchAll(pair)) { add(match[1], match[3]); add(match[2], match[3]); }
  const escape = value => String(value || '').replace(/[.*+?^()|[\]\\]/g, '\\$&');
  for (const student of students) {
    const keys = [student.displayName, student.username].filter(Boolean).map(escape);
    if (!keys.length) continue;
    const pattern = new RegExp('(?:' + keys.join('|') + ')\\s*(?:的)?\\s*[^0-9]{0,10}?(-?\\d{1,3}(?:\\.\\d+)?)\\s*分?', 'g');
    for (const match of source.matchAll(pattern)) {
      const before = source.slice(Math.max(0, match.index - 5), match.index);
      if (/学号|账号|编号/.test(before)) continue;
      add(student.displayName, match[1]);
    }
  }
  return [...rows.values()];
}

function extractClassName(message) {
  const source = oneLine(message, 200);
  const patterns = [
    /(?:新建|创建|开|建|成立)(?:一个|个)?(?:班级|班)\s*[：:，,]?\s*(?:叫|名为|名称是|名字是)?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,30}?班)/,
    /(?:班级|班)\s*(?:叫|名为|名称是)\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,30}班)/,
    /(?:新建|创建|开|建|成立)(?:一个|个)?(?:班级|班)\s*[：:，,]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,30})/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(source);
    if (match) return match[1].replace(/[吧呢啊呀。！？!?]+$/g, '').trim().slice(0, 40);
  }
  return '';
}

function extractCourseTitle(message) {
  const source = oneLine(message, 300);
  const patterns = [
    /《([^》]{2,40})》/,
    /(?:新建|创建|开设|开|建|设立|设计|做)(?:一门|一个|门|个)?\s*(?:课程|课)\s*[：:，,]?\s*(?:叫|名为|名称是|名字是)?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·+\- ]{2,40}?)(?=$|[，。；;、！!？?\s]|课程|课)/,
    /(?:新建|创建|开设|开|建|设立|设计|做)(?:一门|一个|门|个)?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·+\- ]{2,40}?)(?:这门)?(?:课程|课)(?=$|[，。；;、！!？?\s])/,
    /课程(?:名称|名字)\s*[：:，,]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·+\- ]{2,40})/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(source);
    if (!match) continue;
    const title = oneLine(match[1], 60)
      .replace(/^[《「“\"']+|[》」”\"']+$/g, '')
      .replace(/^(?:叫|名为|名称是|名字是)\s*/, '')
      .replace(/(?:这门|一门|一个)?(?:课程|课)$/g, '')
      .replace(/[，。；;、：:]+$/g, '')
      .trim();
    if (title.length >= 2 && !/^(?:一门|一个|门|个|一节|课程|课)$/.test(title)) return title.slice(0, 60);
  }
  return '';
}

function courseBrief(message, title) {
  const source = oneLine(message, 300);
  const index = title ? source.indexOf(title) : -1;
  let rest = '';
  if (index >= 0) {
    rest = source.slice(index + title.length);
  } else {
    const marker = /(?:课程|课)/.exec(source);
    if (marker) rest = source.slice(marker.index + marker[0].length);
  }
  rest = rest.replace(/^[\s，,：:、；;。.!！?？\-]+/, '').trim();
  return rest.length >= 4 ? rest.slice(0, 200) : '';
}

function plannedIntentAllowed(intent, source) {
  const value = compact(source);
  if (!intent) return false;
  // 写操作必须能从原话里找到明确动作，避免模型把“成绩”之类短词误判成建课/建班。
  if (intent === 'create_course') return /课程|课/.test(value) && /建|创建|开设|设立|设计|开课|建课/.test(value);
  if (intent === 'create_class') return /班/.test(value) && /建|创建|开|成立/.test(value);
  if (intent === 'create_student') return /学生|账号/.test(value) && /建|创建|新增|添加|开/.test(value);
  if (intent === 'set_score' || intent === 'delete_score' || intent === 'batch_score') return /成绩|分数|得分|\d/.test(value);
  return true;
}

function matchClass(message, classes) {
  const value = compact(message);
  let best = null;
  for (const classroom of Array.isArray(classes) ? classes : []) {
    const name = compact(classroom.name);
    if (name.length < 2 || !value.includes(name)) continue;
    if (!best || name.length > best.length) best = { classroom, length: name.length };
  }
  return best?.classroom || null;
}

function extractStudentDraft(message) {
  const source = oneLine(message, 200);
  const displayName = (/(?:给|为|帮)\s*([\u4e00-\u9fa5·]{2,6})\s*(?:建|创建|开|新增|添加|加)/.exec(source) || [])[1]
    || (/(?:创建|新增|添加|建)(?:一个|个)?学生(?:账号)?\s*[：:，,]?\s*([\u4e00-\u9fa5·]{2,6})/.exec(source) || [])[1]
    || '';
  const studentId = (/(?:学号|编号|工号)\s*[：:，,]?\s*([A-Za-z0-9]{4,20})/.exec(source) || [])[1] || '';
  const className = (/(?:加入|加到|放入|分到|班级)\s*[：:，,]?\s*([\u4e00-\u9fa5A-Za-z0-9]{2,30}班)/.exec(source) || [])[1] || '';
  const username = (/(?:账号|用户名)\s*[：:，,]?\s*([A-Za-z0-9_.-]{3,32})/.exec(source) || [])[1] || '';
  return { displayName: displayName.trim(), studentId: studentId.trim(), className: className.trim(), username: username.trim() };
}

export function detectIntent(message, context = {}) {
  const source = intentText(message);
  const value = compact(source);
  const student = context.student;
  const assessment = context.assessment;
  const students = Array.isArray(context.students) ? context.students : [];
  const number = extractScore(source);
  const hasScoreWord = /成绩|分数|得分|分$|分\b/.test(value);
  const hasAction = /改成|改为|修改为|换成|录入|登记|设置为|设为|记为|记成|打分为|给.*分/.test(value);
  const batch = assessment ? extractBatchScores(source, students, assessment) : [];
  if (batch.length >= 2) return { intent: 'batch_score', confidence: 'high', rows: batch };
  if (/删除|删掉|清除|清空|移除/.test(value) && /成绩|分数|得分/.test(value)) return { intent: 'delete_score', confidence: 'high' };
  if ((/名单|excel|表格/.test(value) && /导入|上传|批量|生成/.test(value))
    || /批量.{0,6}(建班|学生|账号)/.test(value)
    || /(导入|上传).{0,8}(名单|学生|账号)/.test(value)
    || /学生账号.{0,6}(批量|导入)/.test(value)) return { intent: 'help', confidence: 'high', hint: 'roster' };
  const courseTitle = extractCourseTitle(source);
  if (courseTitle && /(?:新建|创建|开设|开|建|设立|设计|做)/.test(value)
    && !/大纲|教案|讲义|资料|怎么讲|课堂|教学环节|教学设计/.test(value)
    && !/(?:一|两|三|四|五|\d+)\s*节课/.test(value)) {
    return { intent: 'create_course', confidence: 'high', courseTitle };
  }
  if ((/(?:新建|创建|开设|设立|设计|做|开|建).{0,8}(?:课程|一门课)/.test(value) || /建课|开课/.test(value))
    && !/大纲|教案|讲义|资料|怎么讲|课堂|教学环节|教学设计/.test(value)
    && !/(?:一|两|三|四|五|\d+)\s*节课/.test(value)) {
    return { intent: 'create_course', confidence: 'medium', courseTitle: '' };
  }
  if (/(新建|创建|开|建|成立).{0,6}(班级|班)/.test(value) || /班级.{0,4}(新建|创建)/.test(value)) {
    const name = extractClassName(source);
    return { intent: 'create_class', confidence: name ? 'high' : 'medium', className: name };
  }
  const studentDraft = extractStudentDraft(source);
  if ((/(建|创建|新增|添加|开).{0,8}(账号|号)/.test(value) || /账号.{0,8}(学生|建|创建)/.test(value) || /(创建|新增|添加|建).{0,3}学生/.test(value)) && (studentDraft.displayName || /学生/.test(value))) {
    return { intent: 'create_student', confidence: studentDraft.displayName ? 'high' : 'medium', ...studentDraft };
  }
  if (hasAction && number !== null && (assessment || /成绩|分数|得分/.test(value))) return { intent: 'set_score', confidence: 'high', score: number };
  if (/未交|没交|没提交|未提交|缺交|没做|未完成|没写|没有交|欠交|未录|没录|还没弄/.test(value)) return { intent: 'unsubmitted', confidence: 'high' };
  const mentionsStudent = students.some(item => {
    const name = compact(item.displayName);
    const account = compact(item.username);
    return (name.length >= 2 && value.includes(name)) || (account.length >= 3 && value.includes(account));
  }) || Boolean(context.studentMatched) || /他|她|该生|这名学生/.test(value);
  if (mentionsStudent && /成绩|分数|得分|多少分|考了|考得怎么样|几分|分$/.test(value)) return { intent: 'student_score', confidence: 'high' };
  if ((/平均分|最高分|最低分|成绩分布|分布|及格率|提交率|录入率|完成率|答题|分析|统计/.test(value) && (assessment || /作业|考试|成绩|分数|期末|期中|实验|项目|全班|这次/.test(value)))
    || (/情况如何|考得怎么样|优秀率/.test(value) && /作业|考试|成绩|分数|期末|期中|实验|项目|全班|这次/.test(value))) return { intent: 'assessment_stats', confidence: 'high' };
  if (/简报|概况|概览|汇总|今天|今日|进度|整体|最近怎么样|有什么情况|作业提交|班级情况/.test(value)) return { intent: 'brief', confidence: /简报|概况|概览|汇总|今天|今日|班级情况/.test(value) ? 'high' : 'medium' };
  if (/有多少人|多少人|多少学生|几个学生|学生名单|名单|学生列表|列出.*学生|班级人数|班里.*学生/.test(value)) return { intent: 'list_students', confidence: 'high' };
  if (/课程列表|列出.*课程|所有课程|哪些课程|有什么课|课程有哪些|几门课|教哪几门/.test(value)) return { intent: 'list_courses', confidence: 'high' };
  if (/班级列表|哪些班|几个班|所有班级|带哪些班/.test(value)) return { intent: 'list_classes', confidence: 'high' };
  if (/备课|教案|教学设计|课堂活动|设计.*(课|教学)|结合.*(时事|热点|思政)|怎么讲/.test(value)
    && !/大纲|讲义|教材/.test(value)) return { intent: 'lesson_plan', confidence: 'high' };
  if (/大纲|讲义|教材|资料|第.*章|章节|知识点/.test(value)) return { intent: 'syllabus', confidence: hasScoreWord ? 'medium' : 'high' };
  return { intent: 'help', confidence: 'low' };
}

function findStudent(message, students) {
  const value = compact(message);
  let best = null;
  for (const student of students) {
    for (const key of [student.displayName, student.username]) {
      const normalized = compact(key);
      if (!normalized || normalized.length < 2) continue;
      if (value.includes(normalized) && (!best || normalized.length > best.length)) best = { student, length: normalized.length };
    }
  }
  if (best) return best.student;
  // 鲁棒性：姓名打错一个字时，只有唯一候选才采用，避免把其他学生误配进来。
  const chars = [...value];
  const candidates = new Map();
  for (const student of students) {
    const normalized = compact(student.displayName);
    const keyChars = [...normalized];
    if (keyChars.length < 2 || keyChars.length > 4) continue;
    for (let index = 0; index + keyChars.length <= chars.length; index += 1) {
      if (editDistance(chars.slice(index, index + keyChars.length).join(''), normalized) === 1) {
        candidates.set(student.id, student);
        break;
      }
    }
  }
  return candidates.size === 1 ? [...candidates.values()][0] : null;
}

function findAssessment(message, assessments) {
  const value = compact(message);
  let best = null;
  for (const assessment of assessments) {
    const name = compact(assessment.name);
    if (name && value.includes(name) && (!best || name.length > best.length)) best = { assessment, length: name.length };
  }
  if (best) return best.assessment;
  const aliases = [
    ['期末', /期末|期末考|final/], ['期中', /期中|midterm/], ['实验', /实验|上机|实践|lab/],
    ['项目', /项目|课程设计|大作业|project/], ['测验', /测验|小测|quiz/], ['作业', /作业|homework/],
    ['课堂', /课堂|参与|考勤|participation/],
  ];
  for (const [label, pattern] of aliases) {
    if (!pattern.test(value)) continue;
    const match = assessments.find(item => item.name.includes(label) || compact(item.kind) === compact(label));
    if (match) return match;
  }
  return assessments.length === 1 ? assessments[0] : null;
}

function searchDocuments(message, documents) {
  const value = compact(message);
  const chapter = /第\s*([一二三四五六七八九十百\d]+)\s*章/.exec(message)?.[0] || '';
  const keywords = String(message || '').split(/[\s,，。；;：:、?？!！]+/).map(item => item.trim()).filter(item => item.length >= 2 && !/帮我|看看|一下|课程|老师|教学|内容|资料/.test(item));
  const scored = documents.map(doc => {
    let score = 0;
    if (chapter && (compact(doc.title).includes(compact(chapter)) || compact(doc.section).includes(compact(chapter)))) score += 80;
    for (const keyword of keywords) {
      const token = compact(keyword);
      if (token.length < 2) continue;
      if (compact(doc.title).includes(token)) score += 20;
      if (compact(doc.section).includes(token)) score += 12;
      if (compact(doc.text).includes(token)) score += Math.min(8, Math.floor((compact(doc.text).split(token).length - 1) / 2));
    }
    return { doc, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, 3).map(item => item.doc);
}

function scoreIndex(scores) {
  const map = new Map();
  for (const row of scores) map.set(row.assessmentId + '|' + row.userId, Number(row.score));
  return map;
}

function assessmentStats(students, assessment, scoreMap) {
  const values = students.map(student => scoreMap.get(assessment.id + '|' + student.id)).filter(value => Number.isFinite(value));
  if (!values.length) return { count: 0, average: null, max: null, min: null, passRate: null, distribution: [0, 0, 0, 0, 0], missing: students.length };
  const sum = values.reduce((total, value) => total + value, 0);
  const distribution = [0, 0, 0, 0, 0];
  for (const value of values) {
    if (value >= 90) distribution[0] += 1;
    else if (value >= 80) distribution[1] += 1;
    else if (value >= 70) distribution[2] += 1;
    else if (value >= 60) distribution[3] += 1;
    else distribution[4] += 1;
  }
  return {
    count: values.length, average: round(sum / values.length), max: Math.max(...values), min: Math.min(...values),
    passRate: round(values.filter(value => value >= 60).length / values.length, 3), distribution, missing: students.length - values.length,
  };
}

function helpPayload() {
  return {
    reply: '我可以直接用自然语言帮你处理教学事务。查询会立即返回；修改、删除和批量建班会先给出确认卡片，只有你确认后才执行。',
    list: {
      title: '可以这样说',
      items: [
        '“今天一班作业提交情况怎么样？”——班级简报',
        '“还有谁没交平时作业？”——未交名单',
        '“合成学生甲平时作业多少分？”——学生成绩',
        '“Web 课程期末成绩分布怎么样？”——考核点分析',
        '“第三章教学大纲发我看看”——章节资料',
        '“帮我生成第三章教案，结合最近的人工智能热点”——教学设计',
        '“把合成学生甲平时作业改成 85 分”——修改成绩（需确认）',
        '“合成学生甲 80、合成学生乙 90”——批量修改成绩（需确认）',
        '“删除合成学生甲的课程项目成绩”——删除成绩（需确认）',
        '“建一个班，叫计算机2305班”——创建班级（需确认）',
        '“给合成学生甲建账号，学号DEMO003”——创建学生账号（需确认）',
        '“帮我建一门人工智能导论课程”——生成课程草案（需确认）',
        '“那合成学生乙呢？”——接着上一句继续追问',
      ],
    },
    meta: '规则识别 + 模型语义规划；未配置模型时常见说法仍可直接执行。',
  };
}

function clarifyPayload(message, context = {}) {
  const value = compact(message);
  if (!/成绩|分数|得分|学生|班级|课程|作业|名单|教案|大纲|统计|建|创建|改|删|查|看/.test(value)) return null;
  const student = context.student;
  const assessment = context.assessment;
  const options = [];
  const add = (label, prompt) => {
    if (!label || !prompt || options.some(item => item.label === label)) return;
    options.push({ label, prompt });
  };
  if (student && assessment) {
    add('查 ' + student.displayName + ' 的' + assessment.name, student.displayName + '的' + assessment.name + '多少分？');
    add('改 ' + student.displayName + ' 的' + assessment.name, '把' + student.displayName + '的' + assessment.name + '改成 60 分');
  }
  if (assessment) {
    add('看' + assessment.name + '成绩分布', assessment.name + '成绩分布怎么样？');
    add('查未交' + assessment.name + '名单', '还有谁没交' + assessment.name + '？');
  }
  if (student) add('查 ' + student.displayName + ' 的成绩', student.displayName + '的成绩怎么样？');
  add('看今天班级简报', '今天班级作业提交情况怎么样？');
  add('生成第三章教案', '帮我生成第三章教案');
  add('新建一门课程', '帮我建一门人工智能导论课程');
  add('所有课程', '列出课程');
  return {
    reply: '我还不能确定你想查什么或改什么。可以用更具体的一句话说明，或点下面最接近的一项；现在没有执行任何操作。',
    clarify: { question: '你想做哪件事？', options: options.slice(0, 4) },
    meta: '需要澄清 · 未修改数据',
  };
}

function studentScoreClarify(context = {}) {
  const options = (context.students || []).slice(0, 3).map(student => ({
    label: '查 ' + student.displayName + ' 的成绩',
    prompt: student.displayName + '的成绩怎么样？',
  }));
  if (context.assessment) {
    options.push({ label: '看' + context.assessment.name + '成绩分布', prompt: context.assessment.name + '成绩分布怎么样？' });
  }
  return {
    reply: '请告诉我要查询的学生姓名或账号；也可以直接点下面的一位学生。',
    clarify: { question: '要查哪位学生的成绩？', options: options.slice(0, 4) },
    meta: '需要澄清 · 未修改数据',
  };
}

function renderBrief(course, students, assessments, scoreMap) {
  const rows = assessments.map(assessment => {
    const stats = assessmentStats(students, assessment, scoreMap);
    return [assessment.name, stats.count + ' / ' + students.length, stats.average === null ? '—' : String(stats.average), pct(stats.average === null ? null : stats.average / assessment.maxScore), String(stats.missing)];
  });
  const scored = students.filter(student => assessments.some(assessment => scoreMap.has(assessment.id + '|' + student.id))).length;
  return {
    reply: '《' + course.title + '》' + (course.className ? '（' + course.className + '）' : '') + '当前有 ' + students.length + ' 名学生、' + assessments.length + ' 个考核点。下面按成绩表汇总；成绩表没有记录提交时间，“未提交”按未录成绩近似。',
    cards: [
      { label: '学生人数', value: String(students.length), note: course.className || '课程未绑定班级' },
      { label: '已有成绩', value: scored + ' / ' + students.length, note: '至少录入一项成绩' },
      { label: '考核点', value: String(assessments.length), note: '过程性 + 终结性' },
    ],
    table: { headers: ['考核点', '已录 / 应录', '平均分', '平均得分率', '未提交'], rows },
    meta: '按成绩表统计 · 未录成绩不等于真实缺交',
  };
}

function renderUnsubmitted(students, assessments, selected, scoreMap) {
  if (!selected) {
    const rows = assessments.map(assessment => {
      const missing = students.filter(student => !scoreMap.has(assessment.id + '|' + student.id)).length;
      return [assessment.name, String(missing), missing ? '有未录名单' : '已全部录入'];
    });
    return {
      reply: '你想查哪个考核点？下面是各考核点尚未录入成绩的人数。也可以直接说“还有谁没交平时作业”。',
      table: { headers: ['考核点', '未提交人数', '状态'], rows },
      meta: '未录成绩按未提交近似',
    };
  }
  const missing = students.filter(student => !scoreMap.has(selected.id + '|' + student.id));
  return {
    reply: missing.length
      ? '“' + selected.name + '”还有 ' + missing.length + ' 人没有录入成绩，下面按未提交列出。'
      : '“' + selected.name + '”已经为全部 ' + students.length + ' 名学生录入成绩。',
    list: missing.length ? { title: '未提交 / 未录成绩名单', items: missing.map(student => student.displayName + '（' + student.username + '）') } : undefined,
    table: { headers: ['考核点', '应录', '未录'], rows: [[selected.name, String(students.length), String(missing.length)]] },
    meta: '未录成绩按未提交近似',
  };
}

function renderStudentScore(course, student, assessments, scoreMap) {
  const rows = assessments.map(assessment => {
    const score = scoreMap.get(assessment.id + '|' + student.id);
    return [assessment.name, Number.isFinite(score) ? String(score) : '未录', String(assessment.maxScore), Number.isFinite(score) ? pct(score / assessment.maxScore) : '—'];
  });
  const rates = assessments.map(assessment => {
    const score = scoreMap.get(assessment.id + '|' + student.id);
    return Number.isFinite(score) ? score / assessment.maxScore : null;
  }).filter(value => value !== null);
  return {
    reply: student.displayName + ' 的《' + course.title + '》成绩如下。' + (rates.length ? '已录成绩的平均得分率为 ' + pct(rates.reduce((sum, value) => sum + value, 0) / rates.length) + '，仅作参考。' : '目前还没有录入成绩。'),
    cards: [
      { label: '学生', value: student.displayName, note: student.username },
      { label: '已录考核点', value: rows.filter(row => row[1] !== '未录').length + ' / ' + assessments.length, note: '缺项不按 0 分自动补' },
    ],
    table: { headers: ['考核点', '成绩', '满分', '得分率'], rows },
    meta: '学生成绩查询 · 免确认',
  };
}

function renderAssessmentStats(students, assessment, scoreMap) {
  const stats = assessmentStats(students, assessment, scoreMap);
  if (!stats.count) return { reply: '“' + assessment.name + '”还没有录入任何成绩，暂时无法统计。', meta: '暂无数据' };
  return {
    reply: '“' + assessment.name + '”已有 ' + stats.count + ' 人成绩，平均 ' + stats.average + ' 分，及格率 ' + pct(stats.passRate) + '。成绩分布如下。',
    cards: [
      { label: '平均分', value: String(stats.average), note: '满分 ' + assessment.maxScore },
      { label: '最高 / 最低', value: stats.max + ' / ' + stats.min, note: '已录成绩' },
      { label: '及格率', value: pct(stats.passRate), note: '≥ 60% 得分率' },
    ],
    table: {
      headers: ['分数段', '人数', '占比'],
      rows: [
        ['90–100', String(stats.distribution[0]), pct(stats.distribution[0] / stats.count)],
        ['80–89', String(stats.distribution[1]), pct(stats.distribution[1] / stats.count)],
        ['70–79', String(stats.distribution[2]), pct(stats.distribution[2] / stats.count)],
        ['60–69', String(stats.distribution[3]), pct(stats.distribution[3] / stats.count)],
        ['0–59', String(stats.distribution[4]), pct(stats.distribution[4] / stats.count)],
      ],
    },
    meta: '还有 ' + stats.missing + ' 人未录成绩',
  };
}

function renderStudents(students, course) {
  return {
    reply: '《' + course.title + '》当前有 ' + students.length + ' 名学生。',
    list: {
      title: '学生名单',
      items: students.slice(0, 80).map((student, index) => (index + 1) + '. ' + student.displayName + '（' + student.username + '）'),
    },
    meta: students.length > 80 ? '仅显示前 80 人' : '课程学生名单',
  };
}

function renderCourses(courses) {
  return {
    reply: '你可以管理或查询 ' + courses.length + ' 门课程。',
    table: {
      headers: ['课程', '班级', '资料', '目标'],
      rows: courses.map(course => [course.title, course.className || '未绑定班级', String(course.documentCount), String(course.objectiveCount)]),
    },
    meta: '教师课程列表',
  };
}

function renderClasses(classes) {
  return {
    reply: '当前有 ' + classes.length + ' 个班级。',
    list: { title: '班级列表', items: classes.map(item => item.name) },
    meta: '按当前账号的班级授权',
  };
}

function renderSyllabus(course, documents) {
  if (!documents.length) return { reply: '在《' + course.title + '》的资料中没有找到对应章节或关键词。可以换一个章节名，或先在课程设计中补充资料。', meta: '未命中资料' };
  return {
    reply: '找到 ' + documents.length + ' 条相关资料，已摘录关键段落。',
    list: {
      title: '资料原文摘录',
      items: documents.map(doc => '《' + doc.title + '》' + (doc.section ? '（' + doc.section + '）' : '') + '：' + oneLine(doc.text, 360) + (doc.text.length > 360 ? '…' : '')),
    },
    meta: '来自课程资料库 · 免确认',
  };
}

function lessonPlanFallback(course, documents) {
  const sources = documents.length ? documents : [{ title: '课程资料', section: '', text: '当前课程暂无可用资料。' }];
  return {
    reply: '模型尚未配置，先给你一份可直接修改的教学设计骨架，并附上课程资料中的相关段落。时事结合部分需要配置模型后再自动生成。',
    list: {
      title: '教学设计骨架',
      items: [
        '一、课前：用 3 分钟案例导入，明确本次课要解决的问题。',
        '二、概念：结合资料讲解核心概念，给出正例与反例。',
        '三、活动：两人一组完成任务单，教师巡视并收集典型错误。',
        '四、反馈：用 5 道快速题检测，按错误类型现场讲评。',
        '五、作业：布置一道迁移应用题，要求写出分析过程。',
        '六、时事结合：配置模型后可自动匹配近期行业热点；当前建议从“' + sources[0].title + '”相关领域新闻中挑选，并标注来源。',
      ],
    },
    meta: '无模型模板 · 资料来源：' + sources.map(doc => doc.title).join('、'),
  };
}

function renderLessonPlan(course, plan) {
  const rows = (plan.schedule || []).map(item => [item.stage || '环节', item.minutes ? item.minutes + ' 分钟' : '—', item.detail || '']);
  const bullets = [];
  if (plan.objectives?.length) bullets.push('教学目标：' + plan.objectives.join('；'));
  if (plan.keyPoints?.length) bullets.push('重点：' + plan.keyPoints.join('；'));
  if (plan.currentEvents?.length) bullets.push('时事结合：' + plan.currentEvents.map(item => item.topic + '（' + (item.connection || '与课程概念关联') + '）').join('；'));
  if (plan.homework) bullets.push('作业：' + plan.homework);
  return {
    reply: '已为《' + course.title + '》生成教学设计草案。时事部分只作为课堂素材建议，具体日期、数字和政策表述请在使用前核实。',
    list: { title: plan.title || '教学设计草案', items: bullets },
    table: rows.length ? { headers: ['环节', '时长', '教学安排'], rows } : undefined,
    meta: 'AI 教学设计 · 需教师审核后使用',
  };
}

// ---- API ------------------------------------------------------------------

export function createTeachingApi({ store, origin, resolveUser, modelConfig, fetchImpl = fetch, now = () => Date.now() } = {}) {
  if (!store || !origin || !resolveUser) throw new TypeError('store, origin and resolveUser are required.');
  const proposals = new Map();
  const rosters = new Map();

  async function currentUser(request) {
    const user = await resolveUser(request);
    if (!user) fail(401, 'unauthorized', '请先登录。');
    const expected = request.headers.get('x-expected-user-id');
    if (expected && expected !== user.id) fail(409, 'identity_mismatch', '账号状态已变化，请刷新后重试。');
    if (!['teacher', 'admin'].includes(user.role)) fail(403, 'forbidden', '教学智能体仅对教师和管理员开放。');
    return user;
  }

  function ownedCourses(user) {
    return store.listCourses(user).filter(course => user.role === 'admin' || course.ownerId === user.id);
  }

  function chooseCourse(message, requestedId, user) {
    const courses = ownedCourses(user);
    if (!courses.length) return { courses, course: null };
    const direct = requestedId ? courses.find(course => course.id === requestedId) : null;
    const value = compact(message);
    let best = null;
    for (const course of courses) {
      const title = compact(course.title);
      const keys = [title, title.replace(/课程|原理|系统|开发|设计/g, '')].filter(key => key.length >= 2);
      for (const key of keys) if (value.includes(key) && (!best || key.length > best.length)) best = { course, length: key.length };
    }
    return { courses, course: best?.course || direct || courses[0] };
  }

  function courseContext(course) {
    const students = store.courseStudents(course.id);
    const assessments = store.courseAssessments(course.id);
    const scores = store.courseScores(course.id);
    return { students, assessments, scores, scoreMap: scoreIndex(scores), documents: store.courseContent(course.id) };
  }

  function classContext(user) {
    const classes = store.classesForUser(user);
    const seen = new Set();
    const students = [];
    for (const classroom of classes) {
      for (const student of store.classStudents(classroom.id)) {
        if (seen.has(student.id)) continue;
        seen.add(student.id);
        students.push(student);
      }
    }
    return { classes, students, assessments: [], scores: [], scoreMap: new Map(), documents: [] };
  }

  function latestUserText(history) {
    const turns = Array.isArray(history) ? history.slice(-8) : [];
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      if (turns[index]?.role === 'user' && typeof turns[index].text === 'string') return oneLine(turns[index].text, 800);
    }
    return '';
  }

  function followUpContext(message, history, context) {
    const value = oneLine(message, 800);
    const previous = latestUserText(history);
    // 只有明确的指代、追问或纯分数才承接上一句；避免“成绩”这类短名词被上一句建课语境污染。
    const brief = compact(value);
    const referential = /^(那|他|她|它|这个|该生|同上|还是|换成|改成|改为|多少|呢|再|又)/.test(brief) || /呢$/.test(brief);
    const scoreOnly = /^\d{1,3}(?:\.\d+)?\s*分?$/.test(brief);
    const short = brief.length <= 18 && (referential || scoreOnly);
    if (!previous || !short) return { previous: '', used: false };
    return {
      previous,
      used: true,
      student: findStudent(value, context.students || []) || findStudent(previous, context.students || []) || context.student,
      assessment: findAssessment(value, context.assessments || []) || findAssessment(previous, context.assessments || []) || context.assessment,
    };
  }

  function proposalSummary(type, course, student, assessment, score) {
    if (type === 'delete_score') return '删除《' + course.title + '》中 ' + student.displayName + ' 的“' + assessment.name + '”成绩。';
    return '把《' + course.title + '》中 ' + student.displayName + ' 的“' + assessment.name + '”成绩改为 ' + score + ' 分。';
  }

  async function planWithModel(message, course, context) {
    if (!modelConfig) return null;
    let settings;
    try { settings = modelConfig.settings(); } catch { return null; }
    if (!settings?.configured) return null;
    const studentNames = context.students.slice(0, 60).map(student => student.displayName).join('、');
    const assessmentNames = context.assessments.map(item => item.name).join('、');
    const prompt = [
      '你是教学管理智能体的意图解析器。只输出 JSON，不要解释。',
      '可选 intent：brief（班级简报）、unsubmitted（未交名单）、student_score（学生成绩）、assessment_stats（考核点统计）、list_students（学生名单）、list_courses（课程列表）、list_classes（班级列表）、syllabus（章节大纲）、lesson_plan（生成教案）、set_score（修改成绩）、delete_score（删除成绩）、batch_score（批量修改成绩）、create_class（创建班级）、create_student（创建学生账号）、create_course（新建课程）、help（无法判断）。',
      'JSON 字段：intent、student、assessment、score、chapter、className、courseTitle。没有的字段用空字符串或 null。新建课程时必须给出 courseTitle（课程名称），className 表示要发布到的班级。',
      '当前课程：' + course.title + '。考核点：' + assessmentNames + '。学生（部分）：' + studentNames + '。',
    ].join('\n');
    try {
      const result = await completeChat({
        settings,
        messages: [{ role: 'system', content: prompt }, { role: 'user', content: message }],
        maxTokens: 400, temperature: 0, json: true, timeoutMs: 15000, fetchImpl,
      });
      const raw = parseJsonContent(result.content);
      const intent = typeof raw?.intent === 'string' ? raw.intent.trim() : '';
      if (!INTENTS.has(intent)) return null;
      return {
        intent,
        studentName: oneLine(raw.student, 40),
        assessmentName: oneLine(raw.assessment, 40),
        score: Number.isFinite(Number(raw.score)) ? Number(raw.score) : null,
        chapter: oneLine(raw.chapter, 40),
        className: oneLine(raw.className, 60),
        courseTitle: oneLine(raw.courseTitle, 60),
      };
    } catch { return null; }
  }

  async function generateCourseDesign(title, description) {
    const fallbackInput = { title, subject: '', description, syllabus: '' };
    const fallback = fallbackDraft(fallbackInput);
    if (!modelConfig) return { design: fallback, fallback: true, notice: '当前未配置模型，已按通用模板生成课程草案。' };
    let settings;
    try { settings = modelConfig.settings(); } catch { settings = null; }
    if (!settings?.configured) return { design: fallback, fallback: true, notice: '当前模型尚未配置密钥，已按通用模板生成课程草案。' };
    try {
      const result = await completeChat({
        settings,
        messages: [
          { role: 'system', content: DESIGN_SYSTEM_PROMPT },
          { role: 'user', content: ['课程名称：' + title, '教师描述：' + (description || '（未提供，请依据课程名称生成可编辑草案，并在资料中说明需要教师补充讲义）')].join('\n') },
        ],
        maxTokens: 3000, temperature: 0.2, json: true, timeoutMs: 60000, fetchImpl,
      });
      const parsed = parseJsonContent(result.content);
      if (!parsed || typeof parsed !== 'object') return { design: fallback, fallback: true, notice: '模型输出格式不正确，已按通用模板生成课程草案。' };
      return { design: normalizeDraft(parsed, fallback), fallback: false, provider: settings.label || settings.provider || '', model: settings.model || '' };
    } catch (error) {
      return { design: fallback, fallback: true, notice: '模型生成失败，已按通用模板生成课程草案：' + (error?.message || '未知错误') };
    }
  }

  async function runAgent(message, requestedId, user, history = []) {
    const value = oneLine(message, 2000);
    if (!value) fail(400, 'empty_message', '请先输入要处理的教学事务。');
    const { courses, course } = chooseCourse(value, requestedId, user);
    const context = course ? courseContext(course) : classContext(user);
    const directStudent = findStudent(value, context.students);
    context.student = directStudent;
    context.studentMatched = Boolean(directStudent);
    context.assessment = findAssessment(value, context.assessments);
    const followUp = followUpContext(value, history, context);
    if (followUp.used) {
      context.student = followUp.student || context.student;
      context.studentMatched = Boolean(directStudent || followUp.student);
      context.assessment = followUp.assessment || context.assessment;
    }
    const detectionText = followUp.used ? followUp.previous + ' ' + value : value;
    let decision = detectIntent(detectionText, context);

    const needsPlanning = decision.hint !== 'roster' && (decision.intent === 'help'
      || decision.confidence === 'low'
      || (decision.confidence === 'medium' && !decision.hint));
    if (needsPlanning && course) {
      const planned = await planWithModel(detectionText, course, context);
      if (planned && plannedIntentAllowed(planned.intent, value)) {
        decision = {
          ...planned, intent: planned.intent, confidence: 'model',
          courseTitle: planned.courseTitle || decision.courseTitle || '',
          className: planned.className || decision.className || '',
        };
        if (planned.studentName) {
          const plannedStudent = findStudent(planned.studentName, context.students);
          if (plannedStudent) { context.student = plannedStudent; context.studentMatched = true; }
        }
        if (planned.assessmentName) context.assessment = findAssessment(planned.assessmentName, context.assessments) || context.assessment;
      }
    }

    if (decision.intent === 'help') {
      if (decision.hint === 'roster') {
        return { ...helpPayload(), meta: '批量建班请使用右侧“批量建班”面板：上传 Excel 名单，先解析预览，再确认创建。' };
      }
      const clarified = clarifyPayload(detectionText, context);
      if (clarified) return clarified;
      return helpPayload();
    }
    if (!course && !['list_courses', 'list_classes', 'create_course', 'create_class', 'create_student'].includes(decision.intent)) {
      return { reply: '当前账号还没有可管理的课程。请先在“课程设计”中创建课程，或让管理员分配课程。', meta: '未找到课程' };
    }
    if (decision.intent !== 'help') store.recordHabit(user.id, value, decision.intent);
    if (decision.intent === 'list_courses') return { ...renderCourses(courses), courseTitle: course?.title || '全部课程' };
    if (decision.intent === 'list_classes') return renderClasses(store.classesForUser(user));

    if (decision.intent === 'create_course') {
      const title = oneLine(decision.courseTitle, 60);
      if (!title) return { reply: '请告诉我新课程的名称，例如：“帮我建一门人工智能导论课程，发布到软件工程2304班”。', meta: '缺少课程名称' };
      const duplicate = ownedCourses(user).find(item => compact(item.title) === compact(title));
      if (duplicate) return { reply: '你已经有一门“' + duplicate.title + '”课程，可以直接在顶栏切换过去继续维护。', meta: '课程已存在' };
      const classes = store.classesForUser(user);
      let target = matchClass(detectionText, classes);
      if (!target && decision.className) target = classes.find(item => compact(item.name) === compact(decision.className)) || null;
      if (decision.className && !target) return { reply: '没有找到班级“' + decision.className + '”。可以先创建班级，或换一个已授权的班级。', meta: '班级不存在' };
      if (!target && course?.classId) target = classes.find(item => item.id === course.classId) || null;
      if (!target) target = classes[0] || null;
      const generated = await generateCourseDesign(title, courseBrief(detectionText, title));
      const design = generated.design;
      const id = randomUUID();
      proposals.set(id, {
        id, userId: user.id, type: 'create_course', title: design.title || title, design,
        classId: target?.id || null, className: target?.name || '', visibility: target ? 'class' : 'all', createdAt: now(),
      });
      const summary = '新建《' + (design.title || title) + '》课程'
        + (target ? '并发布到“' + target.name + '”' : '并对所有登录用户开放')
        + '，包含 ' + design.objectives.length + ' 个目标、' + design.assessments.length + ' 个考核点、' + design.documents.length + ' 条资料。';
      return {
        reply: '已生成《' + (design.title || title) + '》的课程草案。'
          + (generated.fallback ? '当前使用通用模板生成，教师确认后仍可在“课程设计”里继续完善。' : '课程目标、考核点和资料由模型生成，确认前请快速核对。')
          + (generated.notice ? generated.notice : ''),
        cards: [
          { label: '课程目标', value: String(design.objectives.length) + ' 个', note: design.objectives.map(item => item.code).join(' · ') },
          { label: '考核点', value: String(design.assessments.length) + ' 个', note: design.assessments.map(item => item.name).join('、') },
          { label: '课程资料', value: String(design.documents.length) + ' 条', note: target ? '发布到 ' + target.name : '所有登录用户可见' },
        ],
        proposal: proposalCard(id, 'create_course', summary, '新建课程'),
        meta: '中风险 · 二次确认后才会写入；5 分钟内有效',
      };
    }

    if (decision.intent === 'create_class') {
      const name = oneLine(decision.className, 40);
      if (!name) return { reply: '请告诉我新班级的名称，例如：“建一个班，叫计算机2305班”。', meta: '缺少班级名称' };
      if (store.findClassByName(name)) return { reply: '班级“' + name + '”已经存在，可以直接导入名单或在账号管理中分配成员。', meta: '班级已存在' };
      const id = randomUUID();
      proposals.set(id, { id, userId: user.id, type: 'create_class', className: name, createdAt: now() });
      return {
        reply: '将创建班级“' + name + '”，需要你确认。',
        proposal: proposalCard(id, 'create_class', '创建班级“' + name + '”。', '创建班级'),
        meta: '二次确认 · 5 分钟内有效',
      };
    }

    if (decision.intent === 'create_student') {
      const displayName = oneLine(decision.displayName, 40);
      if (!displayName) return { reply: '请告诉我学生姓名，例如：“给合成学生甲建账号，学号DEMO003”。', meta: '缺少学生姓名' };
      const classes = store.classesForUser(user);
      let target = null;
      if (decision.className) target = classes.find(item => compact(item.name) === compact(decision.className)) || null;
      else if (course?.classId) target = classes.find(item => item.id === course.classId) || null;
      else target = classes[0] || null;
      if (decision.className && !target) return { reply: '没有找到班级“' + decision.className + '”。可以先说“建一个班，叫' + decision.className + '”。', meta: '班级不存在' };
      if (!target) return { reply: '还没有班级。请先创建班级，再把学生账号放进去。', meta: '缺少班级' };
      let username = normalizeUsername(decision.username);
      if (!username && decision.studentId) username = normalizeUsername('s' + decision.studentId);
      if (!username) username = normalizeUsername('s' + randomBytes(4).toString('hex'));
      if (store.getUserByUsername(username)) return { reply: '账号“' + username + '”已被占用，请换一个账号名。', meta: '账号已存在' };
      const id = randomUUID();
      const password = makePassword();
      proposals.set(id, {
        id, userId: user.id, type: 'create_student', className: target.name, classId: target.id,
        displayName, username, studentId: decision.studentId || '', password, createdAt: now(),
      });
      return {
        reply: '将创建学生账号并加入“' + target.name + '”，需要你确认。',
        proposal: proposalCard(id, 'create_student', '创建学生“' + displayName + '”的账号 ' + username + '，加入“' + target.name + '”。', '创建学生账号'),
        meta: '二次确认 · 初始密码只在确认后显示一次',
      };
    }

    if (decision.intent === 'batch_score') {
      if (!context.assessment) return { reply: '请说明要修改哪个考核点。本课程有：' + context.assessments.map(item => item.name).join('、') + '。', meta: '缺少考核点' };
      const rows = (decision.rows || []).filter(row => row.score >= 0 && row.score <= context.assessment.maxScore);
      if (rows.length < 2) return { reply: '请用“合成学生甲 80、合成学生乙 90”的格式一次给出至少两名学生的分数。', meta: '缺少批量成绩' };
      const id = randomUUID();
      proposals.set(id, { id, userId: user.id, type: 'batch_score', courseId: course.id, assessmentId: context.assessment.id, rows: rows.map(row => ({ studentId: row.studentId, score: row.score })), createdAt: now() });
      return {
        reply: '这是一次批量修改，需要你确认后才会写入。',
        proposal: proposalCard(id, 'batch_score', '把《' + course.title + '》中 ' + rows.length + ' 名学生的“' + context.assessment.name + '”成绩改为：' + rows.map(row => row.displayName + ' ' + row.score + ' 分').join('、') + '。', '批量修改成绩'),
        meta: '二次确认 · 5 分钟内有效',
      };
    }

    if (decision.intent === 'set_score' || decision.intent === 'delete_score') {
      if (!context.student) return { reply: '请告诉我要操作的学生姓名或账号。例如：“把合成学生甲的平时作业改成 85 分”。', meta: '缺少学生' };
      if (!context.assessment) return { reply: '请指定考核点。本课程的考核点有：' + context.assessments.map(item => item.name).join('、') + '。', meta: '缺少考核点' };
      const score = decision.intent === 'delete_score' ? null : Number.isFinite(decision.score) ? decision.score : extractScore(value);
      if (decision.intent === 'set_score' && !Number.isFinite(score)) return { reply: '请告诉我要改成的分数，例如：“把合成学生甲的平时作业改成 85 分”。', meta: '缺少分数' };
      if (score !== null && (score < 0 || score > context.assessment.maxScore)) return { reply: '分数需要在 0 到 ' + context.assessment.maxScore + ' 之间。', meta: '分数不合法' };
      const id = randomUUID();
      proposals.set(id, {
        id, userId: user.id, type: decision.intent, courseId: course.id, assessmentId: context.assessment.id,
        studentId: context.student.id, score, createdAt: now(),
        summary: proposalSummary(decision.intent, course, context.student, context.assessment, score),
      });
      return {
        reply: '这是一项修改操作，需要你确认后才会写入。',
        proposal: proposalCard(id, decision.intent, proposalSummary(decision.intent, course, context.student, context.assessment, score), decision.intent === 'delete_score' ? '删除成绩' : '修改成绩'),
        meta: '二次确认 · 5 分钟内有效',
      };
    }

    if (decision.intent === 'brief') return renderBrief(course, context.students, context.assessments, context.scoreMap);
    if (decision.intent === 'unsubmitted') return renderUnsubmitted(context.students, context.assessments, context.assessment, context.scoreMap);
    if (decision.intent === 'student_score') {
      if (!context.student) return studentScoreClarify(context);
      return renderStudentScore(course, context.student, context.assessments, context.scoreMap);
    }
    if (decision.intent === 'assessment_stats') {
      if (!context.assessment) return { reply: '请指定要分析的考核点。本课程有：' + context.assessments.map(item => item.name).join('、') + '。', meta: '缺少考核点' };
      return renderAssessmentStats(context.students, context.assessment, context.scoreMap);
    }
    if (decision.intent === 'list_students') return renderStudents(context.students, course);
    if (decision.intent === 'syllabus') return renderSyllabus(course, searchDocuments(value + (decision.chapter ? ' ' + decision.chapter : ''), context.documents));
    if (decision.intent === 'lesson_plan') {
      const docs = searchDocuments(value, context.documents);
      if (!modelConfig) return lessonPlanFallback(course, docs);
      let settings;
      try { settings = modelConfig.settings(); } catch { settings = null; }
      if (!settings?.configured) return lessonPlanFallback(course, docs);
      const excerpts = docs.map(doc => '《' + doc.title + '》' + (doc.section ? '（' + doc.section + '）' : '') + '\n' + doc.text.slice(0, 1200)).join('\n\n');
      try {
        const result = await completeChat({
          settings,
          messages: [
            { role: 'system', content: '你是高校课程教学设计助手。只输出 JSON：{"title":"","objectives":[],"keyPoints":[],"schedule":[{"stage":"","minutes":0,"detail":""}],"currentEvents":[{"topic":"","connection":""}],"homework":""}。结合课程资料设计 45 分钟课堂；时事热点只能作为课堂素材建议，不确定的日期、数字、政策表述必须标注“待核实”，不得编造。' },
            { role: 'user', content: '课程：' + course.title + '\n教师要求：' + value + '\n课程资料：\n' + (excerpts || '暂无资料') },
          ],
          maxTokens: 2600, temperature: 0.4, json: true, timeoutMs: 50000, fetchImpl,
        });
        const plan = parseJsonContent(result.content);
        return {
          ...renderLessonPlan(course, {
            title: oneLine(plan.title, 80) || '教学设计草案',
            objectives: Array.isArray(plan.objectives) ? plan.objectives.map(item => oneLine(item, 200)).filter(Boolean) : [],
            keyPoints: Array.isArray(plan.keyPoints) ? plan.keyPoints.map(item => oneLine(item, 200)).filter(Boolean) : [],
            schedule: Array.isArray(plan.schedule) ? plan.schedule.slice(0, 8).map(item => ({ stage: oneLine(item?.stage, 40), minutes: Number(item?.minutes) || 0, detail: oneLine(item?.detail, 500) })) : [],
            currentEvents: Array.isArray(plan.currentEvents) ? plan.currentEvents.slice(0, 4).map(item => ({ topic: oneLine(item?.topic, 120), connection: oneLine(item?.connection, 300) })) : [],
            homework: oneLine(plan.homework, 500),
          }),
          meta: '模型生成 · 教师审核后使用',
        };
      } catch (error) {
        return { ...lessonPlanFallback(course, docs), meta: '模型生成失败，已回退模板：' + (error?.message || '未知错误') };
      }
    }
    return helpPayload();
  }

  async function confirmProposal(body, user) {
    const id = oneLine(body?.proposalId, 80);
    const proposal = proposals.get(id);
    if (!proposal) fail(404, 'proposal_not_found', '这条待确认操作已过期，请重新发起。');
    if (proposal.userId !== user.id) fail(403, 'forbidden', '不能确认其他账号的操作。');
    if (now() - proposal.createdAt > PROPOSAL_TTL) { proposals.delete(id); fail(410, 'proposal_expired', '待确认操作已过期，请重新发起。'); }
    const approve = body?.approve === true;
    proposals.delete(id);
    if (!approve) return { reply: '已取消，没有修改任何数据。', meta: '操作已取消' };

    if (proposal.type === 'create_course') {
      const title = oneLine(proposal.title, 60);
      if (!title) fail(400, 'invalid_course', '课程名称已丢失，请重新发起。');
      if (ownedCourses(user).some(item => compact(item.title) === compact(title))) fail(409, 'course_exists', '同名课程已经存在，请重新发起。');
      const design = proposal.design && typeof proposal.design === 'object' ? proposal.design : {};
      const objectives = (Array.isArray(design.objectives) ? design.objectives : []).slice(0, 10).map((item, index) => ({
        id: randomUUID(),
        code: oneLine(item?.code, 20) || '目标' + (index + 1),
        description: oneLine(item?.description, 200),
        weight: Number.isFinite(Number(item?.weight)) ? Math.max(0, Number(item.weight)) : 0.25,
      })).filter(item => item.description);
      if (objectives.length < 2) fail(400, 'invalid_course', '课程草案至少需要两个课程目标，请重新发起。');
      const totalWeight = objectives.reduce((sum, item) => sum + item.weight, 0) || 1;
      objectives.forEach(item => { item.weight = Math.round((item.weight / totalWeight) * 1000) / 1000; });
      const assessments = (Array.isArray(design.assessments) ? design.assessments : []).slice(0, 10).map((item, index) => ({
        id: randomUUID(),
        name: oneLine(item?.name, 40),
        kind: ['homework', 'quiz', 'lab', 'midterm', 'final', 'project', 'participation'].includes(item?.kind) ? item.kind : 'homework',
        maxScore: 100,
        sort: index,
        objectives: Array.isArray(item?.objectives) ? item.objectives : [],
      })).filter(item => item.name);
      if (!assessments.length) fail(400, 'invalid_course', '课程草案至少需要一个考核点，请重新发起。');
      const classId = proposal.classId || null;
      if (classId && user.role !== 'admin' && !store.classMember(classId, user.id)) fail(403, 'forbidden', '班级权限已变化，请刷新后重试。');
      const byCode = new Map(objectives.map(item => [compact(item.code), item]));
      const matrix = [];
      for (const assessment of assessments) {
        const rows = assessment.objectives.length ? assessment.objectives : objectives.map(item => ({ code: item.code, weight: 1 / objectives.length }));
        for (const row of rows) {
          const objective = byCode.get(compact(row?.code));
          const weight = Number(row?.weight);
          if (objective && Number.isFinite(weight) && weight > 0) matrix.push({ assessmentId: assessment.id, objectiveId: objective.id, weight });
        }
      }
      const profile = {
        persona: oneLine(design.profile?.persona, 500),
        scope: text(design.profile?.scope, 1200),
        valueOrientation: text(design.profile?.valueOrientation, 1200),
        objectives: objectives.map(item => ({ code: item.code, description: item.description, weight: item.weight })),
      };
      const courseId = randomUUID();
      store.createCourse({
        id: courseId, title, subject: oneLine(design.subject, 40), description: text(design.description, 1000),
        profile, ownerId: user.id, classId, visibility: classId ? 'class' : 'all',
      });
      const documents = (Array.isArray(design.documents) ? design.documents : []).slice(0, 30).map((doc, index) => ({
        id: randomUUID(),
        title: oneLine(doc?.title, 120) || title + '课程资料 ' + (index + 1),
        section: oneLine(doc?.section, 120),
        text: text(doc?.text, 12000),
      })).filter(doc => doc.text.length >= 20);
      if (documents.length) store.addDocuments(courseId, documents);
      store.replaceObjectives(courseId, objectives.map(item => ({ id: item.id, code: item.code, description: item.description, weight: item.weight })));
      store.replaceAssessments(courseId, assessments.map(item => ({ id: item.id, name: item.name, kind: item.kind, maxScore: item.maxScore })), matrix);
      const classroom = classId ? (store.classesForUser(user).find(item => item.id === classId) || null) : null;
      return {
        reply: '已创建《' + title + '》，包含 ' + objectives.length + ' 个课程目标、' + assessments.length + ' 个考核点、' + documents.length + ' 条资料。'
          + (classroom ? '课程已发布到“' + classroom.name + '”。' : '课程对所有登录用户开放。')
          + '可以继续用自然语言录入成绩，或在“课程设计”里微调。',
        table: {
          headers: ['课程', '课程目标', '考核点', '资料', '发布范围'],
          rows: [[title, objectives.length + ' 个', assessments.map(item => item.name).join('、'), documents.length + ' 条', classroom ? classroom.name : '所有登录用户']],
        },
        courseId,
        meta: '课程已创建 · 可在顶栏切换，或继续对我说“给某学生录入成绩”',
      };
    }

    if (proposal.type === 'create_class') {
      if (store.findClassByName(proposal.className)) fail(409, 'class_exists', '班级已经存在，请重新发起。');
      const classroom = store.createClass({ id: randomUUID(), name: proposal.className });
      store.setMembership({ classId: classroom.id, userId: user.id });
      return {
        reply: '已创建班级“' + classroom.name + '”。可以继续说“给合成学生甲建账号”或上传名单批量建号。',
        table: { headers: ['班级'], rows: [[classroom.name]] },
        meta: '班级已创建',
      };
    }

    if (proposal.type === 'create_student') {
      if (store.getUserByUsername(proposal.username)) fail(409, 'username_exists', '账号已被占用，请重新发起。');
      const classroom = store.findClassByName(proposal.className);
      if (!classroom) fail(404, 'class_not_found', '班级已不存在，请重新发起。');
      const password = await hashPassword(proposal.password);
      const created = store.createUser({ id: randomUUID(), username: proposal.username, displayName: proposal.displayName, role: 'student', ...password });
      store.setMembership({ classId: classroom.id, userId: created.id });
      return {
        reply: '已创建学生“' + created.displayName + '”的账号，并加入“' + classroom.name + '”。',
        table: { headers: ['姓名', '账号', '班级'], rows: [[created.displayName, created.username, classroom.name]] },
        credentials: { className: classroom.name, password: proposal.password, count: 1 },
        meta: '初始密码只在本页显示一次，请及时复制并提醒学生修改',
      };
    }

    const course = store.getCourse(proposal.courseId);
    if (!course || !ownedCourses(user).some(item => item.id === course.id)) fail(403, 'forbidden', '课程权限已变化，请刷新后重试。');
    const students = store.courseStudents(course.id);
    const assessment = store.courseAssessments(course.id).find(item => item.id === proposal.assessmentId);
    if (!assessment) fail(404, 'target_not_found', '考核点已不存在，请重新发起。');

    if (proposal.type === 'batch_score') {
      const scoreMap = new Map(students.map(student => [student.id, student]));
      const rows = (Array.isArray(proposal.rows) ? proposal.rows : []).filter(row => scoreMap.has(row.studentId));
      if (rows.length < 2) fail(404, 'target_not_found', '学生名单已变化，请重新发起。');
      for (const row of rows) {
        if (!Number.isFinite(row.score) || row.score < 0 || row.score > assessment.maxScore) fail(400, 'invalid_score', '分数需要在 0 到 ' + assessment.maxScore + ' 之间。');
      }
      store.upsertScores(course.id, rows.map(row => ({ assessmentId: assessment.id, userId: row.studentId, score: row.score })));
      return {
        reply: '已批量修改 ' + rows.length + ' 名学生的“' + assessment.name + '”成绩。',
        table: { headers: ['学生', '考核点', '成绩'], rows: rows.map(row => [scoreMap.get(row.studentId).displayName, assessment.name, row.score + ' 分']) },
        meta: '操作已执行 · 达成度会按新成绩重新计算',
      };
    }

    const student = students.find(item => item.id === proposal.studentId);
    if (!student) fail(404, 'target_not_found', '学生已不存在，请重新发起。');
    if (proposal.type === 'set_score' && (!Number.isFinite(proposal.score) || proposal.score < 0 || proposal.score > assessment.maxScore)) {
      fail(400, 'invalid_score', '分数需要在 0 到 ' + assessment.maxScore + ' 之间。');
    }
    store.upsertScores(course.id, [{ assessmentId: assessment.id, userId: student.id, score: proposal.type === 'delete_score' ? null : proposal.score }]);
    return {
      reply: proposal.type === 'delete_score'
        ? '已删除 ' + student.displayName + ' 的“' + assessment.name + '”成绩。'
        : '已把 ' + student.displayName + ' 的“' + assessment.name + '”成绩改为 ' + proposal.score + ' 分。',
      table: { headers: ['学生', '考核点', '当前状态'], rows: [[student.displayName, assessment.name, proposal.type === 'delete_score' ? '已删除' : proposal.score + ' 分']] },
      meta: '操作已执行 · 达成度会按新成绩重新计算',
    };
  }

  async function previewRoster(body, user) {
    const filename = oneLine(body?.filename, 120);
    const classNameInput = oneLine(body?.className, 60);
    const base64 = typeof body?.contentBase64 === 'string' ? body.contentBase64 : '';
    const pasted = text(body?.text, 200000);
    let rows;
    try {
      if (base64) {
        const buffer = Buffer.from(base64.replace(/^data:[^,]*,/, ''), 'base64');
        if (!buffer.length) fail(400, 'roster_empty_file', '文件内容为空。');
        if (buffer.length > 2 * 1024 * 1024) fail(413, 'payload_too_large', '名单文件不能超过 2 MB。');
        rows = /\.csv$/i.test(filename) ? parseDelimited(buffer.toString('utf8')) : parseXlsx(buffer);
      } else if (pasted) rows = parseDelimited(pasted);
      else fail(400, 'roster_required', '请上传 Excel/CSV 名单，或粘贴表格内容。');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      fail(400, 'roster_parse_failed', '名单解析失败，请确认文件是 .xlsx 或 .csv，并保留“姓名”表头。');
    }
    const students = tableToRoster(rows);
    const className = classNameInput || students.find(item => item.className)?.className || rosterClassFromFilename(filename) || '导入班级';
    const existingClass = store.findClassByName(className);
    const code = classCode(className);
    const passwordInput = typeof body?.password === 'string' ? body.password.trim() : '';
    if (passwordInput && passwordInput.length < 12) fail(400, 'weak_password', '统一初始密码至少 12 位。');
    const password = passwordInput || makePassword();
    const used = new Set();
    const ready = [];
    const skipped = [];
    for (let index = 0; index < students.length; index += 1) {
      const item = students[index];
      const provided = normalizeUsername(item.username);
      let username = provided || normalizeUsername(item.studentId ? 's' + item.studentId : 's' + code + '_' + String(index + 1).padStart(2, '0'));
      if (!username) username = 's' + code + '_' + String(index + 1).padStart(2, '0');
      if (provided && (used.has(provided) || store.getUserByUsername(provided))) {
        skipped.push({ displayName: item.displayName, username: provided, reason: '账号已存在或表内重复' });
        continue;
      }
      if (!provided) {
        const base = username;
        let suffix = 1;
        while (used.has(username.toLowerCase()) || store.getUserByUsername(username)) {
          suffix += 1;
          username = (base + '_' + suffix).slice(0, 32);
          if (suffix > 50) break;
        }
      }
      used.add(username.toLowerCase());
      ready.push({ displayName: item.displayName, studentId: item.studentId, username });
    }
    if (!ready.length) fail(400, 'roster_no_new_students', '名单中的账号都已存在，没有可创建的新学生。');
    const token = randomUUID();
    rosters.set(token, { token, userId: user.id, className, existingClass: existingClass ? { id: existingClass.id, name: existingClass.name } : null, password, rows: ready, skipped, createdAt: now() });
    return {
      token,
      className,
      existingClass: Boolean(existingClass),
      password,
      summary: { total: students.length, ready: ready.length, skipped: skipped.length },
      rows: ready.map(item => ({ displayName: item.displayName, studentId: item.studentId, username: item.username, status: 'ready' })),
      skipped,
      note: existingClass ? '班级已存在，将把新学生加入该班级。' : '将创建新班级并生成学生账号。账号只保存密码哈希，请在本页复制初始密码后发给学生。',
    };
  }

  async function confirmRoster(body, user) {
    const token = oneLine(body?.token, 80);
    const plan = rosters.get(token);
    if (!plan) fail(404, 'roster_not_found', '名单预览已过期，请重新解析。');
    if (plan.userId !== user.id) fail(403, 'forbidden', '不能确认其他账号的名单。');
    if (now() - plan.createdAt > ROSTER_TTL) { rosters.delete(token); fail(410, 'roster_expired', '名单预览已过期，请重新解析。'); }
    rosters.delete(token);
    const users = await hashInBatches(plan.rows, async item => ({ ...item, id: randomUUID(), ...(await hashPassword(plan.password)) }), 4);
    let result;
    try {
      result = plan.existingClass
        ? store.addStudentsToClass({ classId: plan.existingClass.id, users })
        : store.createClassWithStudents({ classId: randomUUID(), name: plan.className, users });
    } catch (error) {
      const code = String(error?.message || '');
      if (code.includes('UNIQUE') || code.includes('constraint')) fail(409, 'roster_conflict', '创建时发现账号或班级重名，请重新解析后再试。');
      throw error;
    }
    return {
      reply: '已创建班级“' + result.class.name + '”，新增 ' + result.users.length + ' 个学生账号。',
      table: { headers: ['姓名', '账号'], rows: result.users.map(item => [item.displayName, item.username]) },
      credentials: { className: result.class.name, password: plan.password, count: result.users.length },
      meta: '初始密码只在本页显示一次，请及时复制并提醒学生修改。',
    };
  }

  return async function handle(request) {
    const url = new URL(request.url, origin);
    const path = url.pathname;
    try {
      if (path === '/api/teaching/agent' && request.method === 'POST') {
        validateOrigin(request, origin, request.method);
        const user = await currentUser(request);
        const body = await readJson(request);
        const history = Array.isArray(body?.history) ? body.history.slice(-8).map(item => ({
          role: item?.role === 'user' ? 'user' : 'assistant',
          text: oneLine(item?.text, 800),
        })).filter(item => item.text) : [];
        return json(await runAgent(body?.message, oneLine(body?.courseId, 80), user, history));
      }
      if (path === '/api/teaching/habits' && request.method === 'GET') {
        validateOrigin(request, origin, request.method);
        const user = await currentUser(request);
        return json({ habits: store.habits(user.id, 8) });
      }
      if (path === '/api/teaching/agent/confirm' && request.method === 'POST') {
        validateOrigin(request, origin, request.method);
        const user = await currentUser(request);
        return json(await confirmProposal(await readJson(request), user));
      }
      if (path === '/api/teaching/roster/preview' && request.method === 'POST') {
        validateOrigin(request, origin, request.method);
        const user = await currentUser(request);
        return json(await previewRoster(await readJson(request), user));
      }
      if (path === '/api/teaching/roster/confirm' && request.method === 'POST') {
        validateOrigin(request, origin, request.method);
        const user = await currentUser(request);
        return json(await confirmRoster(await readJson(request), user));
      }
      return json({ error: '接口不存在。', code: 'not_found' }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, code: error.code }, error.status);
      console.error('Teaching agent failed:', error?.code || error?.name || 'Error');
      return json({ error: '教学智能体暂时不可用，请稍后重试。', code: 'internal_error' }, 500);
    }
  };
}
