// app.js — shared fetch helpers + per-page logic.
'use strict';

// ---------- shared helpers ----------

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (res.status === 401) {
    window.location.href = '/login';
    throw new Error('Please log in first.');
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* non-JSON response */ }
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function subjectBadge(subject) {
  const label = subject === 'math' ? 'Math' : 'English';
  return `<span class="badge badge-${esc(subject)}">${label}</span>`;
}

function formatDate(sqliteUtc) {
  if (!sqliteUtc) return '—';
  const d = new Date(sqliteUtc.replace(' ', 'T') + 'Z');
  if (isNaN(d)) return sqliteUtc;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function masteryChip(value) {
  const cls = value >= 4 ? 'chip-green' : value >= 3 ? 'chip-yellow' : 'chip-red';
  return `<span class="chip ${cls}">${value.toFixed(1)}</span>`;
}

function showError(el, message) {
  el.textContent = message;
  el.hidden = false;
}

function hideError(el) {
  el.hidden = true;
}

async function initHeader() {
  const nameEl = document.getElementById('teacher-name');
  const logoutBtn = document.getElementById('logout-btn');
  if (!nameEl) return;
  try {
    const me = await api('/api/me');
    nameEl.textContent = me.display_name;
    // Admins get a shortcut to the admin console from every page.
    if (me.role === 'admin' && document.body.dataset.page !== 'admin') {
      const link = document.createElement('a');
      link.href = '/admin.html';
      link.className = 'btn btn-ghost btn-small';
      link.textContent = 'Admin';
      logoutBtn.before(link);
    }
  } catch (e) { /* api() already redirected on 401 */ }
  logoutBtn.addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' });
    window.location.href = '/login';
  });
}

// A lightweight CSS confetti burst — no libraries.
function confettiBurst() {
  const colors = ['#7A2B8F', '#8DC63F', '#F7941E', '#FFC20E', '#3FA9F5', '#E85D9E'];
  const container = document.createElement('div');
  container.className = 'confetti-container';
  document.body.appendChild(container);
  for (let i = 0; i < 60; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + 'vw';
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = Math.random() * 0.6 + 's';
    piece.style.animationDuration = 1.6 + Math.random() * 1.2 + 's';
    piece.style.setProperty('--drift', (Math.random() * 160 - 80) + 'px');
    piece.style.setProperty('--spin', (Math.random() * 720 - 360) + 'deg');
    if (Math.random() < 0.4) piece.style.borderRadius = '50%';
    container.appendChild(piece);
  }
  setTimeout(() => container.remove(), 3500);
}

// ---------- login page ----------

function initLoginPage() {
  // Don't let a banner from a previous user's session leak across logins.
  sessionStorage.removeItem('reviewBanner');
  const form = document.getElementById('login-form');
  const errorEl = document.getElementById('login-error');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errorEl);
    try {
      const result = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          username: document.getElementById('username').value,
          password: document.getElementById('password').value
        })
      });
      window.location.href = result.role === 'admin' ? '/admin.html' : '/';
    } catch (err) {
      showError(errorEl, err.message);
    }
  });
}

// ---------- chart helpers (no libraries — CSS bars + inline SVG) ----------
// Chart-grade status fills (darker than the UI chips so they read on white);
// every colored mark also carries a text label, never color alone.
const CHART_STATUS = {
  strong: { color: '#5fae3d', label: 'Strong (4.0+)' },
  developing: { color: '#c98f00', label: 'Developing (3.0–3.9)' },
  needs_help: { color: '#c93636', label: 'Needs help (<3.0)' }
};

function renderStatTiles(el, tiles) {
  el.innerHTML = tiles
    .map(
      (t) => `
      <div class="stat-tile tile-${t.tone || 'purple'}">
        <span class="stat-tile-value">${esc(String(t.value))}</span>
        <span class="stat-tile-label">${esc(t.label)}</span>
      </div>`
    )
    .join('');
}

// Horizontal bars: one measure, one hue; value labels in ink, not series color.
function renderHBars(el, rows, { max, format }) {
  if (!rows.length) {
    el.innerHTML = '<p class="empty-note">No sessions scored yet — check back after the first reviews. 🌱</p>';
    return;
  }
  el.innerHTML = rows
    .map((r) => {
      const pct = max > 0 ? Math.max(0, Math.min(100, (r.value / max) * 100)) : 0;
      const display = format ? format(r) : String(r.value);
      return `
      <div class="hbar-row" title="${esc(r.label)}: ${esc(display)}">
        <span class="hbar-label">${esc(r.label)}</span>
        <span class="hbar-track"><span class="hbar-fill" style="width:${pct}%"></span></span>
        <span class="hbar-value">${esc(display)}</span>
      </div>`;
    })
    .join('');
}

// Single-series line/area chart with hover targets (native tooltips).
function renderWeeklyLine(el, points) {
  const total = points.reduce((s, p) => s + p.count, 0);
  if (total === 0) {
    el.innerHTML = '<p class="empty-note">No sessions in the last 8 weeks yet. 🌱</p>';
    return;
  }
  const W = 560;
  const H = 170;
  const PAD = { top: 14, right: 14, bottom: 28, left: 30 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const max = Math.max(...points.map((p) => p.count), 1);
  const x = (i) => PAD.left + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v) => PAD.top + innerH - (v / max) * innerH;

  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.count).toFixed(1)}`).join(' ');
  const area = `${PAD.left},${PAD.top + innerH} ${line} ${PAD.left + innerW},${PAD.top + innerH}`;
  const gridY = [0, Math.ceil(max / 2), max];
  const monthDay = (iso) => {
    const d = new Date(iso + 'T00:00:00Z');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  };

  el.innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sessions per week" class="line-chart">
    ${gridY.map((v) => `
      <line x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/>
      <text x="${PAD.left - 6}" y="${y(v) + 3.5}" class="axis-text" text-anchor="end">${v}</text>`).join('')}
    <polygon points="${area}" class="line-area"/>
    <polyline points="${line}" class="line-stroke"/>
    ${points.map((p, i) => `
      <circle cx="${x(i)}" cy="${y(p.count)}" r="4" class="line-dot"><title>Week of ${monthDay(p.start)}: ${p.count} session${p.count === 1 ? '' : 's'}</title></circle>
      <circle cx="${x(i)}" cy="${y(p.count)}" r="11" class="line-hit"><title>Week of ${monthDay(p.start)}: ${p.count} session${p.count === 1 ? '' : 's'}</title></circle>`).join('')}
    ${points.map((p, i) => (i % 2 === 0 ? `<text x="${x(i)}" y="${H - 8}" class="axis-text" text-anchor="middle">${monthDay(p.start)}</text>` : '')).join('')}
  </svg>`;
}

