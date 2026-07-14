// routes/lessons.js — lesson plan management + concept picker endpoints.
const express = require('express');
const { db } = require('../db');

const router = express.Router();

const SUBJECTS = ['math', 'english'];

function getOwnedStudent(req, studentId) {
  return db
    .prepare('SELECT * FROM students WHERE id = ? AND user_id = ?')
    .get(studentId, req.session.userId);
}

function getOwnedLesson(req, lessonId) {
  return db
    .prepare(
      `SELECT l.*, s.name AS student_name, s.subject AS student_subject, s.user_id
       FROM lessons l
       JOIN students s ON s.id = l.student_id
       WHERE l.id = ? AND s.user_id = ?`
    )
    .get(lessonId, req.session.userId);
}

// Concepts for the picker, filtered by subject.
router.get('/api/concepts', (req, res) => {
  const { subject } = req.query;
  if (!SUBJECTS.includes(subject)) {
    return res.status(400).json({ error: 'Please choose Math or English.' });
  }
  const concepts = db
    .prepare('SELECT id, name, subject FROM concepts WHERE subject = ? ORDER BY name COLLATE NOCASE')
    .all(subject);
  res.json({ concepts });
});

// Inline "add new concept": find-or-create by name + subject.
router.post('/api/concepts', (req, res) => {
  const { name, subject } = req.body || {};
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return res.status(400).json({ error: 'Concept name is required.' });
  if (!SUBJECTS.includes(subject)) {
    return res.status(400).json({ error: 'Please choose Math or English.' });
  }
  const existing = db
    .prepare('SELECT id, name, subject FROM concepts WHERE lower(name) = lower(?) AND subject = ?')
    .get(trimmed, subject);
  if (existing) return res.json({ concept: existing, created: false });

  const result = db
    .prepare('INSERT INTO concepts (name, subject) VALUES (?, ?)')
    .run(trimmed, subject);
  const concept = db
    .prepare('SELECT id, name, subject FROM concepts WHERE id = ?')
    .get(result.lastInsertRowid);
  res.status(201).json({ concept, created: true });
});

// Single lesson (for the review screen).
router.get('/api/lessons/:id', (req, res) => {
  const lesson = getOwnedLesson(req, req.params.id);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });
  const concepts = db
    .prepare(
      `SELECT c.id, c.name
       FROM lesson_concepts lc
       JOIN concepts c ON c.id = lc.concept_id
       WHERE lc.lesson_id = ?
       ORDER BY c.name COLLATE NOCASE`
    )
    .all(lesson.id);
  res.json({
    lesson: {
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      status: lesson.status,
      student_id: lesson.student_id,
      student_name: lesson.student_name,
      subject: lesson.student_subject,
      concepts
    }
  });
});

// Add a lesson to a student's plan. First lesson becomes 'current', later ones 'locked'.
router.post('/api/students/:id/lessons', (req, res) => {
  const student = getOwnedStudent(req, req.params.id);
  if (!student) return res.status(404).json({ error: 'Student not found.' });

  const { title, description } = req.body || {};
  const trimmedTitle = typeof title === 'string' ? title.trim() : '';
  if (!trimmedTitle) return res.status(400).json({ error: 'Every lesson needs a title!' });

  const conceptIds = Array.isArray(req.body.concept_ids)
    ? [...new Set(req.body.concept_ids.map(Number).filter(Number.isInteger))]
    : [];
  const newConcepts = Array.isArray(req.body.new_concepts)
    ? req.body.new_concepts.map((n) => String(n).trim()).filter(Boolean)
    : [];

  if (conceptIds.length > 0) {
    const placeholders = conceptIds.map(() => '?').join(',');
    const valid = db
      .prepare(`SELECT COUNT(*) AS n FROM concepts WHERE id IN (${placeholders}) AND subject = ?`)
      .get(...conceptIds, student.subject).n;
    if (valid !== conceptIds.length) {
      return res.status(400).json({ error: `Some concepts don't belong to ${student.subject}.` });
    }
  }

  const findConcept = db.prepare(
    'SELECT id FROM concepts WHERE lower(name) = lower(?) AND subject = ?'
  );
  const insertConcept = db.prepare('INSERT INTO concepts (name, subject) VALUES (?, ?)');
  const insertLesson = db.prepare(
    'INSERT INTO lessons (student_id, title, description, order_index, status) VALUES (?, ?, ?, ?, ?)'
  );
  const linkConcept = db.prepare(
    'INSERT OR IGNORE INTO lesson_concepts (lesson_id, concept_id) VALUES (?, ?)'
  );

  let lessonId;
  const tx = db.transaction(() => {
    const allIds = new Set(conceptIds);
    for (const name of newConcepts) {
      const found = findConcept.get(name, student.subject);
      allIds.add(found ? found.id : insertConcept.run(name, student.subject).lastInsertRowid);
    }
    if (allIds.size === 0) {
      throw Object.assign(new Error('Pick at least one concept for this lesson.'), { status: 400 });
    }

    const row = db
      .prepare(
        `SELECT COALESCE(MAX(order_index), 0) AS max_order,
                SUM(CASE WHEN status = 'current' THEN 1 ELSE 0 END) AS current_count
         FROM lessons WHERE student_id = ?`
      )
      .get(student.id);
    // First lesson (or a plan with nothing in progress) becomes 'current';
    // anything added while a lesson is in progress starts 'locked'.
    const status = row.current_count ? 'locked' : 'current';
    lessonId = insertLesson.run(
      student.id,
      trimmedTitle,
      typeof description === 'string' ? description.trim() : '',
      row.max_order + 1,
      status
    ).lastInsertRowid;
    for (const cid of allIds) linkConcept.run(lessonId, cid);
  });

  try {
    tx();
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    throw err;
  }

  const lesson = db.prepare('SELECT * FROM lessons WHERE id = ?').get(lessonId);
  res.status(201).json({ lesson });
});

// Delete a lesson, renumber order_index to stay contiguous, and make sure
// the plan still has a 'current' lesson if any unlocked work remains.
router.delete('/api/lessons/:id', (req, res) => {
  const lesson = getOwnedLesson(req, req.params.id);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });

  const reviewCount = db
    .prepare('SELECT COUNT(*) AS n FROM reviews WHERE lesson_id = ?')
    .get(lesson.id).n;
  if (reviewCount > 0) {
    return res.status(400).json({
      error: 'This lesson already has scored sessions, so it stays in the record and can\'t be deleted.'
    });
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM lessons WHERE id = ?').run(lesson.id);

    const remaining = db
      .prepare('SELECT id, status FROM lessons WHERE student_id = ? ORDER BY order_index')
      .all(lesson.student_id);
    remaining.forEach((l, i) => {
      db.prepare('UPDATE lessons SET order_index = ? WHERE id = ?').run(i + 1, l.id);
    });

    const hasCurrent = remaining.some((l) => l.status === 'current');
    if (!hasCurrent) {
      const nextUp = remaining.find((l) => l.status === 'locked');
      if (nextUp) {
        db.prepare("UPDATE lessons SET status = 'current' WHERE id = ?").run(nextUp.id);
      }
    }
  });
  tx();

  res.json({ ok: true });
});

module.exports = router;
