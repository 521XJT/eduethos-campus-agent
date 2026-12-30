import { randomBytes, randomUUID, scryptSync } from 'node:crypto';

// 完全合成的演示种子：1 个演示班、3 名虚构学生和 2 项合成考核的部分成绩。
// 幂等：不修改已有账号、课程结构或已有成绩；只补缺失项。
const DEMO_PASSWORD_FALLBACK = 'Demo12345678';
const BUILTIN_COURSE_ID = 'course-open-source-practice';
const DEMO_CLASS_NAME = '开源协作演示班';
const PEER_SPECS = [
  { username: 'demo_peer_1', displayName: '合成学生甲' },
  { username: 'demo_peer_2', displayName: '合成学生乙' },
  { username: 'demo_peer_3', displayName: '合成学生丙' },
];
// 分数为手工设定的合成数值，不对应任何真实学生或真实成绩。
// 合成学生丙故意缺少第二项成绩，用于演示“待录入”状态。
const SCORE_SPECS = [
  { username: 'demo_student', assessmentId: 'os-as-1', score: 86 },
  { username: 'demo_student', assessmentId: 'os-as-2', score: 92 },
  { username: 'demo_peer_1', assessmentId: 'os-as-1', score: 78 },
  { username: 'demo_peer_1', assessmentId: 'os-as-2', score: 84 },
  { username: 'demo_peer_2', assessmentId: 'os-as-1', score: 93 },
  { username: 'demo_peer_2', assessmentId: 'os-as-2', score: 90 },
  { username: 'demo_peer_3', assessmentId: 'os-as-1', score: 74 },
];

export function demoDataEnabled(env) {
  const raw = String(env.DEMO_DATA_ENABLED || '').trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  return ['1', 'true', 'yes', 'on'].includes(String(env.DEMO_LOGIN_ENABLED || '').trim().toLowerCase());
}

function createSyntheticStudent(store, spec, password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return store.createUser({
    id: randomUUID(), username: spec.username, displayName: spec.displayName, role: 'student',
    passwordSalt: salt.toString('base64url'), passwordHash: hash.toString('base64url'),
  });
}

export function seedDemoData(store, { enabled = false, password = DEMO_PASSWORD_FALLBACK, builtinDocuments = [], now = Date.now() } = {}) {
  if (!enabled) return { enabled: false };
  const course = store.getCourse(BUILTIN_COURSE_ID);
  if (!course) return { enabled: true, courseId: BUILTIN_COURSE_ID, skipped: 'builtin_course_missing', students: 0, classes: 0, scoresAdded: 0 };
  let classroom = store.overview().classes.find(item => item.name === DEMO_CLASS_NAME);
  if (!classroom) classroom = store.createClass({ id: randomUUID(), name: DEMO_CLASS_NAME });

  const demoStudent = store.getUserByUsername('demo_student');
  if (demoStudent) store.setMembership({ classId: classroom.id, userId: demoStudent.id });
  for (const spec of PEER_SPECS) {
    let user = store.getUserByUsername(spec.username);
    if (!user) user = createSyntheticStudent(store, spec, String(password || DEMO_PASSWORD_FALLBACK).slice(0, 128));
    if (user.role === 'student') store.setMembership({ classId: classroom.id, userId: user.id });
  }
  const owner = store.overview().users.find(user => user.id === course.ownerId);
  if (owner?.role === 'teacher') store.setMembership({ classId: classroom.id, userId: owner.id });

  const existing = new Set(store.courseScores(BUILTIN_COURSE_ID).map(row => row.assessmentId + '|' + row.userId));
  const pending = [];
  for (const spec of SCORE_SPECS) {
    const user = store.getUserByUsername(spec.username);
    if (!user) continue;
    const key = spec.assessmentId + '|' + user.id;
    if (!existing.has(key)) pending.push({ assessmentId: spec.assessmentId, userId: user.id, score: spec.score });
  }
  if (pending.length) store.upsertScores(BUILTIN_COURSE_ID, pending);
  const students = store.courseStudents(BUILTIN_COURSE_ID).length;
  console.log('Synthetic demo data ready: 1 class, ' + students + ' students, ' + pending.length + ' scores added');
  return { enabled: true, courseId: BUILTIN_COURSE_ID, synthetic: true, students, classes: 1, scoresAdded: pending.length, courses: [] };
}
