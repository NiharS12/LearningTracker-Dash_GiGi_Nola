// routes/students.js — student CRUD, scoped to the logged-in teacher.
const express = require('express');
const { db, masteryTable } = require('../db');

const router = express.Router();

const SUBJECTS = ['math', 'english'];

// List the logged-in teacher's students with a mini progress summary.
router.get('/api/students', (req, res) => {
  const students = db
    .prepare(
      `SELECT s.id, s.name, s.subject, s.grade_level, s.notes, s.created_at,
              (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id) AS total_lessons,
              (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id AND l.status = 'completed') AS completed_lessons
       FROM students s
       WHERE s.user_id = ?
       ORDER BY s.name COLLATE NOCASE`
    )
    .all(req.session.userId);
  res.json({ students });
});

router.post('/api/students', (req, res) => {
  const { name, subject, grade_level, notes } = req.body || {};
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  if (!trimmedName) {
    return res.status(400).json({ error: 'Every student needs a name!' });
  }
  if (!SUBJECTS.includes(subject)) {
    return res.status(400).json({ error: 'Please choose Math or English.' });
  }
  const result = db
    .prepare(
      'INSERT INTO students (user_id, name, subject, grade_level, notes) VALUES (?, ?, ?, ?, ?)'
    )
    .run(
      req.session.userId,
      trimmedName,
      subject,
      typeof grade_level === 'string' ? grade_level.trim() : '',
      typeof notes === 'string' ? notes.trim() : ''
    );
  const student = db
    .prepare('SELECT * FROM students WHERE id = ? AND user_id = ?')
    .get(result.lastInsertRowid, req.session.userId);
  res.status(201).json({ student });
});

// Full student detail: info + ordered lesson plan (with concepts) + mastery table.
router.get('/api/students/:id', (req, res) => {
  const student = db
    .prepare('SELECT * FROM students WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.session.userId);
  if (!student) return res.status(404).json({ error: 'Student not found.' });

  const lessons = db
    .prepare(
      `SELECT l.id, l.title, l.description, l.order_index, l.status,
              (SELECT COUNT(*) FROM reviews r WHERE r.lesson_id = l.id) AS review_count
       FROM lessons l
       WHERE l.student_id = ?
       ORDER BY l.order_index`
    )
    .all(student.id);

  const conceptStmt = db.prepare(
    `SELECT c.id, c.name
     FROM lesson_concepts lc
     JOIN concepts c ON c.id = lc.concept_id
     WHERE lc.lesson_id = ?
     ORDER BY c.name COLLATE NOCASE`
  );
  for (const lesson of lessons) {
    lesson.concepts = conceptStmt.all(lesson.id);
  }

  // Session history: past reviews with notes and per-concept scores/comments.
  const history = db
    .prepare(
      `SELECT r.id, r.review_date, r.notes, l.title AS lesson_title
       FROM reviews r
       JOIN lessons l ON l.id = r.lesson_id
       WHERE l.student_id = ?
       ORDER BY r.review_date DESC, r.id DESC
       LIMIT 25`
    )
    .all(student.id);
  const scoreStmt = db.prepare(
    `SELECT c.name, cs.score, cs.comment
     FROM concept_scores cs
     JOIN concepts c ON c.id = cs.concept_id
     WHERE cs.review_id = ?
     ORDER BY c.name COLLATE NOCASE`
  );
  for (const review of history) {
    review.scores = scoreStmt.all(review.id);
  }

  res.json({
    student,
    lessons,
    mastery: masteryTable(student.id),
    history,
    completed_lessons: lessons.filter((l) => l.status === 'completed').length,
    total_lessons: lessons.length
  });
});

module.exports = router;
