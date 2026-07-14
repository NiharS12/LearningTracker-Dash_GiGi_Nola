// routes/reviews.js — review submission + the progression engine.
// Everything runs inside one transaction: insert review, insert scores,
// decide reinforce vs advance, and return the decision.
const express = require('express');
const { db, conceptMastery, staleConcepts } = require('../db');

const router = express.Router();

const MASTERY_THRESHOLD = 3.0;

router.post('/api/lessons/:id/reviews', (req, res) => {
  const lesson = db
    .prepare(
      `SELECT l.*, s.id AS sid, s.name AS student_name
       FROM lessons l
       JOIN students s ON s.id = l.student_id
       WHERE l.id = ? AND s.user_id = ?`
    )
    .get(req.params.id, req.session.userId);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });

  if (lesson.status !== 'current') {
    return res.status(400).json({ error: 'Only the current lesson can be reviewed.' });
  }

  const linked = db
    .prepare(
      `SELECT c.id, c.name
       FROM lesson_concepts lc
       JOIN concepts c ON c.id = lc.concept_id
       WHERE lc.lesson_id = ?`
    )
    .all(lesson.id);
  if (linked.length === 0) {
    return res.status(400).json({
      error: 'This lesson has no concepts linked, so there\'s nothing to score.'
    });
  }

  const scores = Array.isArray(req.body.scores) ? req.body.scores : [];
  const scoreByConcept = new Map();
  for (const entry of scores) {
    const conceptId = Number(entry && entry.concept_id);
    const score = Number(entry && entry.score);
    if (!Number.isInteger(conceptId) || !Number.isInteger(score) || score < 1 || score > 5) {
      return res.status(400).json({ error: 'Each score must be a whole number from 1 to 5.' });
    }
    let comment = typeof entry.comment === 'string' ? entry.comment.trim() : '';
    if (comment.length > 500) comment = comment.slice(0, 500);
    scoreByConcept.set(conceptId, { score, comment: comment || null });
  }
  const missing = linked.filter((c) => !scoreByConcept.has(c.id));
  if (missing.length > 0) {
    return res.status(400).json({
      error: `Please score every concept before submitting (missing: ${missing.map((c) => c.name).join(', ')}).`
    });
  }

  const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

  const insertReview = db.prepare('INSERT INTO reviews (lesson_id, notes) VALUES (?, ?)');
  const insertScore = db.prepare(
    'INSERT INTO concept_scores (review_id, concept_id, score, comment) VALUES (?, ?, ?, ?)'
  );

  const tx = db.transaction(() => {
    const reviewId = insertReview.run(lesson.id, notes).lastInsertRowid;
    for (const concept of linked) {
      const entry = scoreByConcept.get(concept.id);
      insertScore.run(reviewId, concept.id, entry.score, entry.comment);
    }

    // Progression engine step 1–2: derive mastery, split weak vs strong.
    const masteries = linked.map((concept) => ({
      concept_id: concept.id,
      name: concept.name,
      mastery: Math.round(conceptMastery(lesson.sid, concept.id) * 10) / 10
    }));
    const weak = masteries.filter((m) => m.mastery < MASTERY_THRESHOLD);

    if (weak.length > 0) {
      // Reinforce: mark this lesson 'review' and slot in an auto review lesson
      // right after it, linked only to the weak concepts.
      db.prepare("UPDATE lessons SET status = 'review' WHERE id = ?").run(lesson.id);
      db.prepare(
        'UPDATE lessons SET order_index = order_index + 1 WHERE student_id = ? AND order_index > ?'
      ).run(lesson.sid, lesson.order_index);
      const reviewTitle = `Review: ${lesson.title}`;
      const newLessonId = db
        .prepare(
          "INSERT INTO lessons (student_id, title, description, order_index, status) VALUES (?, ?, ?, ?, 'current')"
        )
        .run(
          lesson.sid,
          reviewTitle,
          `Auto-added reinforcement for: ${weak.map((w) => w.name).join(', ')}`,
          lesson.order_index + 1
        ).lastInsertRowid;
      const link = db.prepare(
        'INSERT INTO lesson_concepts (lesson_id, concept_id) VALUES (?, ?)'
      );
      for (const w of weak) link.run(newLessonId, w.concept_id);

      const weakNames = weak.map((w) => w.name).join(', ');
      return {
        action: 'reinforce',
        weak_concepts: weak,
        masteries,
        new_lesson_title: reviewTitle,
        message: `Nice session! ${weakNames} could use one more look, so I added "${reviewTitle}" as the next lesson.`
      };
    }

    // Advance: complete this lesson and unlock the next one by order.
    db.prepare("UPDATE lessons SET status = 'completed' WHERE id = ?").run(lesson.id);
    const next = db
      .prepare(
        `SELECT id, title FROM lessons
         WHERE student_id = ? AND order_index > ? AND status = 'locked'
         ORDER BY order_index LIMIT 1`
      )
      .get(lesson.sid, lesson.order_index);
    if (next) {
      db.prepare("UPDATE lessons SET status = 'current' WHERE id = ?").run(next.id);
    }

    // Step 3: staleness check — concepts not scored in 21+ days.
    const warmups = staleConcepts(lesson.sid);

    let message = next
      ? `Amazing work! "${lesson.title}" is complete. Next up: "${next.title}".`
      : `Amazing work! "${lesson.title}" is complete — that was the last lesson in the plan. Time to add more!`;
    if (warmups.length > 0) {
      message += ` Warm-up idea: it's been a while since ${warmups.map((w) => w.name).join(', ')}.`;
    }

    return {
      action: 'advance',
      masteries,
      next_lesson_title: next ? next.title : null,
      warmup_suggestions: warmups,
      message
    };
  });

  res.json(tx());
});

module.exports = router;
