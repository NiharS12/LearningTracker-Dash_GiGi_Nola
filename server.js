// server.js — Express setup, session config, static serving, LAN IP printout.
const path = require('path');
const os = require('os');
const express = require('express');
const session = require('express-session');

const { db, getSessionSecret, needsSetup } = require('./db');
const {
  router: authRouter,
  requireApiLogin,
  requirePageLogin,
  requireAdmin,
  requireAdminPage
} = require('./auth');
const studentsRouter = require('./routes/students');
const lessonsRouter = require('./routes/lessons');
const reviewsRouter = require('./routes/reviews');
const adminRouter = require('./routes/admin');

const PORT = 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_MAX_AGE = 1000 * 60 * 60 * 24 * 14; // two weeks

// Sessions live in tracker.db so logins survive server restarts.
class SqliteSessionStore extends session.Store {
  constructor() {
    super();
    this.getStmt = db.prepare('SELECT data, expires FROM sessions WHERE sid = ?');
    this.setStmt = db.prepare(
      `INSERT INTO sessions (sid, data, expires) VALUES (?, ?, ?)
       ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires`
    );
    this.delStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
    db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  }
  get(sid, cb) {
    try {
      const row = this.getStmt.get(sid);
      if (!row || row.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.data));
    } catch (err) { cb(err); }
  }
  set(sid, sess, cb = () => {}) {
    try {
      const expires = sess.cookie && sess.cookie.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + SESSION_MAX_AGE;
      this.setStmt.run(sid, JSON.stringify(sess), expires);
      cb(null);
    } catch (err) { cb(err); }
  }
  destroy(sid, cb = () => {}) {
    try { this.delStmt.run(sid); cb(null); } catch (err) { cb(err); }
  }
  touch(sid, sess, cb = () => {}) { this.set(sid, sess, cb); }
}

const app = express();
app.use(express.json());
app.use(
  session({
    store: new SqliteSessionStore(),
    secret: getSessionSecret(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: SESSION_MAX_AGE
    }
  })
);

// Public demo with sample data — safe to show anyone, touches no real data.
app.get('/demo', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'demo.html'));
});

// First-ever-launch onboarding: create the admin account.
app.get('/setup', (req, res) => {
  if (!needsSetup()) return res.redirect('/login');
  res.sendFile(path.join(PUBLIC_DIR, 'setup.html'));
});

// Login page (public). Already-logged-in users go straight to the dashboard.
app.get('/login', (req, res) => {
  if (needsSetup()) return res.redirect('/setup');
  if (req.session.userId) return res.redirect('/');
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

// Protected pages — everything except /login requires a session.
app.get(['/', '/index.html'], requirePageLogin, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});
app.get('/student.html', requirePageLogin, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'student.html'));
});
app.get('/review.html', requirePageLogin, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'review.html'));
});
app.get('/admin.html', requireAdminPage, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// Auth routes (login/logout are public; /api/me guards itself).
app.use(authRouter);

// All remaining /api routes require a logged-in session.
app.use('/api', requireApiLogin);
app.use('/api/admin', requireAdmin);
app.use(studentsRouter);
app.use(lessonsRouter);
app.use(reviewsRouter);
app.use(adminRouter);

// Static assets (css/js). index:false so '/' always hits the guard above.
app.use(express.static(PUBLIC_DIR, { index: false }));

// JSON 404 for unknown API routes.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// JSON error handler so the frontend never gets an HTML stack trace.
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log("GiGi's New Orleans Student Progress System is running!");
  console.log(`  Local:   http://localhost:${PORT}`);
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  Network: open http://${net.address}:${PORT} on any device on this network`);
      }
    }
  }
  if (needsSetup()) {
    console.log('\n  First-time setup: open the link above to create your admin account.');
  }
});