// One stacked status bar with 2px gaps + labeled legend (identity never color-alone).
function renderStatusStack(el, distribution) {
  const entries = Object.keys(CHART_STATUS).map((key) => ({
    key,
    count: distribution[key] || 0,
    ...CHART_STATUS[key]
  }));
  const total = entries.reduce((s, e) => s + e.count, 0);
  if (total === 0) {
    el.innerHTML = '<p class="empty-note">No concepts scored yet — this fills in as sessions are reviewed. 🌱</p>';
    return;
  }
  // Largest-remainder rounding so the displayed percentages sum to 100.
  const visible = entries.filter((e) => e.count > 0);
  const exact = visible.map((e) => (e.count / total) * 100);
  const floors = exact.map(Math.floor);
  let leftover = 100 - floors.reduce((a, b) => a + b, 0);
  exact
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac)
    .forEach(({ i }) => { if (leftover > 0) { floors[i]++; leftover--; } });

  el.innerHTML = `
    <div class="stack-bar" role="img" aria-label="Concept mastery distribution">
      ${visible
        .map((e, i) => {
          const pct = (e.count / total) * 100;
          return `<span class="stack-seg" style="width:${pct}%;background:${e.color}" title="${esc(e.label)}: ${e.count} of ${total}">${pct >= 12 ? floors[i] + '%' : ''}</span>`;
        })
        .join('')}
    </div>
    <ul class="chart-legend">
      ${entries
        .map(
          (e) => `<li><span class="legend-dot" style="background:${e.color}"></span>${esc(e.label)} — <strong>${e.count}</strong> concept${e.count === 1 ? '' : 's'}</li>`
        )
        .join('')}
    </ul>`;
}

// Session history list (shared by the student page and the demo).
// Each entry: {review_date, lesson_title, notes, scores: [{name, score, comment}]}
function renderSessionHistory(el, history) {
  el.innerHTML = history
    .map(
      (h) => `
      <article class="history-entry">
        <div class="history-head">
          <span class="history-lesson">${esc(h.lesson_title)}</span>
          <span class="history-date">${formatDate(h.review_date)}</span>
        </div>
        <ul class="history-scores">
          ${h.scores
            .map(
              (s) => `
              <li>
                <span class="chip ${s.score >= 4 ? 'chip-green' : s.score >= 3 ? 'chip-yellow' : 'chip-red'}">${s.score}</span>
                <span class="history-concept">${esc(s.name)}</span>
                ${s.comment ? `<span class="history-comment">💬 ${esc(s.comment)}</span>` : ''}
              </li>`
            )
            .join('')}
        </ul>
        ${h.notes ? `<p class="history-notes">${esc(h.notes)}</p>` : ''}
      </article>`
    )
    .join('');
}

function renderInsights(data) {
  renderStatTiles(document.getElementById('stat-tiles'), [
    { value: data.totals.students, label: 'Students', tone: 'purple' },
    { value: data.totals.active_teachers, label: 'Active accounts', tone: 'green' },
    { value: data.totals.sessions_30d, label: 'Sessions · 30 days', tone: 'orange' },
    { value: data.totals.lessons_completed, label: 'Lessons completed', tone: 'yellow' },
    { value: data.totals.needs_transfer, label: 'Needs transfer', tone: data.totals.needs_transfer > 0 ? 'red' : 'green' }
  ]);

  const scored = data.tutors.filter((t) => t.avg_mastery !== null);
  renderHBars(document.getElementById('chart-mastery'), scored.map((t) => ({
    label: t.name,
    value: t.avg_mastery
  })), { max: 5, format: (r) => r.value.toFixed(1) });

  const withLessons = data.tutors.filter((t) => t.lessons_total > 0);
  renderHBars(document.getElementById('chart-lessons'), withLessons.map((t) => ({
    label: t.name,
    value: t.lessons_completed,
    total: t.lessons_total
  })), {
    max: Math.max(...withLessons.map((t) => t.lessons_total), 1),
    format: (r) => `${r.value} / ${r.total}`
  });

  renderWeeklyLine(document.getElementById('chart-sessions'), data.weekly_sessions);
  renderStatusStack(document.getElementById('chart-distribution'), data.mastery_distribution);
}

// ---------- first-launch setup ----------

function initSetupPage() {
  const form = document.getElementById('setup-form');
  const errorEl = document.getElementById('setup-error');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errorEl);
    const password = document.getElementById('setup-password').value;
    if (password !== document.getElementById('setup-confirm').value) {
      return showError(errorEl, "Those passwords don't match — try again.");
    }
    try {
      await api('/api/setup', {
        method: 'POST',
        body: JSON.stringify({
          display_name: document.getElementById('setup-name').value,
          username: document.getElementById('setup-username').value,
          password
        })
      });
      window.location.href = '/admin.html?welcome=1';
    } catch (err) {
      showError(errorEl, err.message);
    }
  });
}

// ---------- dashboard ----------

