# Database Schema

One SQLite file (`tracker.db`, WAL mode, foreign keys on) holds everything: accounts, rosters, lesson plans, scoring history, and even login sessions. The schema is created idempotently on startup by [`db.js`](db.js); lightweight migrations (`PRAGMA table_info` + `ALTER TABLE`) upgrade older databases in place.

## Entity-relationship diagram

```mermaid
erDiagram
    users ||--o{ students : "teaches"
    students ||--o{ lessons : "has ordered plan of"
    lessons ||--o{ lesson_concepts : ""
    concepts ||--o{ lesson_concepts : ""
    lessons ||--o{ reviews : "scored in"
    reviews ||--o{ concept_scores : ""
    concepts ||--o{ concept_scores : ""

    users {
        integer id PK
        text username UK
        text password_hash "bcrypt"
        text display_name
        text role "teacher | admin"
        integer active "soft delete flag"
    }
    students {
        integer id PK
        integer user_id FK "owning teacher"
        text name
        text subject "math | english"
        text grade_level
        text notes
        text created_at
    }
    concepts {
        integer id PK
        text name
        text subject "unique with name"
    }
    lessons {
        integer id PK
        integer student_id FK "cascade delete"
        text title
        text description
        integer order_index "contiguous 1..n"
        text status "locked | current | completed | review"
    }
    lesson_concepts {
        integer lesson_id PK,FK "cascade delete"
        integer concept_id PK,FK
    }
    reviews {
        integer id PK
        integer lesson_id FK
        text review_date
        text notes "session notes"
    }
    concept_scores {
        integer review_id FK "cascade delete"
        integer concept_id FK
        integer score "1..5"
        text comment "optional, per concept"
    }
```

Two infrastructure tables sit alongside the domain model: **`sessions`** (`sid`, `data`, `expires`) backs `express-session` so logins survive server restarts, and **`meta`** (key/value) stores the persistent session-signing secret.

## DDL

```sql
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT UNIQUE,
  password_hash TEXT,
  display_name  TEXT,
  role          TEXT NOT NULL DEFAULT 'teacher',   -- 'teacher' | 'admin'
  active        INTEGER NOT NULL DEFAULT 1         -- 0 = deactivated (soft delete)
);

CREATE TABLE students (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id),
  name        TEXT NOT NULL,
  subject     TEXT NOT NULL CHECK (subject IN ('math','english')),
  grade_level TEXT,
  notes       TEXT,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE concepts (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (subject IN ('math','english')),
  UNIQUE(name, subject)
);

CREATE TABLE lessons (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER REFERENCES students(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT,
  order_index INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'locked'
              CHECK (status IN ('locked','current','completed','review'))
);

CREATE TABLE lesson_concepts (
  lesson_id  INTEGER REFERENCES lessons(id) ON DELETE CASCADE,
  concept_id INTEGER REFERENCES concepts(id),
  PRIMARY KEY (lesson_id, concept_id)
);

CREATE TABLE reviews (
  id          INTEGER PRIMARY KEY,
  lesson_id   INTEGER REFERENCES lessons(id),
  review_date TEXT DEFAULT (datetime('now')),
  notes       TEXT
);

CREATE TABLE concept_scores (
  review_id  INTEGER REFERENCES reviews(id) ON DELETE CASCADE,
  concept_id INTEGER REFERENCES concepts(id),
  score      INTEGER CHECK (score BETWEEN 1 AND 5),
  comment    TEXT                                   -- optional per-concept note
);

CREATE TABLE sessions (                             -- express-session store
  sid     TEXT PRIMARY KEY,
  data    TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE TABLE meta (                                 -- key/value (session secret)
  key   TEXT PRIMARY KEY,
  value TEXT
);
```

## Design decisions

**Mastery is derived, never stored.** A student's mastery of a concept is the recency-weighted average of their last 3 scores (weights 0.5 / 0.3 / 0.2, normalized when fewer exist). Storing it would create a cache to invalidate; computing it on demand keeps one source of truth:

```sql
SELECT cs.score
FROM concept_scores cs
JOIN reviews r ON r.id = cs.review_id
JOIN lessons l ON l.id = r.lesson_id
WHERE l.student_id = ? AND cs.concept_id = ?
ORDER BY r.review_date DESC, r.id DESC
LIMIT 3;
```

**Reviews and scores are append-only.** Session history is a record of what happened, so nothing edits or deletes it. This is also why lessons with recorded sessions can't be deleted — it would orphan the score history that mastery is computed from.

**Users are soft-deleted, not dropped.** `active = 0` blocks login instantly (checked on every request, so live sessions die too) while preserving every review the volunteer ever recorded. "Needs transfer" is *derived* — any student whose owner has `active = 0` — so no flag can ever drift out of sync with reality.

**Tenant isolation lives in the queries.** `user_id` always comes from the server-side session, never the request body, and every student query filters `WHERE user_id = ?`. Admin routes are the only ones that query across teachers.

**Progression is transactional.** Submitting a review inserts the review + scores, recomputes mastery, and either completes the lesson (unlocking the next by `order_index`) or flips it to `review` and splices in an auto-generated reinforcement lesson (shifting later `order_index` values by +1) — all in a single `better-sqlite3` transaction, so a crash can't leave a plan half-updated.

**Staleness is a query, not a job.** Warm-up suggestions (concepts unseen for 21+ days) are computed at review time with a `GROUP BY ... HAVING MAX(review_date) < datetime('now','-21 days')` — no scheduler needed.
