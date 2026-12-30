import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

const EMPTY_STATE = { sessions: [], docs: [], activeSessionId: '' };

function publicUser(row) {
  return row ? { id: row.id, username: row.username, displayName: row.display_name, role: row.role } : null;
}

function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function courseRow(row) {
  if (!row) return null;
  return {
    id: row.id, title: row.title, subject: row.subject, description: row.description,
    profile: parseJson(row.profile_json, {}), ownerId: row.owner_id, ownerName: row.owner_name || '',
    classId: row.class_id || '', className: row.class_name || '', visibility: row.visibility || 'class', status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
    documentCount: Number(row.document_count || 0), objectiveCount: Number(row.objective_count || 0),
  };
}

const LEGACY_COURSE_ID = 'course-open-source-practice';

function assignmentRow(row) {
  if (!row) return null;
  return {
    id: row.id, courseId: row.course_id, courseTitle: row.course_title || '',
    assessmentId: row.assessment_id || '', title: row.title, description: row.description,
    dueAt: Number(row.due_at), maxScore: Number(row.max_score), rubric: row.rubric,
    status: row.status, createdBy: row.created_by, creatorName: row.creator_name || '',
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

function submissionRow(row) {
  if (!row) return null;
  return {
    id: row.id, assignmentId: row.assignment_id, userId: row.user_id,
    displayName: row.display_name || '', username: row.username || '',
    content: row.content, submittedAt: Number(row.submitted_at), updatedAt: Number(row.updated_at),
    status: row.status, score: row.score === null || row.score === undefined ? null : Number(row.score),
    feedback: row.feedback || '',
    strengths: parseJson(row.strengths_json, []),
    improvements: parseJson(row.improvements_json, []),
    gradedAt: row.graded_at ? Number(row.graded_at) : null,
    gradedBy: row.graded_by || '', confidence: row.confidence || '',
    needsReview: Number(row.needs_review || 0) === 1, reviewReason: row.review_reason || '',
  };
}

export function openStore(path, { now = () => Date.now() } = {}) {
  // Keep the SQLite constructor compatible with Node 22 LTS; busy_timeout is
  // configured through SQL instead of the newer constructor option.
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','teacher','student')),
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS classes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memberships (
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(class_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS memberships_user_id_idx ON memberships(user_id);
    CREATE TABLE IF NOT EXISTS user_states (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL CHECK(revision >= 1),
      state_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      profile_json TEXT NOT NULL DEFAULT '{}',
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
      visibility TEXT NOT NULL DEFAULT 'class' CHECK(visibility IN ('class','all')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS courses_owner_idx ON courses(owner_id);
    CREATE INDEX IF NOT EXISTS courses_class_idx ON courses(class_id);
    CREATE TABLE IF NOT EXISTS course_documents (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      section TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS course_documents_course_idx ON course_documents(course_id);
    CREATE TABLE IF NOT EXISTS course_objectives (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      description TEXT NOT NULL,
      weight REAL NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS course_objectives_course_idx ON course_objectives(course_id);
    CREATE TABLE IF NOT EXISTS course_assessments (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'experiment',
      max_score REAL NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS course_assessments_course_idx ON course_assessments(course_id);
    CREATE TABLE IF NOT EXISTS assessment_objectives (
      assessment_id TEXT NOT NULL REFERENCES course_assessments(id) ON DELETE CASCADE,
      objective_id TEXT NOT NULL REFERENCES course_objectives(id) ON DELETE CASCADE,
      weight REAL NOT NULL,
      PRIMARY KEY(assessment_id, objective_id)
    );
    CREATE TABLE IF NOT EXISTS course_scores (
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      assessment_id TEXT NOT NULL REFERENCES course_assessments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      score REAL NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(assessment_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS course_scores_course_idx ON course_scores(course_id);
    CREATE TABLE IF NOT EXISTS teaching_habits (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      phrase TEXT NOT NULL,
      intent TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      last_used_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, phrase)
    );
    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      assessment_id TEXT REFERENCES course_assessments(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_at INTEGER NOT NULL,
      max_score REAL NOT NULL DEFAULT 100,
      rubric TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','closed')),
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS assignments_course_idx ON assignments(course_id, due_at);
    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      submitted_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','graded')),
      score REAL,
      feedback TEXT NOT NULL DEFAULT '',
      strengths_json TEXT NOT NULL DEFAULT '[]',
      improvements_json TEXT NOT NULL DEFAULT '[]',
      graded_at INTEGER,
      graded_by TEXT,
      confidence TEXT NOT NULL DEFAULT '',
      needs_review INTEGER NOT NULL DEFAULT 0,
      review_reason TEXT NOT NULL DEFAULT '',
      UNIQUE(assignment_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS assignment_submissions_assignment_idx ON assignment_submissions(assignment_id, user_id);
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      course_id TEXT,
      assignment_id TEXT,
      created_at INTEGER NOT NULL,
      read_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);
  `);

  // Existing installations created assignment_submissions before the review
  // queue existed. Keep the migration additive so old submissions survive.
  const submissionColumns = db.prepare('PRAGMA table_info(assignment_submissions)').all().map(column => column.name);
  if (!submissionColumns.includes('needs_review')) {
    db.exec('ALTER TABLE assignment_submissions ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0');
  }
  if (!submissionColumns.includes('review_reason')) {
    db.exec("ALTER TABLE assignment_submissions ADD COLUMN review_reason TEXT NOT NULL DEFAULT ''");
  }

  const courseSelect = `SELECT c.*, cl.name AS class_name, u.display_name AS owner_name,
      (SELECT count(*) FROM course_documents d WHERE d.course_id = c.id) AS document_count,
      (SELECT count(*) FROM course_objectives o WHERE o.course_id = c.id) AS objective_count
    FROM courses c LEFT JOIN classes cl ON cl.id = c.class_id LEFT JOIN users u ON u.id = c.owner_id`;

  const statements = {
    userByName: db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    adminCount: db.prepare("SELECT count(*) AS count FROM users WHERE role = 'admin'"),
    createUser: db.prepare('INSERT INTO users(id, username, display_name, role, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    createClass: db.prepare('INSERT INTO classes(id, name, created_at) VALUES (?, ?, ?)'),
    classById: db.prepare('SELECT id, name FROM classes WHERE id = ?'),
    membership: db.prepare('INSERT INTO memberships(class_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT(class_id, user_id) DO NOTHING'),
    deleteMembership: db.prepare('DELETE FROM memberships WHERE class_id = ? AND user_id = ?'),
    membershipsExist: db.prepare('SELECT c.id AS class_id, c.name AS class_name, u.id AS user_id, u.username, u.role FROM memberships m JOIN classes c ON c.id = m.class_id JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.user_id = ?'),
    users: db.prepare('SELECT id, username, display_name, role, created_at FROM users ORDER BY created_at, username'),
    classes: db.prepare('SELECT id, name FROM classes ORDER BY name'),
    memberships: db.prepare('SELECT class_id AS classId, user_id AS userId FROM memberships ORDER BY class_id, user_id'),
    createSession: db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    sessionUser: db.prepare('SELECT u.id, u.username, u.display_name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'),
    clearExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    state: db.prepare('SELECT revision, state_json FROM user_states WHERE user_id = ?'),
    insertState: db.prepare('INSERT INTO user_states(user_id, revision, state_json, updated_at) VALUES (?, 1, ?, ?) ON CONFLICT(user_id) DO NOTHING'),
    updateState: db.prepare('UPDATE user_states SET revision = revision + 1, state_json = ?, updated_at = ? WHERE user_id = ? AND revision = ?'),
    teacherClasses: db.prepare("SELECT c.id, c.name FROM memberships mt JOIN classes c ON c.id = mt.class_id WHERE mt.user_id = ? ORDER BY c.name"),
    teacherStudentIds: db.prepare("SELECT DISTINCT u.id AS user_id FROM memberships mt JOIN memberships ms ON ms.class_id = mt.class_id JOIN users u ON u.id = ms.user_id WHERE mt.user_id = ? AND u.role = 'student' ORDER BY u.id"),
    insertCourse: db.prepare('INSERT INTO courses(id, title, subject, description, profile_json, owner_id, class_id, visibility, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updateCourse: db.prepare('UPDATE courses SET title = ?, subject = ?, description = ?, profile_json = ?, class_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?'),
    touchCourse: db.prepare('UPDATE courses SET updated_at = ? WHERE id = ?'),
    courseById: db.prepare(courseSelect + ' WHERE c.id = ?'),
    setCourseOwner: db.prepare('UPDATE courses SET owner_id = ?, updated_at = ? WHERE id = ?'),
    deleteCourse: db.prepare('DELETE FROM courses WHERE id = ? AND owner_id = ?'),
    coursesAll: db.prepare(courseSelect + ' ORDER BY c.updated_at DESC, c.id'),
    coursesForTeacher: db.prepare(courseSelect + " WHERE c.owner_id = ? OR c.visibility = 'all' OR c.class_id IN (SELECT class_id FROM memberships WHERE user_id = ?) ORDER BY c.updated_at DESC, c.id"),
    coursesForStudent: db.prepare(courseSelect + " WHERE c.visibility = 'all' OR c.class_id IN (SELECT class_id FROM memberships WHERE user_id = ?) ORDER BY c.updated_at DESC, c.id"),
    documents: db.prepare('SELECT id, title, section, length(text) AS chars, sort, created_at FROM course_documents WHERE course_id = ? ORDER BY sort, created_at, id'),
    documentRow: db.prepare('SELECT id, course_id, title, section, text FROM course_documents WHERE course_id = ? AND id = ?'),
    insertDocument: db.prepare('INSERT INTO course_documents(id, course_id, title, section, text, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    deleteDocument: db.prepare('DELETE FROM course_documents WHERE course_id = ? AND id = ?'),
    documentsByCourse: db.prepare('SELECT id, title, section, text, sort FROM course_documents WHERE course_id = ? ORDER BY sort, created_at, id'),
    objectives: db.prepare('SELECT id, code, description, weight, sort FROM course_objectives WHERE course_id = ? ORDER BY sort, code'),
    deleteObjectives: db.prepare('DELETE FROM course_objectives WHERE course_id = ?'),
    insertObjective: db.prepare('INSERT INTO course_objectives(id, course_id, code, description, weight, sort) VALUES (?, ?, ?, ?, ?, ?)'),
    assessments: db.prepare('SELECT id, name, kind, max_score AS maxScore, sort FROM course_assessments WHERE course_id = ? ORDER BY sort, name'),
    deleteAssessments: db.prepare('DELETE FROM course_assessments WHERE course_id = ?'),
    insertAssessment: db.prepare('INSERT INTO course_assessments(id, course_id, name, kind, max_score, sort) VALUES (?, ?, ?, ?, ?, ?)'),
    matrix: db.prepare('SELECT ao.assessment_id AS assessmentId, ao.objective_id AS objectiveId, ao.weight FROM assessment_objectives ao JOIN course_assessments a ON a.id = ao.assessment_id WHERE a.course_id = ?'),
    insertMatrix: db.prepare('INSERT INTO assessment_objectives(assessment_id, objective_id, weight) VALUES (?, ?, ?)'),
    deleteMatrixForCourse: db.prepare('DELETE FROM assessment_objectives WHERE assessment_id IN (SELECT id FROM course_assessments WHERE course_id = ?)'),
    scores: db.prepare('SELECT assessment_id AS assessmentId, user_id AS userId, score FROM course_scores WHERE course_id = ?'),
    upsertScore: db.prepare('INSERT INTO course_scores(course_id, assessment_id, user_id, score, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(assessment_id, user_id) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at'),
    deleteScore: db.prepare('DELETE FROM course_scores WHERE assessment_id = ? AND user_id = ?'),
    studentsInClass: db.prepare("SELECT u.id, u.display_name AS displayName, u.username FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND u.role = 'student' ORDER BY u.display_name, u.username"),
    studentsOfTeacher: db.prepare("SELECT DISTINCT u.id, u.display_name AS displayName, u.username FROM memberships mt JOIN memberships ms ON ms.class_id = mt.class_id JOIN users u ON u.id = ms.user_id WHERE mt.user_id = ? AND u.role = 'student' ORDER BY u.display_name, u.username"),
    classByName: db.prepare('SELECT id, name FROM classes WHERE name = ? COLLATE NOCASE'),
    classesAll: db.prepare('SELECT id, name FROM classes ORDER BY name'),
    habitUpsert: db.prepare('INSERT INTO teaching_habits(user_id, phrase, intent, count, last_used_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(user_id, phrase) DO UPDATE SET intent = excluded.intent, count = count + 1, last_used_at = excluded.last_used_at'),
    habits: db.prepare('SELECT phrase, intent, count, last_used_at AS lastUsedAt FROM teaching_habits WHERE user_id = ? ORDER BY count DESC, last_used_at DESC LIMIT ?'),
    assignmentsByCourse: db.prepare('SELECT a.*, c.title AS course_title, u.display_name AS creator_name FROM assignments a JOIN courses c ON c.id = a.course_id JOIN users u ON u.id = a.created_by WHERE a.course_id = ? ORDER BY a.due_at, a.created_at, a.id'),
    assignmentById: db.prepare('SELECT a.*, c.title AS course_title, u.display_name AS creator_name FROM assignments a JOIN courses c ON c.id = a.course_id JOIN users u ON u.id = a.created_by WHERE a.id = ?'),
    insertAssignment: db.prepare('INSERT INTO assignments(id, course_id, assessment_id, title, description, due_at, max_score, rubric, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updateAssignment: db.prepare('UPDATE assignments SET title = ?, description = ?, due_at = ?, max_score = ?, rubric = ?, assessment_id = ?, status = ?, updated_at = ? WHERE id = ?'),
    deleteAssignment: db.prepare('DELETE FROM assignments WHERE id = ?'),
    submissionsByAssignment: db.prepare('SELECT s.*, u.display_name AS display_name, u.username FROM assignment_submissions s JOIN users u ON u.id = s.user_id WHERE s.assignment_id = ? ORDER BY s.submitted_at, u.display_name'),
    submissionByStudent: db.prepare('SELECT * FROM assignment_submissions WHERE assignment_id = ? AND user_id = ?'),
    submissionById: db.prepare('SELECT s.*, a.course_id, a.max_score AS assignment_max_score, a.title AS assignment_title, u.display_name AS display_name, u.username FROM assignment_submissions s JOIN assignments a ON a.id = s.assignment_id JOIN users u ON u.id = s.user_id WHERE s.id = ?'),
    insertSubmission: db.prepare('INSERT INTO assignment_submissions(id, assignment_id, user_id, content, submitted_at, updated_at, status, strengths_json, improvements_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updateSubmissionContent: db.prepare("UPDATE assignment_submissions SET content = ?, submitted_at = ?, updated_at = ?, status = 'submitted', score = NULL, feedback = '', strengths_json = '[]', improvements_json = '[]', graded_at = NULL, graded_by = NULL, confidence = '', needs_review = 0, review_reason = '' WHERE assignment_id = ? AND user_id = ?"),
    gradeSubmission: db.prepare("UPDATE assignment_submissions SET score = ?, feedback = ?, strengths_json = ?, improvements_json = ?, graded_at = ?, graded_by = ?, confidence = ?, needs_review = ?, review_reason = ?, status = 'graded', updated_at = ? WHERE id = ?"),
    notificationsForUser: db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?'),
    unreadNotificationCount: db.prepare('SELECT count(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL'),
    insertNotification: db.prepare('INSERT INTO notifications(id, user_id, type, title, body, course_id, assignment_id, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'),
    markNotificationRead: db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL'),
    markAllNotificationsRead: db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL'),
  };

  const publicUserById = id => publicUser(statements.userById.get(id));

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) { /* ignore rollback failure */ }
      throw error;
    }
  }

  return {
    db,
    now,
    publicUser: publicUserById,
    getUserByUsername: username => {
      const row = statements.userByName.get(username);
      return row ? { ...publicUser(row), passwordSalt: row.password_salt, passwordHash: row.password_hash } : null;
    },
    userCount: () => db.prepare('SELECT count(*) AS count FROM users').get().count,
    adminCount: () => statements.adminCount.get().count,
    createUser({ id, username, displayName, role, passwordSalt, passwordHash }) {
      statements.createUser.run(id, username, displayName, role, passwordSalt, passwordHash, now());
      return publicUserById(id);
    },
    createClass({ id, name }) {
      statements.createClass.run(id, name, now());
      return statements.classById.get(id);
    },
    setMembership({ classId, userId }) {
      const membership = statements.membershipsExist.get(classId, userId);
      if (!membership) {
        const cls = statements.classById.get(classId);
        const user = statements.userById.get(userId);
        if (!cls || !user || !['student', 'teacher'].includes(user.role)) return null;
        statements.membership.run(classId, userId, now());
        return { classId, className: cls.name, userId: user.id, username: user.username, role: user.role };
      }
      return { classId: membership.class_id, className: membership.class_name, userId: membership.user_id, username: membership.username, role: membership.role };
    },
    removeMembership: ({ classId, userId }) => statements.deleteMembership.run(classId, userId).changes > 0,
    overview() {
      return {
        users: statements.users.all().map(publicUser),
        classes: statements.classes.all(),
        memberships: statements.memberships.all(),
      };
    },
    teacherClasses: userId => statements.teacherClasses.all(userId),
    recordHabit(userId, phrase, intent) {
      const value = typeof phrase === 'string' ? phrase.trim().slice(0, 120) : '';
      if (!userId || !value || typeof intent !== 'string' || !intent) return false;
      statements.habitUpsert.run(userId, value, intent, now());
      return true;
    },
    habits(userId, limit = 8) {
      const size = Math.max(1, Math.min(20, Number(limit) || 8));
      return statements.habits.all(userId, size).map(row => ({ phrase: row.phrase, intent: row.intent, count: Number(row.count), lastUsedAt: row.lastUsedAt }));
    },
    createSession({ token, userId, expiresAt }) {
      const tokenHash = hashSessionToken(token);
      statements.createSession.run(tokenHash, userId, expiresAt, now());
      return tokenHash;
    },
    revokeSession: token => statements.deleteSession.run(hashSessionToken(token)).changes > 0,
    getUserForToken(token) {
      if (typeof token !== 'string' || !token || token.length > 256) return null;
      const time = now();
      statements.clearExpired.run(time);
      return publicUser(statements.sessionUser.get(hashSessionToken(token), time));
    },
    getState(userId) {
      const row = statements.state.get(userId);
      return row ? { userId, revision: row.revision, state: JSON.parse(row.state_json) } : { userId, revision: 0, state: structuredClone(EMPTY_STATE) };
    },
    putState({ userId, expectedRevision, state }) {
      const serialized = JSON.stringify(state);
      if (expectedRevision === 0) {
        const inserted = statements.insertState.run(userId, serialized, now());
        if (inserted.changes !== 1) return null;
      } else {
        const result = statements.updateState.run(serialized, now(), userId, expectedRevision);
        if (result.changes !== 1) return null;
      }
      const current = statements.state.get(userId);
      if (!current || current.revision !== expectedRevision + 1) return null;
      return { userId, revision: current.revision };
    },
    teacherQuestions(userId, courseId = '') {
      const classes = statements.teacherClasses.all(userId);
      const studentIds = statements.teacherStudentIds.all(userId).map(row => row.user_id);
      const sessions = [];
      const getState = statements.state;
      for (const studentId of studentIds) {
        const row = getState.get(studentId);
        if (!row) continue;
        const state = JSON.parse(row.state_json);
        for (const session of state.sessions) {
          const messages = session.messages.filter(message => message.authorRole === 'student' && message.isDemo !== true
            && (!courseId || message.courseId === courseId
              || (courseId === LEGACY_COURSE_ID && !message.courseId))).map(message => ({
            id: message.id,
            question: message.question,
            createdAt: message.createdAt || '',
            authorRole: 'student',
            isDemo: false,
            courseId: typeof message.courseId === 'string' ? message.courseId : '',
            answer: { supported: message.answer?.supported === true },
            feedback: message.feedback === 'helpful' || message.feedback === 'unclear' ? message.feedback : '',
          }));
          if (messages.length) sessions.push({ id: session.id, chapterId: 'basics', messages });
        }
      }
      return { sessions, classes };
    },

    // ---- 课程智能体 ---------------------------------------------------------
    listCourses(user) {
      const rows = user.role === 'admin' ? statements.coursesAll.all()
        : user.role === 'teacher' ? statements.coursesForTeacher.all(user.id, user.id)
        : statements.coursesForStudent.all(user.id);
      return rows.map(courseRow);
    },
    getCourse(id) { return courseRow(statements.courseById.get(id)); },
    courseAccess(course, user) {
      if (!course || !user) return false;
      if (user.role === 'admin') return true;
      if (course.ownerId === user.id) return true;
      if (course.visibility === 'all') return true;
      if (!course.classId) return false;
      const membership = statements.membershipsExist.get(course.classId, user.id);
      return Boolean(membership);
    },
    createCourse({ id, title, subject, description, profile, ownerId, classId, visibility = 'class' }) {
      const time = now();
      statements.insertCourse.run(id, title, subject, description, JSON.stringify(profile || {}), ownerId, classId || null, visibility === 'all' ? 'all' : 'class', 'active', time, time);
      return courseRow(statements.courseById.get(id));
    },
    updateCourse({ id, ownerId, title, subject, description, profile, classId }) {
      const result = statements.updateCourse.run(title, subject, description, JSON.stringify(profile || {}), classId || null, now(), id, ownerId);
      return result.changes ? courseRow(statements.courseById.get(id)) : null;
    },
    courseDocuments(courseId) { return statements.documents.all(courseId); },
    courseDocumentText(courseId, documentId) { return statements.documentRow.get(courseId, documentId) || null; },
    courseContent(courseId) { return statements.documentsByCourse.all(courseId); },
    addDocuments(courseId, documents) {
      return transaction(() => {
        let sort = statements.documents.all(courseId).length;
        for (const doc of documents) {
          statements.insertDocument.run(doc.id, courseId, doc.title, doc.section || '', doc.text, sort++, now());
        }
        statements.touchCourse.run(now(), courseId);
        return statements.documents.all(courseId);
      });
    },
    removeDocument(courseId, documentId) {
      const removed = statements.deleteDocument.run(courseId, documentId).changes > 0;
      if (removed) statements.touchCourse.run(now(), courseId);
      return removed;
    },
    courseObjectives(courseId) { return statements.objectives.all(courseId); },
    replaceObjectives(courseId, objectives) {
      return transaction(() => {
        statements.deleteObjectives.run(courseId);
        objectives.forEach((item, index) => statements.insertObjective.run(item.id, courseId, item.code, item.description, item.weight, index));
        statements.touchCourse.run(now(), courseId);
        return statements.objectives.all(courseId);
      });
    },
    courseAssessments(courseId) { return statements.assessments.all(courseId); },
    courseMatrix(courseId) { return statements.matrix.all(courseId); },
    replaceAssessments(courseId, assessments, matrix) {
      return transaction(() => {
        statements.deleteMatrixForCourse.run(courseId);
        statements.deleteAssessments.run(courseId);
        assessments.forEach((item, index) => statements.insertAssessment.run(item.id, courseId, item.name, item.kind, item.maxScore, index));
        for (const entry of matrix) {
          if (Number(entry.weight) > 0) statements.insertMatrix.run(entry.assessmentId, entry.objectiveId, Number(entry.weight));
        }
        statements.touchCourse.run(now(), courseId);
        return { assessments: statements.assessments.all(courseId), matrix: statements.matrix.all(courseId) };
      });
    },
    courseScores(courseId) { return statements.scores.all(courseId); },
    upsertScores(courseId, rows) {
      return transaction(() => {
        for (const row of rows) {
          if (row.score === null || row.score === undefined || Number.isNaN(Number(row.score))) {
            statements.deleteScore.run(row.assessmentId, row.userId);
          } else {
            statements.upsertScore.run(courseId, row.assessmentId, row.userId, Number(row.score), now());
          }
        }
        statements.touchCourse.run(now(), courseId);
        return statements.scores.all(courseId);
      });
    },
    ensureBuiltinCourse({ id, ownerId, title, subject, description, profile, documents, objectives, assessments, matrix }) {
      const existing = statements.courseById.get(id);
      if (existing) return courseRow(existing);
      const created = this.createCourse({ id, title, subject, description, profile, ownerId, classId: null, visibility: 'all' });
      if (documents.length) this.addDocuments(id, documents);
      if (objectives.length) this.replaceObjectives(id, objectives);
      if (assessments.length) this.replaceAssessments(id, assessments, matrix);
      return created;
    },
    courseStudents(courseId) {
      const course = statements.courseById.get(courseId);
      if (!course) return [];
      if (course.class_id) return statements.studentsInClass.all(course.class_id);
      return statements.studentsOfTeacher.all(course.owner_id);
    },

    // ---- 作业、提交、自动批改与提醒 -----------------------------------------
    assignments(courseId) { return statements.assignmentsByCourse.all(courseId).map(assignmentRow); },
    assignment(id) { return assignmentRow(statements.assignmentById.get(id)); },
    createAssignment({ id, courseId, assessmentId = null, title, description = '', dueAt, maxScore = 100, rubric = '', createdBy }) {
      const time = now();
      statements.insertAssignment.run(id, courseId, assessmentId || null, title, description, dueAt, maxScore, rubric, 'published', createdBy, time, time);
      return assignmentRow(statements.assignmentById.get(id));
    },
    updateAssignment({ id, title, description, dueAt, maxScore, rubric, assessmentId, status }) {
      const current = statements.assignmentById.get(id);
      if (!current) return null;
      statements.updateAssignment.run(
        title ?? current.title, description ?? current.description, dueAt ?? current.due_at,
        maxScore ?? current.max_score, rubric ?? current.rubric,
        assessmentId === undefined ? current.assessment_id : (assessmentId || null),
        status === 'closed' ? 'closed' : status === 'published' ? 'published' : current.status,
        now(), id,
      );
      return assignmentRow(statements.assignmentById.get(id));
    },
    deleteAssignment(id) { return statements.deleteAssignment.run(id).changes > 0; },
    submissions(assignmentId) { return statements.submissionsByAssignment.all(assignmentId).map(submissionRow); },
    submissionFor(assignmentId, userId) { return submissionRow(statements.submissionByStudent.get(assignmentId, userId)); },
    submission(id) { return submissionRow(statements.submissionById.get(id)); },
    saveSubmission({ id, assignmentId, userId, content }) {
      const time = now();
      const existing = statements.submissionByStudent.get(assignmentId, userId);
      if (existing) {
        statements.updateSubmissionContent.run(content, time, time, assignmentId, userId);
      } else {
        statements.insertSubmission.run(id, assignmentId, userId, content, time, time, 'submitted', '[]', '[]');
      }
      return submissionRow(statements.submissionByStudent.get(assignmentId, userId));
    },
    gradeSubmission({ id, score, feedback, strengths = [], improvements = [], gradedBy = 'teacher', confidence = '', needsReview = false, reviewReason = '' }) {
      const time = now();
      statements.gradeSubmission.run(Number(score), feedback || '', JSON.stringify(strengths || []), JSON.stringify(improvements || []), time, gradedBy, confidence || '', needsReview ? 1 : 0, reviewReason || '', time, id);
      return submissionRow(statements.submissionById.get(id));
    },
    notifications(userId, limit = 30) {
      return statements.notificationsForUser.all(userId, Math.max(1, Math.min(100, Number(limit) || 30))).map(row => ({
        id: row.id, type: row.type, title: row.title, body: row.body,
        courseId: row.course_id || '', assignmentId: row.assignment_id || '',
        createdAt: Number(row.created_at), readAt: row.read_at ? Number(row.read_at) : null,
      }));
    },
    unreadNotificationCount(userId) { return Number(statements.unreadNotificationCount.get(userId).count || 0); },
    notifyUser({ userId, type, title, body, courseId = null, assignmentId = null }) {
      statements.insertNotification.run(randomUUID(), userId, type, title, body, courseId, assignmentId, now());
    },
    notifyMany({ userIds, type, title, body, courseId = null, assignmentId = null }) {
      return transaction(() => {
        const time = now();
        for (const userId of userIds) {
          statements.insertNotification.run(randomUUID(), userId, type, title, body, courseId, assignmentId, time);
        }
        return userIds.length;
      });
    },
    markNotificationRead(userId, id) { return statements.markNotificationRead.run(now(), id, userId).changes > 0; },
    markAllNotificationsRead(userId) { return statements.markAllNotificationsRead.run(now(), userId).changes; },
    classStudents(classId) { return statements.studentsInClass.all(classId); },
    findClassByName(name) {
      const value = typeof name === 'string' ? name.trim() : '';
      return value ? statements.classByName.get(value) || null : null;
    },
    classesForUser(user) {
      if (!user) return [];
      return user.role === 'admin' ? statements.classesAll.all() : statements.teacherClasses.all(user.id);
    },
    createClassWithStudents({ classId, name, users }) {
      return transaction(() => {
        statements.createClass.run(classId, name, now());
        const created = [];
        for (const user of users) {
          statements.createUser.run(user.id, user.username, user.displayName, 'student', user.passwordSalt, user.passwordHash, now());
          statements.membership.run(classId, user.id, now());
          created.push(publicUserById(user.id));
        }
        return { class: { id: classId, name }, users: created };
      });
    },
    addStudentsToClass({ classId, users }) {
      return transaction(() => {
        const classroom = statements.classById.get(classId);
        if (!classroom) throw new Error('class_not_found');
        const created = [];
        for (const user of users) {
          statements.createUser.run(user.id, user.username, user.displayName, 'student', user.passwordSalt, user.passwordHash, now());
          statements.membership.run(classId, user.id, now());
          created.push(publicUserById(user.id));
        }
        return { class: classroom, users: created };
      });
    },
    setCourseOwner(id, ownerId) { return statements.setCourseOwner.run(ownerId, now(), id).changes > 0; },
    deleteCourse(id, ownerId) { return statements.deleteCourse.run(id, ownerId).changes > 0; },
    classMember(classId, userId) { return Boolean(statements.membershipsExist.get(classId, userId)); },
    close() { db.close(); },
  };
}