function initDashboard() {
  const listEl = document.getElementById('student-list');
  const panel = document.getElementById('add-student-panel');
  const form = document.getElementById('add-student-form');
  const errorEl = document.getElementById('add-student-error');
  let selectedSubject = null;

  document.getElementById('show-add-student').addEventListener('click', () => {
    panel.hidden = false;
    document.getElementById('student-name').focus();
  });
  document.getElementById('cancel-add-student').addEventListener('click', () => {
    panel.hidden = true;
    form.reset();
    setSubject(null);
    hideError(errorEl);
  });

  const subjectBtns = [...document.querySelectorAll('.subject-btn')];
  function setSubject(subject) {
    selectedSubject = subject;
    subjectBtns.forEach((btn) => {
      const active = btn.dataset.subject === subject;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  subjectBtns.forEach((btn) =>
    btn.addEventListener('click', () => setSubject(btn.dataset.subject))
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errorEl);
    try {
      await api('/api/students', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('student-name').value,
          subject: selectedSubject,
          grade_level: document.getElementById('student-grade').value,
          notes: document.getElementById('student-notes').value
        })
      });
      form.reset();
      setSubject(null);
      panel.hidden = true;
      await loadStudents();
    } catch (err) {
      showError(errorEl, err.message);
    }
  });

  async function loadStudents() {
    const { students } = await api('/api/students');
    if (students.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">🎉</div>
          <p>Add your first student!</p>
          <p class="empty-sub">Every learning journey starts with one name on the board.</p>
        </div>`;
      return;
    }
    listEl.innerHTML = students
      .map((s) => {
        const pct = s.total_lessons > 0
          ? Math.round((s.completed_lessons / s.total_lessons) * 100)
          : 0;
        return `
        <a class="student-card" href="/student.html?id=${s.id}">
          <div class="student-card-top">
            <span class="student-name">${esc(s.name)}</span>
            ${subjectBadge(s.subject)}
          </div>
          ${s.grade_level ? `<div class="student-grade">${esc(s.grade_level)}</div>` : ''}
          <div class="mini-progress">
            <div class="mini-progress-bar"><div class="mini-progress-fill" style="width:${pct}%"></div></div>
            <span class="mini-progress-label">${s.completed_lessons} / ${s.total_lessons} lessons</span>
          </div>
        </a>`;
      })
      .join('');
  }

  loadStudents().catch((err) => {
    listEl.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
  });
}

// ---------- student page (lesson plan + mastery) ----------

function initStudentPage() {
  const studentId = new URLSearchParams(location.search).get('id');
  if (!studentId) { window.location.href = '/'; return; }

  const headerEl = document.getElementById('student-header');
  const lessonList = document.getElementById('lesson-list');
  const bannerEl = document.getElementById('banner');
  const addForm = document.getElementById('add-lesson-form');
  const errorEl = document.getElementById('add-lesson-error');
  const pickerEl = document.getElementById('concept-picker');
  let student = null;

  // A banner passed back from the review screen (reinforce/advance explanation).
  const stored = sessionStorage.getItem('reviewBanner');
  if (stored) {
    sessionStorage.removeItem('reviewBanner');
    try {
      const { action, message } = JSON.parse(stored);
      bannerEl.className = `banner ${action === 'advance' ? 'banner-green' : 'banner-amber'}`;
      bannerEl.textContent = message;
      bannerEl.hidden = false;
      if (action === 'advance') confettiBurst();
    } catch (e) { /* ignore malformed banner */ }
  }

  document.getElementById('show-add-lesson').addEventListener('click', async () => {
    addForm.hidden = false;
    document.getElementById('lesson-title').focus();
    if (!pickerEl.dataset.loaded) await loadConcepts();
  });
  document.getElementById('cancel-add-lesson').addEventListener('click', () => {
    addForm.hidden = true;
    addForm.reset();
    hideError(errorEl);
    pickerEl.querySelectorAll('input:checked').forEach((cb) => { cb.checked = false; });
  });

  async function loadConcepts() {
    const { concepts } = await api(`/api/concepts?subject=${student.subject}`);
    pickerEl.innerHTML = concepts
      .map(
        (c) => `
        <label class="concept-check">
          <input type="checkbox" value="${c.id}"> <span>${esc(c.name)}</span>
        </label>`
      )
      .join('');
    pickerEl.dataset.loaded = '1';
  }

  document.getElementById('add-concept-btn').addEventListener('click', async () => {
    const input = document.getElementById('new-concept-name');
    const name = input.value.trim();
    if (!name) return;
    hideError(errorEl);
    try {
      const { concept } = await api('/api/concepts', {
        method: 'POST',
        body: JSON.stringify({ name, subject: student.subject })
      });
      let cb = pickerEl.querySelector(`input[value="${concept.id}"]`);
      if (!cb) {
        const label = document.createElement('label');
        label.className = 'concept-check';
        label.innerHTML = `<input type="checkbox" value="${concept.id}"> <span>${esc(concept.name)}</span>`;
        pickerEl.appendChild(label);
        cb = label.querySelector('input');
      }
      cb.checked = true;
      input.value = '';
    } catch (err) {
      showError(errorEl, err.message);
    }
  });

  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errorEl);
    const conceptIds = [...pickerEl.querySelectorAll('input:checked')].map((cb) => Number(cb.value));
    const pendingNew = document.getElementById('new-concept-name').value.trim();
    try {
      await api(`/api/students/${studentId}/lessons`, {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('lesson-title').value,
          description: document.getElementById('lesson-desc').value,
          concept_ids: conceptIds,
          new_concepts: pendingNew ? [pendingNew] : []
        })
      });
      addForm.reset();
      pickerEl.querySelectorAll('input:checked').forEach((cb) => { cb.checked = false; });
      addForm.hidden = true;
      await load();
    } catch (err) {
      showError(errorEl, err.message);
    }
  });

  lessonList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-delete]');
    if (!btn) return;
    const title = btn.dataset.title;
    if (!confirm(`Delete "${title}"? This can't be undone.`)) return;
    try {
      await api(`/api/lessons/${btn.dataset.delete}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      bannerEl.className = 'banner banner-amber';
      bannerEl.textContent = err.message;
      bannerEl.hidden = false;
    }
  });

  const STATUS_META = {
    completed: { icon: '✓', label: 'Completed' },
    current: { icon: '★', label: 'Current' },
    review: { icon: '↺', label: 'Needs reinforcement' },
    locked: { icon: '🔒', label: 'Locked' }
  };

  function renderLessons(lessons) {
    if (lessons.length === 0) {
      lessonList.innerHTML = `
        <div class="empty-state small">
          <div class="empty-emoji">📝</div>
          <p>No lessons yet — plan the first one!</p>
        </div>`;
      return;
    }
    lessonList.innerHTML = lessons
      .map((l) => {
        const meta = STATUS_META[l.status];
        const conceptChips = l.concepts
          .map((c) => `<span class="concept-chip">${esc(c.name)}</span>`)
          .join('');
        const startBtn = l.status === 'current'
          ? `<a class="btn btn-primary btn-small" href="/review.html?lesson=${l.id}">Start Review</a>`
          : '';
        const deleteBtn = l.review_count === 0
          ? `<button class="btn btn-danger-ghost btn-small" data-delete="${l.id}" data-title="${esc(l.title)}">Delete</button>`
          : '';
        return `
        <li class="step step-${l.status}">
          <div class="step-marker" aria-hidden="true">${meta.icon}</div>
          <div class="step-body">
            <div class="step-title-row">
              <span class="step-title">${esc(l.title)}</span>
              <span class="status-pill status-${l.status}">${meta.label}</span>
            </div>
            ${l.description ? `<p class="step-desc">${esc(l.description)}</p>` : ''}
            <div class="step-concepts">${conceptChips}</div>
            <div class="step-actions">${startBtn}${deleteBtn}</div>
          </div>
        </li>`;
      })
      .join('');
  }

  function renderMastery(mastery, completed, total) {
    document.getElementById('progress-summary').innerHTML = `
      <div class="big-stat">
        <span class="big-stat-number">${completed}</span>
        <span class="big-stat-label">of ${total} lesson${total === 1 ? '' : 's'} completed</span>
      </div>`;
    const tbody = document.querySelector('#mastery-table tbody');
    const emptyEl = document.getElementById('mastery-empty');
    const table = document.getElementById('mastery-table');
    if (mastery.length === 0) {
      table.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    table.hidden = false;
    emptyEl.hidden = true;
    tbody.innerHTML = mastery
      .map(
        (m) => `
        <tr>
          <td>${esc(m.name)}</td>
          <td>${masteryChip(m.mastery)}</td>
          <td>${formatDate(m.last_scored)}</td>
        </tr>`
      )
      .join('');
  }

  async function load() {
    const data = await api(`/api/students/${studentId}`);
    student = data.student;
    headerEl.innerHTML = `
      <h1>${esc(student.name)} ${subjectBadge(student.subject)}</h1>
      ${student.grade_level ? `<p class="student-meta">${esc(student.grade_level)}</p>` : ''}
      ${student.notes ? `<p class="student-meta notes">${esc(student.notes)}</p>` : ''}`;
    renderLessons(data.lessons);
    renderMastery(data.mastery, data.completed_lessons, data.total_lessons);

    const historyEl = document.getElementById('session-history');
    const historyEmpty = document.getElementById('history-empty');
    if (data.history.length === 0) {
      historyEl.innerHTML = '';
      historyEmpty.hidden = false;
    } else {
      historyEmpty.hidden = true;
      renderSessionHistory(historyEl, data.history);
    }
  }

  load().catch(() => { window.location.href = '/'; });
}

// ---------- review screen ----------

function initReviewPage() {
  const lessonId = new URLSearchParams(location.search).get('lesson');
  if (!lessonId) { window.location.href = '/'; return; }

  const headerEl = document.getElementById('review-header');
  const form = document.getElementById('review-form');
  const rowsEl = document.getElementById('score-rows');
  const submitBtn = document.getElementById('submit-review');
  const errorEl = document.getElementById('review-error');
  const resultEl = document.getElementById('review-result');
  const backLink = document.getElementById('back-to-student');

  const selected = new Map(); // concept_id -> score
  let lesson = null;

  function updateSubmitState() {
    submitBtn.disabled = selected.size !== lesson.concepts.length;
  }

  async function load() {
    const data = await api(`/api/lessons/${lessonId}`);
    lesson = data.lesson;
    backLink.href = `/student.html?id=${lesson.student_id}`;
    backLink.textContent = `← Back to ${lesson.student_name}`;

    headerEl.innerHTML = `
      <h1>Session Review</h1>
      <p class="review-lesson-line"><strong>${esc(lesson.title)}</strong> · ${esc(lesson.student_name)} ${subjectBadge(lesson.subject)}</p>
      ${lesson.description ? `<p class="student-meta">${esc(lesson.description)}</p>` : ''}`;

    if (lesson.status !== 'current') {
      headerEl.insertAdjacentHTML(
        'beforeend',
        `<div class="banner banner-amber">Only the current lesson can be reviewed. Head back to the lesson plan to find it.</div>`
      );
      return;
    }
    if (lesson.concepts.length === 0) {
      headerEl.insertAdjacentHTML(
        'beforeend',
        `<div class="banner banner-amber">This lesson has no concepts linked, so there's nothing to score yet.</div>`
      );
      return;
    }

    rowsEl.innerHTML = lesson.concepts
      .map(
        (c) => `
        <div class="score-row" data-concept="${c.id}">
          <div class="score-row-top">
            <span class="score-concept">${esc(c.name)}</span>
            <span class="score-word" hidden></span>
          </div>
          <div class="score-buttons" role="radiogroup" aria-label="Score for ${esc(c.name)}">
            ${[1, 2, 3, 4, 5]
              .map(
                (n) =>
                  `<button type="button" class="score-btn score-${n}" data-score="${n}" aria-pressed="false" aria-label="${n} out of 5">${n}</button>`
              )
              .join('')}
          </div>
          <button type="button" class="comment-toggle" data-comment-toggle>💬 Add a comment</button>
          <input type="text" class="comment-input" data-comment maxlength="500"
                 placeholder="e.g., counts past 10 easily, gets stuck at 14" hidden>
        </div>`
      )
      .join('');
    form.hidden = false;

    rowsEl.addEventListener('click', (e) => {
      const toggle = e.target.closest('[data-comment-toggle]');
      if (!toggle) return;
      const input = toggle.closest('.score-row').querySelector('[data-comment]');
      input.hidden = !input.hidden;
      toggle.textContent = input.hidden ? '💬 Add a comment' : '💬 Hide comment';
      if (!input.hidden) input.focus();
    });

    const SCORE_WORDS = { 1: 'Struggling', 2: 'Needs practice', 3: 'Getting there', 4: 'Strong', 5: 'Mastered' };
    rowsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.score-btn');
      if (!btn) return;
      const row = btn.closest('.score-row');
      const conceptId = Number(row.dataset.concept);
      const score = Number(btn.dataset.score);
      selected.set(conceptId, score);
      row.querySelectorAll('.score-btn').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      const wordEl = row.querySelector('.score-word');
      wordEl.hidden = false;
      wordEl.textContent = SCORE_WORDS[score];
      wordEl.className = `score-word word-${score}`;
      updateSubmitState();
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errorEl);
    submitBtn.disabled = true;
    try {
      const result = await api(`/api/lessons/${lessonId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({
          notes: document.getElementById('session-notes').value,
          scores: [...selected.entries()].map(([concept_id, score]) => {
            const row = rowsEl.querySelector(`.score-row[data-concept="${concept_id}"]`);
            const comment = row ? row.querySelector('[data-comment]').value.trim() : '';
            return { concept_id, score, comment };
          })
        })
      });
      form.hidden = true;
      renderResult(result);
    } catch (err) {
      showError(errorEl, err.message);
      submitBtn.disabled = false;
    }
  });

  function renderResult(result) {
    const isAdvance = result.action === 'advance';
    if (isAdvance) confettiBurst();
    // Show the same explanation as a banner when they return to the lesson plan.
    sessionStorage.setItem(
      'reviewBanner',
      JSON.stringify({ action: result.action, message: result.message })
    );

    const masteryList = (result.masteries || [])
      .map((m) => `<li>${esc(m.name)} ${masteryChip(m.mastery)}</li>`)
      .join('');
    const warmups = (result.warmup_suggestions || [])
      .map((w) => `<li>${esc(w.name)} <span class="muted">(last scored ${formatDate(w.last_scored)})</span></li>`)
      .join('');

    resultEl.innerHTML = `
      <div class="panel result-panel ${isAdvance ? 'result-advance' : 'result-reinforce'}">
        <div class="result-emoji">${isAdvance ? '🎉' : '💪'}</div>
        <h2>${isAdvance ? 'Lesson complete!' : 'Time to reinforce'}</h2>
        <p class="result-message">${esc(result.message)}</p>
        <h3>Mastery after this session</h3>
        <ul class="result-mastery">${masteryList}</ul>
        ${warmups ? `<h3>Warm-up suggestions</h3><p class="muted">These haven't been scored in 21+ days:</p><ul class="result-mastery">${warmups}</ul>` : ''}
        <a class="btn btn-primary btn-block" href="/student.html?id=${lesson.student_id}">Back to lesson plan</a>
      </div>`;
    resultEl.hidden = false;
  }

  load().catch(() => { window.location.href = '/'; });
}

// ---------- admin console ----------

function initAdminPage() {
  const bannerEl = document.getElementById('admin-banner');
  const usersBody = document.querySelector('#users-table tbody');
  const studentsBody = document.querySelector('#all-students-table tbody');
  const addForm = document.getElementById('add-user-form');
  const addError = document.getElementById('add-user-error');
  let activeTeachers = [];

  function flash(message, tone) {
    bannerEl.className = `banner ${tone === 'green' ? 'banner-green' : 'banner-amber'}`;
    bannerEl.textContent = message;
    bannerEl.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Fresh from first-launch setup: greet and point at the next step.
  if (new URLSearchParams(location.search).get('welcome')) {
    history.replaceState(null, '', '/admin.html');
    flash(
      "You're all set! Next: click “+ Add Teacher” to create accounts for your volunteers. " +
        'They log in with the username and password you give them, add their students, and score a session after each visit.',
      'green'
    );
    confettiBurst();
  }

  document.getElementById('show-add-user').addEventListener('click', () => {
    addForm.hidden = false;
    document.getElementById('new-display-name').focus();
  });
  document.getElementById('cancel-add-user').addEventListener('click', () => {
    addForm.hidden = true;
    addForm.reset();
    hideError(addError);
  });

  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(addError);
    try {
      const { user } = await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          display_name: document.getElementById('new-display-name').value,
          username: document.getElementById('new-username').value,
          password: document.getElementById('new-password').value,
          role: document.getElementById('new-is-admin').checked ? 'admin' : 'teacher'
        })
      });
      addForm.reset();
      addForm.hidden = true;
      flash(`Welcome aboard, ${user.display_name}! They can log in as "${user.username}" right away.`, 'green');
      await loadAll();
    } catch (err) {
      showError(addError, err.message);
    }
  });

  function renderUsers(users) {
    usersBody.innerHTML = users
      .map((u) => {
        const status = u.active
          ? '<span class="chip chip-green">Active</span>'
          : '<span class="chip chip-red">Deactivated</span>';
        const roleChip = u.role === 'admin'
          ? '<span class="badge badge-math">Admin</span>'
          : '<span class="badge badge-english">Teacher</span>';
        const action = u.active
          ? `<button class="btn btn-danger-ghost btn-small" data-deactivate="${u.id}" data-name="${esc(u.display_name)}" data-students="${u.student_count}">Deactivate</button>`
          : `<button class="btn btn-ghost btn-small" data-reactivate="${u.id}">Reactivate</button>`;
        return `
        <tr class="${u.active ? '' : 'row-inactive'}">
          <td>${esc(u.display_name)}</td>
          <td class="muted">${esc(u.username)}</td>
          <td>${roleChip}</td>
          <td>${u.student_count}</td>
          <td>${status}</td>
          <td>${action}</td>
        </tr>`;
      })
      .join('');
  }

  function renderStudents(students) {
    const emptyEl = document.getElementById('admin-students-empty');
    const table = document.getElementById('all-students-table');
    if (students.length === 0) {
      table.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    table.hidden = false;
    emptyEl.hidden = true;
    studentsBody.innerHTML = students
      .map((s) => {
        const teacherCell = s.needs_transfer
          ? `<span class="line-through">${esc(s.teacher_name)}</span> <span class="chip chip-yellow">Needs transfer</span>`
          : esc(s.teacher_name);
        const options = activeTeachers
          .filter((t) => t.id !== s.teacher_id)
          .map((t) => `<option value="${t.id}">${esc(t.display_name)}</option>`)
          .join('');
        const reassign = options
          ? `<div class="reassign-row">
               <select data-select-for="${s.id}"><option value="">Choose…</option>${options}</select>
               <button class="btn btn-ghost btn-small" data-reassign="${s.id}">Move</button>
             </div>`
          : '<span class="muted">No other active teachers</span>';
        return `
        <tr class="${s.needs_transfer ? 'row-flagged' : ''}">
          <td><a href="/student.html?id=${s.id}">${esc(s.name)}</a></td>
          <td>${subjectBadge(s.subject)}</td>
          <td>${teacherCell}</td>
          <td>${s.completed_lessons} / ${s.total_lessons}</td>
          <td>${s.avg_mastery === null ? '<span class="muted">—</span>' : masteryChip(s.avg_mastery)}</td>
          <td>${formatDate(s.last_review)}</td>
          <td>${reassign}</td>
        </tr>`;
      })
      .join('');
  }

  document.querySelector('main').addEventListener('click', async (e) => {
    const deactivate = e.target.closest('[data-deactivate]');
    const reactivate = e.target.closest('[data-reactivate]');
    const reassign = e.target.closest('[data-reassign]');
    try {
      if (deactivate) {
        const name = deactivate.dataset.name;
        const n = Number(deactivate.dataset.students);
        const warning = n > 0
          ? `Deactivate ${name}? They won't be able to log in, but all session history stays. Their ${n} student${n === 1 ? '' : 's'} will be flagged for transfer.`
          : `Deactivate ${name}? They won't be able to log in, but all their history stays.`;
        if (!confirm(warning)) return;
        const result = await api(`/api/admin/users/${deactivate.dataset.deactivate}`, { method: 'DELETE' });
        flash(result.message, 'amber');
        await loadAll();
      } else if (reactivate) {
        await api(`/api/admin/users/${reactivate.dataset.reactivate}`, { method: 'PATCH' });
        flash('Account reactivated — welcome back!', 'green');
        await loadAll();
      } else if (reassign) {
        const select = document.querySelector(`select[data-select-for="${reassign.dataset.reassign}"]`);
        if (!select.value) return flash('Pick a teacher to transfer this student to first.', 'amber');
        const result = await api(`/api/admin/students/${reassign.dataset.reassign}/reassign`, {
          method: 'POST',
          body: JSON.stringify({ user_id: Number(select.value) })
        });
        flash(result.message, 'green');
        await loadAll();
      }
    } catch (err) {
      flash(err.message, 'amber');
    }
  });

  async function loadAll() {
    const [{ users }, { students }, insights] = await Promise.all([
      api('/api/admin/users'),
      api('/api/admin/students'),
      api('/api/admin/insights')
    ]);
    activeTeachers = users.filter((u) => u.active);
    renderUsers(users);
    renderStudents(students);
    renderInsights(insights);
  }

  loadAll().catch((err) => flash(err.message, 'amber'));
}

