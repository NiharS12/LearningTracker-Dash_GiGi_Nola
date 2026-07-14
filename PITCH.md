# GiGi's New Orleans Student Progress System

*Every session counts. Now every session is counted.*

---

## The problem

Volunteer tutoring programs run on goodwill and paper. A tutor works with a student for months, keeps their progress in a notebook or their head — and then graduates, moves, or steps away. The next volunteer starts from zero: What has this student mastered? What were they struggling with last month? What did the last tutor learn about how they like to work?

The learners with the most to gain from consistency get the least of it. And program directors have no way to see the big picture: which students are thriving, which are stalled, and where volunteer effort is actually going.

## The solution

A lesson-tracking web app built specifically for GiGi's Playhouse New Orleans. Tutors plan lessons, score each session in under a minute, and the system does the rest — it adapts each student's plan automatically, keeps a permanent teaching record that survives volunteer turnover, and gives program leadership a live dashboard of every student's progression.

It runs on one laptop at the Playhouse. Every tutor's phone or tablet on the WiFi becomes a terminal. **No internet required, no subscription, no student data ever leaves the building.**

## How it works

**1 — Plan.** A tutor adds their student (Math or English) and builds an ordered lesson plan, tagging each lesson with the concepts it teaches — fractions, phonics, sight words, time & money — from a starter library or their own additions.

**2 — Score.** After each session, the tutor taps a 1–5 score per concept on big color-coded buttons, optionally adding a comment per concept (*"counts past 10 easily, gets stuck at 14"*) and session notes. Under a minute, phone-friendly.

**3 — The plan adapts itself.** The system computes each concept's mastery as a recency-weighted average of the last three scores:

- **Struggling (below 3.0)?** The lesson is flagged amber and a targeted review lesson — covering only the weak concepts — is automatically inserted next. The tutor can keep it or delete it; they stay in charge.
- **Mastered (3.0+ across the board)?** The lesson completes with a little celebration, and the next lesson unlocks.
- **Fading (untouched for 21+ days)?** The concept surfaces as a warm-up suggestion, so skills don't quietly slip away.

**4 — Leadership sees everything.** The admin dashboard shows the whole program at a glance: students, sessions in the last 30 days, average mastery by tutor, sessions per week trending across 8 weeks, and an overall concept-health bar — every student, every tutor, one screen.

## Features at a glance

| For tutors | For admins | Built-in safeguards |
|---|---|---|
| Adaptive lesson plans with visual stepper | Live program dashboard with charts | Each tutor sees *only* their own students |
| One-minute session scoring, 1–5 per concept | Add teachers in seconds with temp passwords | Scoring history is permanent — never edited or deleted |
| Per-concept comments + session notes | Reassign students between tutors, history intact | Deactivating a volunteer keeps every record they made |
| Full session history per student | Departing volunteers' students auto-flagged for transfer | Passwords hashed; logins survive restarts |
| Works on any phone/tablet on the WiFi | First-launch setup wizard — running in 2 minutes | Database can't be pushed to the cloud by accident |

## The benefits

**For students** — continuity. When a volunteer leaves, their student's entire teaching record — every score, every comment, every "here's what works with this kid" — transfers to the next tutor with one click. Nobody starts from zero again.

**For tutors** — confidence. New volunteers open a student's page and know exactly where to begin. The adaptive engine turns scoring into planning: weak concepts get reinforced automatically, strong ones advance, stale ones resurface. Less guesswork, more teaching.

**For program leadership** — visibility. Which students haven't been seen in three weeks? Which tutors' students are progressing fastest? Is session volume growing? The dashboard answers in one glance what used to take a binder audit.

**For the organization** — zero cost, zero risk. No subscription, no vendor, no cloud. It's a single free open-source app on hardware you already own, with student data staying physically inside the Playhouse. A nightly one-line backup protects everything.

## See it yourself — in 60 seconds

The app ships with a built-in interactive demo at `/demo` — no login, no setup, no real data. Add a pretend student, plan a lesson, score a session low, and watch the system insert a review lesson and update the program dashboard in real time. It's the whole pitch, self-demonstrating.

## Under the hood (for the technically curious)

Node.js + Express + SQLite in a single process; plain HTML/CSS/JS frontend with no build step; hand-rolled SVG charts (no libraries); parameterized SQL throughout; transactional progression engine; append-only scoring history. One file *is* the database — backups are a copy. See [SCHEMA.md](SCHEMA.md) for the data model and [README.md](README.md) to run it.

---

*Built for GiGi's Playhouse New Orleans — where every diagnosis deserves a plan that adapts as fast as the kids do.*
