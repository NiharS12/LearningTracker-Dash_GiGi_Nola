// routes/admin.js — admin mode: manage volunteer accounts, reallocate students,
// and review the progression of every student. Mounted behind requireAdmin.
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, masteryTable } = require('../db');

const router = express.Router();

// All users with student counts (for the user table and reassign dropdowns).
router.get('/api/admin/users', (req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.active,
              (SELECT COUNT(*) FROM students s WHERE s.user_id = u.id) AS student_count
       FROM users u
       ORDER BY u.active DESC, u.display_name COLLATE NOCASE`
    )
    .all();
  res.json({ users });
});

// Create a volunteer (or another admin).
router.post('/api/admin/users', (req, res) => {
  const { username, password, display_name, role } = req.body || {};
  const uname = typeof username === 'string' ? username.trim().toLowerCase() : '';
  const dname = typeof display_name === 'string' ? display_name.trim() : '';
  if (!uname || !/^[a-z0-9_.-]{3,30}$/.test(uname)) {
    return res.status(400).json({ error: 'Username must be 3–30 characters (letters, numbers, . _ -).' });
  }
  if (!dname) {
    return res.status(400).json({ error: 'Please add a display name.' });
  }
  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const newRole = role === 'admin' ? 'admin' : 'teacher';

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(uname);
  if (existing) {
    return res.status(400).json({ error: `The username "${uname}" is already taken.` });
  }
  const result = db
    .prepare('INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)')
    .run(uname, bcrypt.hashSync(password, 10), dname, newRole);
  const user = db
    .prepare('SELECT id, username, display_name, role, active FROM users WHERE id = ?')
    .get(result.lastInsertRowid);
  res.status(201).json({ user });
});

// Deactivate a volunteer (soft delete). Their login stops working, but all
// history stays and their students keep their progression — those students
// show up flagged for transfer until reassigned.
router.delete('/api/admin/users/:id', (req, res) => {
  const target = db
    .prepare('SELECT id, display_name, role, active FROM users WHERE id = ?')
    .get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.id === req.user.id) {
    return res.status(400).json({ error: "You can't deactivate your own account." });
  }
  if (target.role === 'admin') {
    const activeAdmins = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1")
      .get().n;
    if (activeAdmins <= 1) {
      return res.status(400).json({ error: "You can't deactivate the last active admin." });
    }
  }
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(target.id);
  const flagged = db
    .prepare('SELECT COUNT(*) AS n FROM students WHERE user_id = ?')
    .get(target.id).n;
  res.json({
    ok: true,
    flagged_students: flagged,
    message:
      flagged > 0
        ? `${target.display_name} is deactivated. ${flagged} student${flagged === 1 ? ' is' : 's are'} now flagged for transfer.`
        : `${target.display_name} is deactivated.`
  });
});

// Reactivate a returning volunteer.
router.patch('/api/admin/users/:id', (req, res) => {
  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  db.prepare('UPDATE users SET active = 1 WHERE id = ?').run(target.id);
  res.json({ ok: true });
});

// Aggregated metrics for the admin dashboard charts.
router.get('/api/admin/insights', (req, res) => {
  const tutors = db
    .prepare(
      `SELECT u.id, u.display_name AS name, u.active,
              (SELECT COUNT(*) FROM students s WHERE s.user_id = u.id) AS students,
              (SELECT COUNT(*) FROM lessons l JOIN students s ON s.id = l.student_id
               WHERE s.user_id = u.id) AS lessons_total,
              (SELECT COUNT(*) FROM lessons l JOIN students s ON s.id = l.student_id
               WHERE s.user_id = u.id AND l.status = 'completed') AS lessons_completed,
              (SELECT COUNT(*) FROM reviews r JOIN lessons l ON l.id = r.lesson_id
               JOIN students s ON s.id = l.student_id
               WHERE s.user_id = u.id AND r.review_date >= datetime('now', '-30 days')) AS sessions_30d
       FROM users u
       ORDER BY u.display_name COLLATE NOCASE`
    )
    .all();

  // Mastery values per tutor and overall distribution, derived on demand.
  const students = db.prepare('SELECT id, user_id FROM students').all();
  const masteryByTutor = new Map();
  const distribution = { strong: 0, developing: 0, needs_help: 0 };
  for (const s of students) {
    for (const m of masteryTable(s.id)) {
      if (!masteryByTutor.has(s.user_id)) masteryByTutor.set(s.user_id, []);
      masteryByTutor.get(s.user_id).push(m.mastery);
      if (m.mastery >= 4) distribution.strong++;
      else if (m.mastery >= 3) distribution.developing++;
      else distribution.needs_help++;
    }
  }
  for (const t of tutors) {
    const values = masteryByTutor.get(t.id) || [];
    t.concepts_scored = values.length;
    t.avg_mastery = values.length
      ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10
      : null;
  }

  // Sessions per week for the last 8 weeks (oldest first).
  const daily = db
    .prepare(
      `SELECT date(review_date) AS day, COUNT(*) AS n
       FROM reviews
       WHERE review_date >= datetime('now', '-56 days')
       GROUP BY date(review_date)`
    )
    .all();
  const weeks = [];
  const DAY = 24 * 60 * 60 * 1000;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = 7; i >= 0; i--) {
    const start = new Date(today.getTime() - (i * 7 + 6) * DAY);
    const end = new Date(today.getTime() - i * 7 * DAY);
    weeks.push({ start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), count: 0 });
  }
  for (const row of daily) {
    const week = weeks.find((w) => row.day >= w.start && row.day <= w.end);
    if (week) week.count += row.n;
  }

  const totals = {
    students: students.length,
    active_teachers: db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get().n,
    sessions_30d: tutors.reduce((sum, t) => sum + t.sessions_30d, 0),
    lessons_completed: tutors.reduce((sum, t) => sum + t.lessons_completed, 0),
    needs_transfer: db
      .prepare('SELECT COUNT(*) AS n FROM students s JOIN users u ON u.id = s.user_id WHERE u.active = 0')
      .get().n
  };

  res.json({
    totals,
    tutors: tutors.filter((t) => t.students > 0 || t.lessons_total > 0),
    weekly_sessions: weeks,
    mastery_distribution: distribution
  });
});

// Dashboard: every student's progression across all teachers.
router.get('/api/admin/students', (req, res) => {
  const students = db
    .prepare(
      `SELECT s.id, s.name, s.subject, s.grade_level,
              u.id AS teacher_id, u.display_name AS teacher_name, u.active AS teacher_active,
              (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id) AS total_lessons,
              (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id AND l.status = 'completed') AS completed_lessons,
              (SELECT MAX(r.review_date) FROM reviews r JOIN lessons l ON l.id = r.lesson_id
               WHERE l.student_id = s.id) AS last_review
       FROM students s
       JOIN users u ON u.id = s.user_id
       ORDER BY s.name COLLATE NOCASE`
    )
    .all();

  for (const s of students) {
    const mastery = masteryTable(s.id);
    s.concepts_scored = mastery.length;
    s.avg_mastery = mastery.length
      ? Math.round((mastery.reduce((sum, m) => sum + m.mastery, 0) / mastery.length) * 10) / 10
      : null;
    s.needs_transfer = s.teacher_active === 0;
  }
  res.json({ students });
});

// Reallocate a student to another (active) teacher. All lessons, reviews, and
// mastery history travel with the student untouched.
router.post('/api/admin/students/:id/reassign', (req, res) => {
  const student = db.prepare('SELECT id, name, user_id FROM students WHERE id = ?').get(req.params.id);
  if (!student) return res.status(404).json({ error: 'Student not found.' });

  const targetId = Number(req.body && req.body.user_id);
  const target = db
    .prepare('SELECT id, display_name, active FROM users WHERE id = ?')
    .get(targetId);
  if (!target) return res.status(400).json({ error: 'Choose a teacher to transfer to.' });
  if (!target.active) {
    return res.status(400).json({ error: `${target.display_name} is deactivated — pick an active teacher.` });
  }
  if (target.id === student.user_id) {
    return res.status(400).json({ error: `${student.name} is already with ${target.display_name}.` });
  }
  db.prepare('UPDATE students SET user_id = ? WHERE id = ?').run(target.id, student.id);
  res.json({ ok: true, message: `${student.name} is now with ${target.display_name}.` });
});

module.exports = router;