// ---------- demo page (interactive sandbox — in-memory sample data only) ----------

function initDemoPage() {
  const DAY = 24 * 60 * 60 * 1000;
  const iso = (daysBack) => new Date(Date.now() - daysBack * DAY).toISOString().slice(0, 10) + ' 12:00:00';
  const MASTERY_WEIGHTS = [0.5, 0.3, 0.2];
  const THRESHOLD = 3.0;
  let nextId = 1000;
  const uid = () => nextId++;

  const CONCEPTS = {
    math: ['Counting', 'Addition', 'Subtraction', 'Place Value', 'Multiplication', 'Division',
      'Fractions', 'Decimals', 'Measurement', 'Shapes', 'Time & Money', 'Word Problems'],
    english: ['Letter Recognition', 'Phonics', 'Sight Words', 'Reading Comprehension', 'Vocabulary',
      'Spelling', 'Sentence Structure', 'Punctuation', 'Verbs & Tenses', 'Writing Paragraphs',
      'Storytelling', 'Listening Skills']
  };

  function initialState() {
    nextId = 1000;
    const L = (title, concepts, status) => ({ id: uid(), title, concepts, status });
    const R = (lessonTitle, daysBack, scores, notes) => ({
      lesson_title: lessonTitle, review_date: iso(daysBack), scores, notes: notes || ''
    });
    return {
      tutors: [
        { id: 1, name: 'Jamie Rivera', active: true },
        { id: 2, name: 'Keisha Williams', active: true },
        { id: 3, name: 'Marcus Broussard', active: true },
        { id: 4, name: 'Tran Nguyen', active: true },
        { id: 5, name: 'Danielle Fox', active: false }
      ],
      students: [
        {
          id: uid(), name: 'Maya Patel', subject: 'math', tutorId: 1,
          lessons: [
            L('Number Basics', ['Counting', 'Addition'], 'completed'),
            L('Taking Away', ['Subtraction'], 'completed'),
            L('Intro to Fractions', ['Fractions', 'Shapes'], 'review'),
            L('Review: Intro to Fractions', ['Fractions'], 'current'),
            L('Decimals & Money', ['Decimals', 'Time & Money'], 'locked')
          ],
          reviews: [
            R('Number Basics', 24, [{ name: 'Counting', score: 5 }, { name: 'Addition', score: 4 }], 'Flew through counting games.'),
            R('Taking Away', 10, [{ name: 'Subtraction', score: 4 }]),
            R('Intro to Fractions', 2, [
              { name: 'Fractions', score: 2, comment: 'Mixes up numerator and denominator — try pizza slices next time.' },
              { name: 'Shapes', score: 4 }
            ], 'Great energy, fractions were frustrating.')
          ]
        },
        {
          id: uid(), name: 'Zoe Davis', subject: 'math', tutorId: 1,
          lessons: [L('Counting Up', ['Counting'], 'completed'), L('Shapes All Around', ['Shapes'], 'current')],
          reviews: [R('Counting Up', 30, [{ name: 'Counting', score: 5 }])]
        },
        {
          id: uid(), name: 'Theo Broussard', subject: 'english', tutorId: 2,
          lessons: [
            L('Letter Sounds', ['Phonics'], 'completed'),
            L('First Sight Words', ['Sight Words'], 'completed'),
            L('Story Time', ['Reading Comprehension', 'Storytelling'], 'current')
          ],
          reviews: [
            R('Letter Sounds', 40, [{ name: 'Phonics', score: 4 }]),
            R('First Sight Words', 33, [{ name: 'Sight Words', score: 5, comment: 'Knows all 20 on the wall chart!' }])
          ]
        },
        {
          id: uid(), name: 'Amara Jones', subject: 'english', tutorId: 2,
          lessons: [L('Phonics Fun', ['Phonics'], 'completed'), L('Building Sentences', ['Sentence Structure'], 'current')],
          reviews: [R('Phonics Fun', 15, [{ name: 'Phonics', score: 3 }])]
        },
        {
          id: uid(), name: 'Louis Carter', subject: 'math', tutorId: 5,
          lessons: [
            L('Place Value Play', ['Place Value'], 'review'),
            L('Review: Place Value Play', ['Place Value'], 'current'),
            L('Word Problem Warmups', ['Word Problems'], 'locked')
          ],
          reviews: [R('Place Value Play', 12, [{ name: 'Place Value', score: 2, comment: 'Tens vs ones still shaky.' }])]
        },
        {
          id: uid(), name: 'Elijah Toussaint', subject: 'english', tutorId: 5,
          lessons: [L('Vocabulary Safari', ['Vocabulary'], 'completed'), L('Punctuation Station', ['Punctuation'], 'current')],
          reviews: [R('Vocabulary Safari', 45, [{ name: 'Vocabulary', score: 3 }])]
        },
        {
          id: uid(), name: 'Nia Thompson', subject: 'math', tutorId: 3,
          lessons: [L('Money Math', ['Time & Money'], 'completed'), L('Measuring Up', ['Measurement'], 'current')],
          reviews: [R('Money Math', 6, [{ name: 'Time & Money', score: 4 }])]
        },
        {
          id: uid(), name: 'Ade Green', subject: 'math', tutorId: 4,
          lessons: [L('Counting Critters', ['Counting'], 'current')],
          reviews: []
        }
      ]
    };
  }

  let state = initialState();
  let selectedId = null;
  let wsSubject = null;
  const selectedScores = new Map();

  // ----- derived data (same math as the server engine) -----

  function scoresFor(student, concept) {
    return student.reviews
      .slice()
      .sort((a, b) => (a.review_date < b.review_date ? 1 : -1))
      .flatMap((r) => r.scores.filter((s) => s.name === concept).map((s) => s.score))
      .slice(0, 3);
  }

  function masteryOf(student, concept) {
    const scores = scoresFor(student, concept);
    if (!scores.length) return null;
    let sum = 0, weight = 0;
    scores.forEach((s, i) => { sum += s * MASTERY_WEIGHTS[i]; weight += MASTERY_WEIGHTS[i]; });
    return Math.round((sum / weight) * 10) / 10;
  }

  function masteryTableOf(student) {
    const seen = new Map();
    for (const r of student.reviews) {
      for (const s of r.scores) {
        if (!seen.has(s.name) || seen.get(s.name) < r.review_date) seen.set(s.name, r.review_date);
      }
    }
    return [...seen.entries()]
      .map(([name, last]) => ({ name, last_scored: last, mastery: masteryOf(student, name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function staleConceptsOf(student) {
    const cutoff = iso(21);
    return masteryTableOf(student).filter((m) => m.last_scored < cutoff);
  }

  function computeInsights() {
    const tutorsById = new Map(state.tutors.map((t) => [t.id, t]));
    const cutoff30 = iso(30);
    const allMastery = [];
    const tutorRows = state.tutors.map((t) => ({
      name: t.name, active: t.active, lessons_total: 0, lessons_completed: 0, values: [], sessions_30d: 0
    }));
    const rowByTutor = new Map(state.tutors.map((t, i) => [t.id, tutorRows[i]]));

    for (const s of state.students) {
      const row = rowByTutor.get(s.tutorId);
      row.lessons_total += s.lessons.length;
      row.lessons_completed += s.lessons.filter((l) => l.status === 'completed').length;
      row.sessions_30d += s.reviews.filter((r) => r.review_date >= cutoff30).length;
      for (const m of masteryTableOf(s)) {
        row.values.push(m.mastery);
        allMastery.push(m.mastery);
      }
    }
    for (const row of tutorRows) {
      row.avg_mastery = row.values.length
        ? Math.round((row.values.reduce((a, b) => a + b, 0) / row.values.length) * 10) / 10
        : null;
    }

    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      weeks.push({ start: iso(i * 7 + 6).slice(0, 10), end: iso(i * 7).slice(0, 10), count: 0 });
    }
    for (const s of state.students) {
      for (const r of s.reviews) {
        const day = r.review_date.slice(0, 10);
        const w = weeks.find((w) => day >= w.start && day <= w.end);
        if (w) w.count++;
      }
    }

    return {
      totals: {
        students: state.students.length,
        active_teachers: state.tutors.filter((t) => t.active).length,
        sessions_30d: tutorRows.reduce((a, r) => a + r.sessions_30d, 0),
        lessons_completed: tutorRows.reduce((a, r) => a + r.lessons_completed, 0),
        needs_transfer: state.students.filter((s) => !tutorsById.get(s.tutorId).active).length
      },
      tutors: tutorRows.filter((r) => r.lessons_total > 0),
      weekly_sessions: weeks,
      mastery_distribution: {
        strong: allMastery.filter((v) => v >= 4).length,
        developing: allMastery.filter((v) => v >= 3 && v < 4).length,
        needs_help: allMastery.filter((v) => v < 3).length
      }
    };
  }

  // ----- the progression engine, mirrored client-side -----

  function submitReviewFor(student, lesson, scoreEntries, notes) {
    student.reviews.push({
      lesson_title: lesson.title,
      review_date: iso(0),
      notes: (notes || '').trim(),
      scores: scoreEntries
    });
    const masteries = lesson.concepts.map((name) => ({ name, mastery: masteryOf(student, name) }));
    const weak = masteries.filter((m) => m.mastery < THRESHOLD);
    const idx = student.lessons.indexOf(lesson);

    if (weak.length > 0) {
      lesson.status = 'review';
      const reviewTitle = `Review: ${lesson.title}`;
      student.lessons.splice(idx + 1, 0, {
        id: uid(), title: reviewTitle, concepts: weak.map((w) => w.name), status: 'current'
      });
      const names = weak.map((w) => w.name).join(', ');
      return { action: 'reinforce', message: `Nice session! ${names} could use one more look, so "${reviewTitle}" was added as the next lesson.` };
    }

    lesson.status = 'completed';
    const next = student.lessons.slice(idx + 1).find((l) => l.status === 'locked');
    if (next) next.status = 'current';
    const warmups = staleConceptsOf(student);
    let message = next
      ? `Amazing work! "${lesson.title}" is complete. Next up: "${next.title}".`
      : `Amazing work! "${lesson.title}" is complete — that was the last lesson in the plan. Time to add more!`;
    if (warmups.length > 0) {
      message += ` Warm-up idea: it's been a while since ${warmups.map((w) => w.name).join(', ')}.`;
    }
    return { action: 'advance', message };
  }

  // ----- rendering -----

  const tutorName = (id) => state.tutors.find((t) => t.id === id).name;
  const tutorActive = (id) => state.tutors.find((t) => t.id === id).active;

  function renderDashboard() {
    renderInsights(computeInsights());
    document.querySelector('#demo-students-table tbody').innerHTML = state.students
      .map((s) => {
        const table = masteryTableOf(s);
        const avg = table.length
          ? Math.round((table.reduce((a, m) => a + m.mastery, 0) / table.length) * 10) / 10
          : null;
        const flagged = !tutorActive(s.tutorId);
        const last = s.reviews.length
          ? s.reviews.reduce((max, r) => (r.review_date > max ? r.review_date : max), '')
          : null;
        return `
        <tr class="${flagged ? 'row-flagged' : ''}">
          <td>${esc(s.name)}</td>
          <td>${subjectBadge(s.subject)}</td>
          <td>${flagged ? `<span class="line-through">${esc(tutorName(s.tutorId))}</span> <span class="chip chip-yellow">Needs transfer</span>` : esc(tutorName(s.tutorId))}</td>
          <td>${s.lessons.filter((l) => l.status === 'completed').length} / ${s.lessons.length}</td>
          <td>${avg === null ? '<span class="muted">—</span>' : masteryChip(avg)}</td>
          <td>${last ? formatDate(last) : '—'}</td>
          <td><button class="btn btn-ghost btn-small" data-open="${s.id}">Open</button></td>
        </tr>`;
      })
      .join('');
  }

  const STATUS_META = {
    completed: { icon: '✓', label: 'Completed' },
    current: { icon: '★', label: 'Current' },
    review: { icon: '↺', label: 'Needs reinforcement' },
    locked: { icon: '🔒', label: 'Locked' }
  };

  function renderWorkspace() {
    const panel = document.getElementById('ws-student');
    const student = state.students.find((s) => s.id === selectedId);
    if (!student) { panel.hidden = true; return; }
    panel.hidden = false;

    document.getElementById('ws-header').innerHTML = `
      <h1>${esc(student.name)} ${subjectBadge(student.subject)}</h1>
      <p class="student-meta">Tutor: ${esc(tutorName(student.tutorId))}${tutorActive(student.tutorId) ? '' : ' (deactivated — flagged for transfer)'}</p>`;

    document.getElementById('ws-stepper').innerHTML = student.lessons.length === 0
      ? '<div class="empty-state small"><div class="empty-emoji">📝</div><p>No lessons yet — plan the first one!</p></div>'
      : student.lessons
          .map((l) => {
            const meta = STATUS_META[l.status];
            const startBtn = l.status === 'current'
              ? `<button class="btn btn-primary btn-small" data-start-review="${l.id}">Start Review</button>`
              : '';
            return `
            <li class="step step-${l.status}">
              <div class="step-marker" aria-hidden="true">${meta.icon}</div>
              <div class="step-body">
                <div class="step-title-row">
                  <span class="step-title">${esc(l.title)}</span>
                  <span class="status-pill status-${l.status}">${meta.label}</span>
                </div>
                <div class="step-concepts">${l.concepts.map((c) => `<span class="concept-chip">${esc(c)}</span>`).join('')}</div>
                <div class="step-actions">${startBtn}</div>
              </div>
            </li>`;
          })
          .join('');

    const done = student.lessons.filter((l) => l.status === 'completed').length;
    document.getElementById('ws-progress').innerHTML = `
      <div class="big-stat">
        <span class="big-stat-number">${done}</span>
        <span class="big-stat-label">of ${student.lessons.length} lesson${student.lessons.length === 1 ? '' : 's'} completed</span>
      </div>`;

    const table = masteryTableOf(student);
    const masteryEl = document.getElementById('ws-mastery');
    document.getElementById('ws-mastery-empty').hidden = table.length > 0;
    masteryEl.hidden = table.length === 0;
    masteryEl.querySelector('tbody').innerHTML = table
      .map((m) => `<tr><td>${esc(m.name)}</td><td>${masteryChip(m.mastery)}</td><td>${formatDate(m.last_scored)}</td></tr>`)
      .join('');

    const history = student.reviews.slice().sort((a, b) => (a.review_date < b.review_date ? 1 : -1));
    document.getElementById('ws-history-empty').hidden = history.length > 0;
    renderSessionHistory(document.getElementById('ws-history'), history);

    document.getElementById('ws-review').hidden = true;
    document.getElementById('ws-add-lesson').hidden = true;
  }

  function renderTutorSelect() {
    document.getElementById('ws-tutor').innerHTML = state.tutors
      .filter((t) => t.active)
      .map((t) => `<option value="${t.id}">${esc(t.name)}</option>`)
      .join('');
  }

  function renderConceptPicker(subject, extra = []) {
    const names = [...new Set([...CONCEPTS[subject], ...extra])];
    document.getElementById('ws-concepts').innerHTML = names
      .map((n) => `<label class="concept-check"><input type="checkbox" value="${esc(n)}"> <span>${esc(n)}</span></label>`)
      .join('');
  }

  function flashWs(message, tone) {
    const el = document.getElementById('ws-banner');
    el.className = `banner ${tone === 'green' ? 'banner-green' : 'banner-amber'}`;
    el.textContent = message;
    el.hidden = false;
  }

  // ----- interactions -----

  document.getElementById('demo-reset').addEventListener('click', () => {
    state = initialState();
    selectedId = null;
    renderDashboard();
    renderWorkspace();
  });

  document.querySelector('#demo-students-table tbody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open]');
    if (!btn) return;
    selectedId = Number(btn.dataset.open);
    renderWorkspace();
    document.getElementById('ws-student').scrollIntoView({ behavior: 'smooth' });
  });

  const subjectBtns = [...document.querySelectorAll('#ws-add-form .subject-btn')];
  subjectBtns.forEach((btn) =>
    btn.addEventListener('click', () => {
      wsSubject = btn.dataset.subject;
      subjectBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    })
  );

  document.getElementById('ws-add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('ws-add-error');
    hideError(errorEl);
    const name = document.getElementById('ws-name').value.trim();
    if (!name) return showError(errorEl, 'Every student needs a name!');
    if (!wsSubject) return showError(errorEl, 'Please choose Math or English.');
    const student = {
      id: uid(), name, subject: wsSubject,
      tutorId: Number(document.getElementById('ws-tutor').value),
      lessons: [], reviews: []
    };
    state.students.push(student);
    document.getElementById('ws-add-form').reset();
    wsSubject = null;
    subjectBtns.forEach((b) => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
    selectedId = student.id;
    renderDashboard();
    renderWorkspace();
    flashWs(`${student.name} is on the board! Add their first lesson below. 🎉`, 'green');
    document.getElementById('ws-student').scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('ws-show-add-lesson').addEventListener('click', () => {
    const student = state.students.find((s) => s.id === selectedId);
    if (!student) return;
    const form = document.getElementById('ws-add-lesson');
    form.hidden = !form.hidden;
    if (!form.hidden) {
      renderConceptPicker(student.subject);
      document.getElementById('ws-lesson-title').focus();
    }
  });

  document.getElementById('ws-add-concept').addEventListener('click', () => {
    const input = document.getElementById('ws-new-concept');
    const name = input.value.trim();
    const student = state.students.find((s) => s.id === selectedId);
    if (!name || !student) return;
    if (!CONCEPTS[student.subject].some((c) => c.toLowerCase() === name.toLowerCase())) {
      CONCEPTS[student.subject].push(name);
    }
    renderConceptPicker(student.subject);
    const cb = [...document.querySelectorAll('#ws-concepts input')].find(
      (i) => i.value.toLowerCase() === name.toLowerCase()
    );
    if (cb) cb.checked = true;
    input.value = '';
  });

  document.getElementById('ws-add-lesson').addEventListener('submit', (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('ws-lesson-error');
    hideError(errorEl);
    const student = state.students.find((s) => s.id === selectedId);
    const title = document.getElementById('ws-lesson-title').value.trim();
    const concepts = [...document.querySelectorAll('#ws-concepts input:checked')].map((i) => i.value);
    if (!title) return showError(errorEl, 'Every lesson needs a title!');
    if (concepts.length === 0) return showError(errorEl, 'Pick at least one concept for this lesson.');
    const hasCurrent = student.lessons.some((l) => l.status === 'current');
    student.lessons.push({ id: uid(), title, concepts, status: hasCurrent ? 'locked' : 'current' });
    document.getElementById('ws-add-lesson').reset();
    renderDashboard();
    renderWorkspace();
  });

  document.getElementById('ws-stepper').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-start-review]');
    if (!btn) return;
    const student = state.students.find((s) => s.id === selectedId);
    const lesson = student.lessons.find((l) => l.id === Number(btn.dataset.startReview));
    selectedScores.clear();
    const rowsEl = document.getElementById('ws-score-rows');
    rowsEl.innerHTML = lesson.concepts
      .map(
        (name) => `
        <div class="score-row" data-concept="${esc(name)}">
          <div class="score-row-top">
            <span class="score-concept">${esc(name)}</span>
            <span class="score-word" hidden></span>
          </div>
          <div class="score-buttons" role="radiogroup" aria-label="Score for ${esc(name)}">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="score-btn score-${n}" data-score="${n}" aria-pressed="false">${n}</button>`).join('')}
          </div>
          <button type="button" class="comment-toggle" data-comment-toggle>💬 Add a comment</button>
          <input type="text" class="comment-input" data-comment maxlength="500"
                 placeholder="e.g., counts past 10 easily, gets stuck at 14" hidden>
        </div>`
      )
      .join('');
    const reviewPanel = document.getElementById('ws-review');
    reviewPanel.hidden = false;
    reviewPanel.dataset.lesson = lesson.id;
    document.getElementById('ws-notes').value = '';
    document.getElementById('ws-submit-review').disabled = true;
    reviewPanel.scrollIntoView({ behavior: 'smooth' });
  });

  const SCORE_WORDS = { 1: 'Struggling', 2: 'Needs practice', 3: 'Getting there', 4: 'Strong', 5: 'Mastered' };
  document.getElementById('ws-score-rows').addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-comment-toggle]');
    if (toggle) {
      const input = toggle.closest('.score-row').querySelector('[data-comment]');
      input.hidden = !input.hidden;
      toggle.textContent = input.hidden ? '💬 Add a comment' : '💬 Hide comment';
      if (!input.hidden) input.focus();
      return;
    }
    const btn = e.target.closest('.score-btn');
    if (!btn) return;
    const row = btn.closest('.score-row');
    const score = Number(btn.dataset.score);
    selectedScores.set(row.dataset.concept, score);
    row.querySelectorAll('.score-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    const wordEl = row.querySelector('.score-word');
    wordEl.hidden = false;
    wordEl.textContent = SCORE_WORDS[score];
    wordEl.className = `score-word word-${score}`;
    const lesson = state.students.find((s) => s.id === selectedId)
      .lessons.find((l) => l.id === Number(document.getElementById('ws-review').dataset.lesson));
    document.getElementById('ws-submit-review').disabled = selectedScores.size !== lesson.concepts.length;
  });

  document.getElementById('ws-submit-review').addEventListener('click', () => {
    const student = state.students.find((s) => s.id === selectedId);
    const lesson = student.lessons.find((l) => l.id === Number(document.getElementById('ws-review').dataset.lesson));
    const entries = lesson.concepts.map((name) => {
      const row = document.querySelector(`#ws-score-rows .score-row[data-concept="${CSS.escape(name)}"]`);
      const comment = row.querySelector('[data-comment]').value.trim();
      return { name, score: selectedScores.get(name), ...(comment ? { comment } : {}) };
    });
    const result = submitReviewFor(student, lesson, entries, document.getElementById('ws-notes').value);
    renderDashboard();
    renderWorkspace();
    flashWs(result.message, result.action === 'advance' ? 'green' : 'amber');
    if (result.action === 'advance') confettiBurst();
    document.getElementById('ws-banner').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // ----- boot the demo -----
  renderTutorSelect();
  renderDashboard();
}

// ---------- boot ----------

document.addEventListener('DOMContentLoaded', () => {
  const page = document.body.dataset.page;
  if (page !== 'login' && page !== 'setup' && page !== 'demo') initHeader();
  if (page === 'demo') initDemoPage();
  else if (page === 'setup') initSetupPage();
  else if (page === 'login') initLoginPage();
  else if (page === 'dashboard') initDashboard();
  else if (page === 'student') initStudentPage();
  else if (page === 'review') initReviewPage();
  else if (page === 'admin') initAdminPage();
});
