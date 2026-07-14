# GiGi's New Orleans Student Progress System 🌟

A lesson-tracking web app for volunteer tutors and teachers on one local network — built for GiGi's Playhouse New Orleans. Tutors log in from any device on the WiFi, build per-student lesson plans tagged with concepts, and score each session 1–5 per concept. The app adapts the plan automatically and gives admins a live dashboard of every student's progression.

Runs as a single Node.js process with one SQLite file. **No internet required at runtime** — no CDNs, no external services, no charting libraries.

## Quick start

```bash
npm install
npm start
```

On first run the app creates `tracker.db`, seeds ~24 starter concepts (12 math, 12 english), and prints the LAN URL(s):

```
Open http://192.168.1.50:3000 on any device on this network
```

### Other ways to run it

- **`node server.js`** — `npm start` is just an alias for this; npm is only needed for the one-time install.
- **Double-click `Start-GiGis-Tracker.command`** (macOS) — clears the terminal, prints a banner with the addresses, starts the server, and opens the app in your browser automatically. Installs dependencies itself on first use. Ctrl+C or closing the window stops it.
- **Auto-start at login** (macOS) — save this as `~/Library/LaunchAgents/org.gigis.tracker.plist` (fix paths to match your machine; check `which node`), then `launchctl load` it:

  ```xml
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0"><dict>
    <key>Label</key><string>org.gigis.tracker</string>
    <key>ProgramArguments</key>
    <array><string>/usr/local/bin/node</string><string>server.js</string></array>
    <key>WorkingDirectory</key><string>/path/to/this/folder</string>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
  </dict></plist>
  ```

## First launch — onboarding

There are no preset accounts or passwords. The very first visit walks you through setup:

1. **Create the admin account** — your name, username, and password.
2. **Add your volunteers** — you land in the admin console; **+ Add Teacher** creates each account with a temporary password you hand over privately. Add more teachers (or additional admins) any time.
3. **Volunteers take it from there** — they log in from their own phone/tablet/laptop on the same WiFi, add students, plan lessons, and score sessions.

Logins persist across server restarts (sessions live in SQLite) and expire after two weeks of disuse.

## What tutors can do

- **Students** — each tutor sees *only their own students* (enforced server-side on every query). Adding a student requires choosing **Math or English**, which filters every concept list for that student from then on.
- **Lesson plans** — an ordered plan per student, shown as a stepper: ✓ completed, ★ current (with a Start Review button), ↺ needs reinforcement (amber), 🔒 locked. Lessons are tagged with concepts from the starter list or created inline ("add a new concept"). Lessons without scored sessions can be deleted; the plan renumbers itself.
- **Session reviews** — one tap per concept on big 1–5 buttons (red → green, with plain-language labels from "Struggling" to "Mastered"), an optional **💬 comment per concept** ("counts past 10, gets stuck at 14"), and session notes.
- **Session history** — every scored session on the student page, newest first, with score chips, per-concept comments, and notes. Reviews are append-only: history is never edited or deleted.

## The progression engine

Runs server-side inside the review transaction:

- **Mastery per concept** = recency-weighted average of the last 3 scores (0.5 / 0.3 / 0.2, newest first) — always derived, never stored.
- **Any concept below 3.0** → the lesson turns amber and a `Review: <lesson>` lesson linked only to the weak concepts is auto-inserted next. Tutors can delete it if they disagree.
- **Everything 3.0+** → the lesson completes (confetti 🎉) and the next lesson unlocks.
- **Warm-up suggestions** — concepts not scored in 21+ days surface automatically when a student advances.

## Admin mode

Admins land in a console at `/admin.html` with:

- **At a Glance dashboard** — stat tiles (students, active accounts, sessions in the last 30 days, lessons completed, students needing transfer) and four charts built with plain CSS/SVG: average mastery by tutor, lessons completed by tutor, sessions per week (8-week trend), and an overall concept-mastery health bar (Strong / Developing / Needs help).
- **All-students table** — every student across every tutor with lessons completed, average mastery, and last session date.
- **Add teachers** — create volunteer (or admin) accounts with temporary passwords.
- **Reallocate students** — transfer a student to another active teacher; their full plan and history travel along.
- **Deactivate volunteers** — when someone stops volunteering, deactivation blocks their login *immediately* but deletes nothing: all session history stays, their students' progression is untouched, and those students are flagged **Needs transfer** until reassigned. Returning volunteers can be reactivated. Guardrails prevent deactivating yourself or the last active admin.

## Demo mode

Open **`/demo`** (no login needed) for a fully interactive sandbox that runs entirely in the browser on sample data — nothing touches the real database. Add students, build lesson plans, and score sessions with comments; the demo dashboard, charts, and tables recompute live using the same progression rules as the real app. A **Reset demo** button restores the sample data. Perfect for pitching the app or training new volunteers.

## Data & backups

Everything lives in `tracker.db` (SQLite, WAL mode) next to `server.js` — accounts, students, lessons, scores, comments, and login sessions. Nightly backup one-liner (safe while the app is running):

```bash
sqlite3 tracker.db ".backup 'backups/tracker-$(date +%F).db'"
```

## Database schema

See **[SCHEMA.md](SCHEMA.md)** for the full data model: an entity-relationship diagram, the DDL, and the design decisions behind it (derived mastery, append-only scoring history, soft-deleted users, transactional progression).

## Tech stack

- **Backend:** Node.js + Express (single process), `better-sqlite3`, `express-session` (SQLite-backed store), `bcryptjs` for password hashing
- **Frontend:** plain HTML/CSS/vanilla JS served from `/public` — no framework, no build step
- **Security:** parameterized SQL everywhere; per-teacher data isolation enforced server-side; sessions are httpOnly cookies

## Project structure

```
├── server.js        # Express setup, session store, static serving, LAN IP printout
├── db.js            # SQLite open, migrations, concept seeding, mastery helpers
├── auth.js          # login/logout/setup routes + auth middleware
├── routes/
│   ├── students.js  # student CRUD + detail (plan, mastery, history)
│   ├── lessons.js   # lesson plan management + concept picker
│   ├── reviews.js   # review submission + the progression engine
│   └── admin.js     # user management, reassignment, insights API
├── public/
│   ├── setup.html   # first-launch onboarding wizard
│   ├── login.html
│   ├── index.html   # tutor dashboard (student cards)
│   ├── student.html # lesson plan + mastery + session history
│   ├── review.html  # scoring screen
│   ├── admin.html   # admin console + charts
│   ├── demo.html    # interactive public demo (sample data)
│   ├── app.js       # shared helpers + all page logic + chart renderers
│   └── style.css    # the whole theme
├── Start-GiGis-Tracker.command   # macOS double-click launcher
└── README.md
```
