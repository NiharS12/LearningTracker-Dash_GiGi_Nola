// auth.js — login/logout routes + requireLogin/requireAdmin middleware.
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, needsSetup } = require('./db');

const router = express.Router();

// Look up the session's user, but only if the account is still active.
// Deactivated volunteers lose access immediately, even with a live session.
function getActiveSessionUser(req) {
  if (!req.session || !req.session.userId) return null;
  return db
    .prepare('SELECT id, username, display_name, role, active FROM users WHERE id = ? AND active = 1')
    .get(req.session.userId);
}

// API guard: user_id always comes from the session, never the request body.
function requireApiLogin(req, res, next) {
  const user = getActiveSessionUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Please log in first.' });
  }
  req.user = user;
  next();
}

// Page guard: redirect browsers to the login page (or first-time setup).
function requirePageLogin(req, res, next) {
  if (needsSetup()) return res.redirect('/setup');
  if (!getActiveSessionUser(req)) {
    return res.redirect('/login');
  }
  next();
}

// Admin guards — layered on top of the login guards.
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  next();
}

function requireAdminPage(req, res, next) {
  if (needsSetup()) return res.redirect('/setup');
  const user = getActiveSessionUser(req);
  if (!user) return res.redirect('/login');
  if (user.role !== 'admin') return res.redirect('/');
  next();
}

// First-ever-launch onboarding: create the admin account. Only works while
// the users table is empty, so it can never be used to add accounts later.
router.post('/api/setup', (req, res) => {
  if (!needsSetup()) {
    return res.status(400).json({ error: 'Setup is already complete — log in instead.' });
  }
  const { username, password, display_name } = req.body || {};
  const uname = typeof username === 'string' ? username.trim().toLowerCase() : '';
  const dname = typeof display_name === 'string' ? display_name.trim() : '';
  if (!dname) return res.status(400).json({ error: 'Please add your name.' });
  if (!uname || !/^[a-z0-9_.-]{3,30}$/.test(uname)) {
    return res.status(400).json({ error: 'Username must be 3–30 characters (letters, numbers, . _ -).' });
  }
  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const result = db
    .prepare("INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, 'admin')")
    .run(uname, bcrypt.hashSync(password, 10), dname);
  req.session.userId = result.lastInsertRowid;
  res.status(201).json({ ok: true, display_name: dname, role: 'admin' });
});

router.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  const user = db
    .prepare('SELECT id, username, password_hash, display_name, role, active FROM users WHERE username = ?')
    .get(username.trim().toLowerCase());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "That username and password don't match. Try again!" });
  }
  if (!user.active) {
    return res.status(401).json({ error: 'This account has been deactivated. Please contact an administrator.' });
  }
  req.session.userId = user.id;
  res.json({ ok: true, display_name: user.display_name, role: user.role });
});

router.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get('/api/me', requireApiLogin, (req, res) => {
  res.json({
    username: req.user.username,
    display_name: req.user.display_name,
    role: req.user.role
  });
});

module.exports = { router, requireApiLogin, requirePageLogin, requireAdmin, requireAdminPage };
