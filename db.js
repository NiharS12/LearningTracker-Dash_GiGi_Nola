// db.js — opens SQLite, runs migrations, seeds users + concepts.
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const db = new Database(path.join(__dirname, 'tracker.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT UNIQUE,
  password_hash TEXT,
  display_name  TEXT
);

CREATE TABLE IF NOT EXISTS students (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id),
  name        TEXT NOT NULL,
  subject     TEXT NOT NULL CHECK (subject IN ('math','english')),
  grade_level TEXT,
  notes       TEXT,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS concepts (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (subject IN ('math','english')),
  UNIQUE(name, subject)
);

CREATE TABLE IF NOT EXISTS lessons (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER REFERENCES students(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT,
  order_index INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'locked'
              CHECK (status IN ('locked','current','completed','review'))
);

CREATE TABLE IF NOT EXISTS lesson_concepts (
  lesson_id  INTEGER REFERENCES lessons(id) ON DELETE CASCADE,
  concept_id INTEGER REFERENCES concepts(id),
  PRIMARY KEY (lesson_id, concept_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY,
  lesson_id   INTEGER REFERENCES lessons(id),
  review_date TEXT DEFAULT (datetime('now')),
  notes       TEXT
);

CREATE TABLE IF NOT EXISTS concept_scores (
  review_id  INTEGER REFERENCES reviews(id) ON DELETE CASCADE,
  concept_id INTEGER REFERENCES concepts(id),
  score      INTEGER CHECK (score BETWEEN 1 AND 5),
  comment    TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  data    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
`);

// Add role/active columns when upgrading an existing tracker.db.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColumns.includes('role')) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'teacher'");
}
if (!userColumns.includes('active')) {
  db.exec('ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
}

// Per-concept comments recorded while scoring (upgrade path for older DBs).
const scoreColumns = db.prepare('PRAGMA table_info(concept_scores)').all().map((c) => c.name);
if (!scoreColumns.includes('comment')) {
  db.exec('ALTER TABLE concept_scores ADD COLUMN comment TEXT');
}

// No hardcoded accounts: on a fresh database the app walks the first visitor
// through /setup to create the admin, who then creates volunteer accounts.
function needsSetup() {
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
}

function seedConcepts() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM concepts').get().n;
  if (count > 0) return;

  const starters = {
    math: [
      'Counting', 'Addition', 'Subtraction', 'Place Value', 'Multiplication',
      'Division', 'Fractions', 'Decimals', 'Measurement', 'Shapes',
      'Time & Money', 'Word Problems'
    ],
    english: [
      'Letter Recognition', 'Phonics', 'Sight Words', 'Reading Comprehension',
      'Vocabulary', 'Spelling', 'Sentence Structure', 'Punctuation',
      'Verbs & Tenses', 'Writing Paragraphs', 'Storytelling', 'Listening Skills'
    ]
  };
  const insert = db.prepare('INSERT INTO concepts (name, subject) VALUES (?, ?)');
  const tx = db.transaction(() => {
    for (const [subject, names] of Object.entries(starters)) {
      for (const name of names) insert.run(name, subject);
    }
  });
  tx();
}

seedConcepts();

// Session secret persists across restarts so logins survive a server restart.
function getSessionSecret() {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'session_secret'").get();
  if (row) return row.value;
  const secret = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO meta (key, value) VALUES ('session_secret', ?)").run(secret);
  return secret;
}

// Mastery = recency-weighted average of the last 3 scores for this student+concept
// (weights 0.5 / 0.3 / 0.2, newest first, normalized when fewer than 3 exist).
// Never stored — always derived on demand.
const lastScoresStmt = db.prepare(`
  SELECT cs.score
  FROM concept_scores cs
  JOIN reviews r ON r.id = cs.review_id
  JOIN lessons l ON l.id = r.lesson_id
  WHERE l.student_id = ? AND cs.concept_id = ?
  ORDER BY r.review_date DESC, r.id DESC
  LIMIT 3
`);

function conceptMastery(studentId, conceptId) {
  const rows = lastScoresStmt.all(studentId, conceptId);
  if (rows.length === 0) return null;
  const weights = [0.5, 0.3, 0.2];
  let sum = 0;
  let weightSum = 0;
  rows.forEach((row, i) => {
    sum += row.score * weights[i];
    weightSum += weights[i];
  });
  return sum / weightSum;
}

// Concepts this student has been scored on whose most recent score is 21+ days old.
const staleStmt = db.prepare(`
  SELECT c.id, c.name, MAX(r.review_date) AS last_scored
  FROM concept_scores cs
  JOIN reviews r ON r.id = cs.review_id
  JOIN lessons l ON l.id = r.lesson_id
  JOIN concepts c ON c.id = cs.concept_id
  WHERE l.student_id = ?
  GROUP BY c.id, c.name
  HAVING MAX(r.review_date) < datetime('now', '-21 days')
  ORDER BY last_scored ASC
`);

function staleConcepts(studentId) {
  return staleStmt.all(studentId);
}

// Every concept this student has been scored on, with last-reviewed date.
const scoredConceptsStmt = db.prepare(`
  SELECT c.id, c.name, MAX(r.review_date) AS last_scored
  FROM concept_scores cs
  JOIN reviews r ON r.id = cs.review_id
  JOIN lessons l ON l.id = r.lesson_id
  JOIN concepts c ON c.id = cs.concept_id
  WHERE l.student_id = ?
  GROUP BY c.id, c.name
  ORDER BY c.name COLLATE NOCASE
`);

function masteryTable(studentId) {
  return scoredConceptsStmt.all(studentId).map((row) => ({
    concept_id: row.id,
    name: row.name,
    last_scored: row.last_scored,
    mastery: Math.round(conceptMastery(studentId, row.id) * 10) / 10
  }));
}

module.exports = { db, getSessionSecret, needsSetup, conceptMastery, staleConcepts, masteryTable };
