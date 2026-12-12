/* =====================================================================
   ADHDiploma: app.js
   ---------------------------------------------------------------------
   Reads window.DASHBOARD_DATA (from data/data.js, or data/mock-data.js
   if there's no real data yet) and draws the tabs.
   The online copy has window.DASHBOARD_ENCRYPTED instead: this file asks
   for the password and decrypts it first (see "Password lock" below).
   No libraries and no build step: the browser runs this file as-is.

   Python -> JavaScript cheat sheet for this file:
     const x = 5          a variable you won't reassign
     let x = 5            a variable you will change later
     arr.filter(a => ...) like [a for a in arr if ...]
     arr.map(a => ...)    like [... for a in arr]
     `Hi ${name}`         like f"Hi {name}"
     a?.b                 "a.b, or undefined if a is missing" (no crash)
     a ?? b               "a, unless a is null/undefined, then b"
     new Set() / Map()    like Python's set() / dict()
   ===================================================================== */
'use strict';

/* ---------- Settings you can change ---------- */

const DAILY_BUDGET_MINUTES = 240;  // how much work Today's Work plans for (240 = 4 hours)
const LOOKAHEAD_DAYS = 3;          // Today's Work looks at things due up to this many days ahead
const COMING_UP_DAYS = 7;          // the "Coming up" card looks this far ahead
const ANNOUNCEMENT_DAYS = 3;       // Home shows announcements from the last N days
const STALE_AFTER_HOURS = 24;      // show the orange banner when the data is older than this
const DEFAULT_TIMEZONE = 'America/Toronto';
const ONLINE_ADDRESS = 'https://joshsunblockedgames.github.io/adhdiploma/';   // the password-locked copy (Settings links to it)

/* ---------- State (things that change while the page is open) ---------- */

let DATA = null;                   // the whole data object
let TZ = DEFAULT_TIMEZONE;
let coursesById = new Map();       // course id -> course, for quick lookups
let doneSet = new Set();           // ids you've ticked "done" (saved in localStorage)
const sessionChecked = new Set();  // ids ticked since the page opened: they stay visible,
                                   // struck through, until you reload, so you can undo
const filters = { course: 'all', status: 'upcoming', search: '' };
const pageOpenedAt = Date.now();
let firstHomeRender = true;        // the load bar animates only the first time

const TABS = ['home', 'grades', 'courses', 'assignments', 'settings'];
const TAB_TITLES = { home: 'Home', grades: 'Grades', courses: 'Course info', assignments: 'Assignments', settings: 'Settings' };
const TYPE_NAMES = {
  assignment: 'Assignment', quiz: 'Quiz', lab: 'Lab', discussion: 'Discussion',
  project: 'Project', test: 'Test', reading: 'Reading', other: 'Other',
};

/* =====================================================================
   Start-up
   ===================================================================== */

// Find the data: plain (this PC), encrypted (online copy), or fake (no refresh yet).
function loadData(onReady) {
  if (window.DASHBOARD_DATA) { onReady(); return; }
  if (window.DASHBOARD_ENCRYPTED) { unlock(onReady); return; }

  // data/data.js didn't load (no refresh has run yet), so load the fake data instead.
  const script = document.createElement('script');
  script.src = 'data/mock-data.js';
  script.onload = onReady;
  script.onerror = onReady;   // onReady shows a message if there's still no data
  document.head.appendChild(script);
}

function start() {
  setupTabs();
  setupSettings();

  if (!window.DASHBOARD_DATA) { showNoData(); return; }

  DATA = normalizeData(window.DASHBOARD_DATA);
  TZ = DATA.meta.timezone || DEFAULT_TIMEZONE;
  coursesById = new Map(DATA.courses.map(c => [c.id, c]));
  doneSet = loadDoneSet();

  setupAssignmentsPanel();
  setupDoneCheckboxes();
  setupLoadBarHover();
  setupInstallHint();
  setupEstimateTips();
  renderAll();

  // Keep "overdue", "today" and "Now" correct if the page stays open all day.
  setInterval(renderTimeSensitive, 60 * 1000);

  // Coming back to the tab after a while? Reload to pick up the morning's new data.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - pageOpenedAt > 30 * 60 * 1000) location.reload();
    else renderTimeSensitive();
  });
}

// Fill in missing pieces so one missing field can't crash the whole page.
function normalizeData(raw) {
  const d = Object.assign({}, raw);
  d.meta = Object.assign({}, raw.meta);
  d.student = raw.student || {};
  d.courses = Array.isArray(raw.courses) ? raw.courses : [];
  d.assignments = Array.isArray(raw.assignments) ? raw.assignments : [];
  d.grades = raw.grades && typeof raw.grades === 'object' ? raw.grades : { source: 'none', courses: [] };
  if (!Array.isArray(d.grades.courses)) d.grades.courses = [];
  return d;
}

function renderAll() {
  renderBanners();
  renderHome();
  renderGrades();
  renderCourses();
  renderAssignmentsTable();
}

// Re-draw the parts that depend on the clock, unless you're in the middle of using them.
function renderTimeSensitive() {
  renderBanners();
  if (!panelHasFocus('panel-home')) renderHome();
  if (!panelHasFocus('panel-assignments')) renderAssignmentsTable();
}

function panelHasFocus(panelId) {
  const panel = document.getElementById(panelId);
  return panel.contains(document.activeElement) && document.activeElement !== panel;
}

function showNoData() {
  document.getElementById('banners').innerHTML = `
    <div class="banner banner-stale" role="alert">
      <strong>No data to show.</strong>
      <span>Neither <code>data/data.js</code> nor <code>data/mock-data.js</code> could be loaded.
      Double-click <code>refresh\\refresh.bat</code> to fetch your data.</span>
    </div>`;
}

/* =====================================================================
   Small helpers
   ===================================================================== */

// Make text safe to put inside HTML (so a title like "<b>" shows as text).
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

// Only allow normal web and email links.
function safeUrl(url) {
  if (typeof url !== 'string') return null;
  const u = url.trim();
  return /^(https?:|mailto:)/i.test(u) ? u : null;
}

function safeColor(color) {
  return /^#[0-9a-f]{3,8}$/i.test(color || '') ? color : '#8A96A3';
}

function isNum(x) { return typeof x === 'number' && isFinite(x); }

function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

/* ---------- localStorage (always wrapped in try/catch) ---------- */

function storageGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* storage blocked or full */ }
}
function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
}

function loadDoneSet() {
  try { return new Set(JSON.parse(storageGet('dash.done') || '[]')); }
  catch (e) { return new Set(); }
}
function saveDoneSet() { storageSet('dash.done', JSON.stringify([...doneSet])); }

/* ---------- Dates and times (always shown in Toronto time) ---------- */

const formatterCache = new Map();
function fmt(options) {
  const key = JSON.stringify(options);
  if (!formatterCache.has(key)) {
    formatterCache.set(key, new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: TZ }, options)));
  }
  return formatterCache.get(key);
}

function toDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d) ? null : d;
}

// Split a date into its Toronto-time pieces: { year, month, day, weekday, hour, minute }
function zonedParts(date) {
  const parts = fmt({
    year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(date);
  const out = {};
  for (const p of parts) out[p.type] = p.value;
  return out;
}

// A whole-number day count, so we can ask "how many calendar days apart?"
function dayIndex(date) {
  const p = zonedParts(date);
  return Math.round(Date.UTC(+p.year, +p.month - 1, +p.day) / 86400000);
}
function daysFromToday(date, now) { return dayIndex(date) - dayIndex(now); }

function formatClock(date) { return fmt({ hour: 'numeric', minute: '2-digit' }).format(date); }  // "11:59 PM"
function weekdayShort(date) { return zonedParts(date).weekday; }                                    // "Mon"
function monthDay(date) { return fmt({ month: 'short', day: 'numeric' }).format(date); }            // "Dec 18"

// "11:59 PM today", "Tomorrow 11:59 PM", "Mon 11:59 PM", "Dec 18, 11:59 PM"
function friendlyDue(date, now) {
  const days = daysFromToday(date, now);
  const time = formatClock(date);
  if (days === 0) return `${time} today`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days === -1) return `Yesterday ${time}`;
  if (days > 1 && days < 7) return `${weekdayShort(date)} ${time}`;
  return `${monthDay(date)}, ${time}`;
}

// For "posted" and "updated" times
function friendlyWhen(date, now) {
  const days = daysFromToday(date, now);
  if (days === 0) return `Today ${formatClock(date)}`;
  if (days === -1) return `Yesterday ${formatClock(date)}`;
  return `${monthDay(date)}, ${formatClock(date)}`;
}

// "09:00" -> "9:00 AM"
function clockFromHHMM(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  if (!m) return null;
  let h = +m[1];
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return { text: `${h}:${m[2]}`, suffix };
}

// "09:00"–"10:50" -> "9:00–10:50 AM";  "11:00"–"12:50" -> "11:00 AM–12:50 PM"
function timeRange(start, end) {
  const a = clockFromHHMM(start);
  const b = clockFromHHMM(end);
  if (!a) return 'Time not available';
  if (!b) return `${a.text} ${a.suffix}`;
  if (a.suffix === b.suffix) return `${a.text}–${b.text} ${b.suffix}`;
  return `${a.text} ${a.suffix}–${b.text} ${b.suffix}`;
}

function nowHHMM(now) {
  const p = zonedParts(now);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/* ---------- Durations ---------- */

// 45 -> "45m", 120 -> "2h", 150 -> "2h 30m"
function formatMinutes(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}h ${rest}m` : `${h}h`;
}

function minutesOf(a) { return isNum(a.estimate?.minutes) ? a.estimate.minutes : 0; }

/* ---------- Assignments ---------- */

function isDoneByD2L(a) { return a.status === 'submitted' || a.status === 'graded'; }
function isDone(a) { return isDoneByD2L(a) || doneSet.has(a.id); }

function courseOf(a) {
  return coursesById.get(a.courseId) || { code: 'Unknown course', name: null, color: null };
}

// The status shown in tables: { key, label }
function statusInfo(a, now) {
  if (a.status === 'graded') return { key: 'done', label: 'Graded' };
  if (a.status === 'submitted') return { key: 'done', label: 'Submitted' };
  if (doneSet.has(a.id)) return { key: 'done', label: 'Marked done' };
  const due = toDate(a.dueAt);
  if (due && due < now) return { key: 'overdue', label: 'Overdue' };
  if (due && daysFromToday(due, now) === 0) return { key: 'today', label: 'Due today' };
  return { key: 'upcoming', label: 'Upcoming' };
}

function compareByDue(a, b) {
  const da = toDate(a.dueAt);
  const db = toDate(b.dueAt);
  if (!da && !db) return 0;
  if (!da) return 1;            // no due date goes last
  if (!db) return -1;
  return da - db;
}

/* ---------- Shared bits of HTML ---------- */

function courseTagHTML(course) {
  return `<span class="course-tag"><span class="dot" style="--c:${safeColor(course.color)}"></span>${esc(course.code || 'Unknown course')}</span>`;
}

function titleHTML(a) {
  const url = safeUrl(a.d2lUrl);
  return url
    ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a>`
    : `<span>${esc(a.title)}</span>`;   // a wrapper so the done strike-through can draw across it
}

// "~2h" chip. Hover or focus it to see the range, the reason, and the id for overrides.json.
function estimateHTML(a) {
  const e = a.estimate;
  if (!e || !isNum(e.minutes)) return '<span class="est est-none">No estimate</span>';

  const range = isNum(e.low) && isNum(e.high) && e.low !== e.high
    ? `${formatMinutes(e.low)} to ${formatMinutes(e.high)}`
    : formatMinutes(e.minutes);
  const who = e.source === 'override'
    ? 'Your own estimate'
    : `Estimate, ${esc(e.confidence || 'unknown')} confidence`;

  return `<span class="est" tabindex="0">~${formatMinutes(e.minutes)}<span class="tip">`
    + `<span>${who}: ${range}.</span>`
    + (e.reason ? `<span>${esc(e.reason)}</span>` : '')
    + `<span class="tip-id">Id for overrides.json: ${esc(a.id)}</span>`
    + `</span></span>`;
}

// The estimate bubble: keep it on screen, and on phones open/close it with a tap.
function setupEstimateTips() {
  const EDGE = 8;   // keep this many pixels away from the screen edges

  const place = est => {
    const tip = est.querySelector('.tip');
    if (!tip) return;
    tip.classList.remove('is-placed', 'is-below');
    const chip = est.getBoundingClientRect();
    const width = tip.offsetWidth;
    // Line it up with the chip's right edge, then nudge it back inside the screen.
    const left = Math.min(Math.max(chip.right - width, EDGE), window.innerWidth - EDGE - width);
    tip.style.setProperty('--tip-left', `${left - chip.left}px`);
    tip.classList.add('is-placed');
    if (chip.top - tip.offsetHeight - 8 < EDGE) tip.classList.add('is-below');
  };

  // Mouse or keyboard: place it just before it appears.
  document.addEventListener('pointerover', e => {
    const est = e.target.closest('.est:not(.est-none)');
    if (est && e.pointerType === 'mouse') place(est);
  });
  document.addEventListener('focusin', e => {
    if (e.target.matches('.est')) place(e.target);
  });

  // Phones: a tap opens it, another tap (anywhere) closes it.
  document.addEventListener('click', e => {
    const est = e.target.closest('.est:not(.est-none)');
    const wasOpen = est && est.classList.contains('is-open');
    document.querySelectorAll('.est.is-open').forEach(el => el.classList.remove('is-open'));
    if (!est || wasOpen || window.matchMedia('(hover: hover)').matches) return;
    place(est);
    est.classList.add('is-open');
  });
  // Scrolling moves the chip away from its bubble, so close it.
  window.addEventListener('scroll', () => {
    document.querySelectorAll('.est.is-open').forEach(el => el.classList.remove('is-open'));
  }, { passive: true });
}

/* =====================================================================
   Banners (shown above every tab)
   ===================================================================== */

function renderBanners() {
  const meta = DATA.meta;
  const out = [];

  if (meta.source === 'mock') {
    out.push(`
      <div class="banner banner-mock" role="status">
        <strong>MOCK DATA</strong>
        <span>These courses and assignments are made up, for checking the layout.
        Your real data replaces them after the first refresh from Chat2L.</span>
      </div>`);
  }

  const last = toDate(meta.lastSuccessfulRefresh);
  const hoursOld = last ? (Date.now() - last) / 3600000 : Infinity;

  if (meta.source !== 'mock' && (meta.lastRefreshError || hoursOld > STALE_AFTER_HOURS)) {
    let age;
    if (!last) age = 'No refresh has worked yet.';
    else if (hoursOld >= 48) age = `Data last updated ${plural(Math.round(hoursOld / 24), 'day')} ago.`;
    else if (hoursOld >= 1) age = `Data last updated ${plural(Math.round(hoursOld), 'hour')} ago.`;
    else age = `Data last updated ${plural(Math.max(1, Math.round(hoursOld * 60)), 'minute')} ago.`;

    const error = meta.lastRefreshError ? `Last refresh failed: ${esc(meta.lastRefreshError)} ` : '';
    out.push(`
      <div class="banner banner-stale" role="alert">
        <strong>${age}</strong>
        <span>${error}To try again, double-click <code>refresh\\refresh.bat</code>.</span>
      </div>`);
  }

  for (const warning of (Array.isArray(meta.warnings) ? meta.warnings : [])) {
    out.push(`<div class="banner banner-stale" role="status"><span>${esc(warning)}</span></div>`);
  }

  document.getElementById('banners').innerHTML = out.join('');
}

/* =====================================================================
   Tab 1: Home
   ===================================================================== */

/*
  Today's Work logic (the spec, in code):
    candidates = not done, has a due date, and overdue OR due within LOOKAHEAD_DAYS
    sort: overdue first, then due date (soonest first), then weight (heaviest first)
    always show: everything overdue + everything due today
    then add the rest in order while the total stays within DAILY_BUDGET_MINUTES
*/
function computeTodaysWork(now) {
  const candidates = DATA.assignments.filter(a => {
    const due = toDate(a.dueAt);
    if (!due) return false;
    // Ticked this session? Keep it in the list (struck through) so it can be unticked.
    if (isDone(a) && !sessionChecked.has(a.id)) return false;
    return due < now || daysFromToday(due, now) <= LOOKAHEAD_DAYS;
  });

  candidates.sort((a, b) => {
    const aOver = toDate(a.dueAt) < now;
    const bOver = toDate(b.dueAt) < now;
    if (aOver !== bOver) return aOver ? -1 : 1;
    const byDue = compareByDue(a, b);
    if (byDue !== 0) return byDue;
    return (b.weight ?? 0) - (a.weight ?? 0);
  });

  const always = [];
  const rest = [];
  for (const a of candidates) {
    const due = toDate(a.dueAt);
    if (due < now || daysFromToday(due, now) === 0) always.push(a);
    else rest.push(a);
  }

  const items = [...always];
  let total = items.reduce((sum, a) => sum + minutesOf(a), 0);
  let i = 0;
  for (; i < rest.length; i++) {
    const m = minutesOf(rest[i]);
    if (total + m > DAILY_BUDGET_MINUTES) break;   // stop at the first one that doesn't fit
    items.push(rest[i]);
    total += m;
  }

  return { items, total, more: rest.slice(i) };
}

function renderHome() {
  const now = new Date();
  const work = computeTodaysWork(now);
  const panel = document.getElementById('panel-home');

  panel.innerHTML = `
    ${homeHeaderHTML(now)}
    ${installHintHTML()}
    ${statsHTML(now)}
    <div class="home-grid">
      ${todaysWorkHTML(work, now)}
      <div class="home-side">
        ${classesHTML(now)}
        ${comingUpHTML(work, now)}
      </div>
      ${announcementsHTML(now)}
    </div>`;

  firstHomeRender = false;
}

function homeHeaderHTML(now) {
  const hour = +zonedParts(now).hour;
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const name = DATA.student.firstName || 'there';
  const today = fmt({ weekday: 'long', month: 'long', day: 'numeric' }).format(now);

  const updated = toDate(DATA.meta.lastSuccessfulRefresh) || toDate(DATA.meta.generatedAt);
  let updatedText = 'Not updated yet';
  if (updated) {
    updatedText = daysFromToday(updated, now) === 0
      ? `Updated ${formatClock(updated)}`
      : `Updated ${monthDay(updated)}, ${formatClock(updated)}`;
  }

  return `
    <header class="page-head">
      <h1>${hello}, ${esc(name)}</h1>
      <p class="page-sub"><span>${today}</span><span>${updatedText}</span></p>
    </header>`;
}

function statsHTML(now) {
  const open = DATA.assignments.filter(a => !isDone(a) && toDate(a.dueAt));
  const due = a => toDate(a.dueAt);

  const overdue = open.filter(a => due(a) < now);
  const dueToday = open.filter(a => due(a) >= now && daysFromToday(due(a), now) === 0);
  const thisWeek = open.filter(a => due(a) >= now && daysFromToday(due(a), now) < COMING_UP_DAYS);
  const weekMinutes = [...overdue, ...thisWeek].reduce((sum, a) => sum + minutesOf(a), 0);
  const weekHours = weekMinutes < 60 ? formatMinutes(weekMinutes) : `${Math.round(weekMinutes / 60)}h`;

  return `
    <ul class="stats" aria-label="At a glance">
      <li><strong>${dueToday.length}</strong> due today</li>
      <li class="${overdue.length ? 'is-alert' : ''}"><strong>${overdue.length}</strong> overdue</li>
      <li><strong>${thisWeek.length}</strong> due in the next 7 days</li>
      <li><strong>~${weekHours}</strong> of estimated work this week</li>
    </ul>`;
}

function todaysWorkHTML(work, now) {
  const { items, total, more } = work;
  const budget = DAILY_BUDGET_MINUTES;
  const left = items.filter(a => !isDone(a)).reduce((sum, a) => sum + minutesOf(a), 0);

  // The bar's full width is the budget, or the total if you're over budget.
  const scale = Math.max(total, budget);
  const fillPct = scale ? (total / scale) * 100 : 0;
  const budgetPct = scale ? (budget / scale) * 100 : 100;
  const over = total - budget;

  const figure = over > 0
    ? `<span class="load-of">estimated today.</span> <span class="load-over">${formatMinutes(over)} over your ${formatMinutes(budget)} daily budget</span>`
    : `<span class="load-of">estimated today, of your ${formatMinutes(budget)} daily budget</span>`;

  const segments = items.map((a, i) => {
    const course = courseOf(a);
    return `<span class="seg${isDone(a) ? ' is-done' : ''}" data-id="${esc(a.id)}"
      style="--m:${Math.max(minutesOf(a), 1)};--c:${safeColor(course.color)};--i:${i}"
      title="${esc(course.code)}: ${esc(a.title)} (~${formatMinutes(minutesOf(a))})"></span>`;
  }).join('');

  const rows = items.map(a => workRowHTML(a, now)).join('');

  const list = items.length
    ? `<ul class="work-list">${rows}</ul>`
    : `<p class="empty">Nothing due in the next ${LOOKAHEAD_DAYS} days. <a href="#assignments">See all assignments</a></p>`;

  const moreLink = more.length
    ? `<a href="#assignments">+${more.length} more coming up</a>`
    : '';

  let leftText = '';
  if (items.length && left === 0) leftText = '<span class="all-done">All done for today \u{1F389}</span>';
  else if (left !== total) leftText = `<span class="left">~${formatMinutes(left)} still to do</span>`;

  return `
    <section class="card card--hero work-card" aria-labelledby="work-h">
      <h2 id="work-h">Today's work</h2>
      <div class="load">
        <p class="load-figure"><span class="load-total">~${formatMinutes(total)}</span> ${figure}</p>
        <div class="load-bar" role="img"
             aria-label="About ${formatMinutes(total)} of estimated work, against a ${formatMinutes(budget)} daily budget">
          <div class="load-fill${firstHomeRender ? ' animate' : ''}" style="width:${fillPct}%">${segments}</div>
          <span class="load-budget${over > 0 ? ' is-inside' : ''}" style="left:${budgetPct}%"><span>${formatMinutes(budget)} budget</span></span>
        </div>
      </div>
      ${list}
      ${items.length ? `<footer class="work-foot"><span>Total: ~${formatMinutes(total)} ${leftText}</span>${moreLink}</footer>` : ''}
    </section>`;
}

function workRowHTML(a, now) {
  const due = toDate(a.dueAt);
  const done = isDone(a);
  const course = courseOf(a);

  let tag = '';
  if (!done && due < now) tag = '<span class="tag tag-overdue">Overdue</span>';
  else if (!done && daysFromToday(due, now) === 0) tag = '<span class="tag tag-today">Due today</span>';

  return `
    <li class="work-row${done ? ' is-done' : ''}" data-id="${esc(a.id)}">
      <input type="checkbox" class="done-box" data-done-id="${esc(a.id)}" ${done ? 'checked' : ''}
             aria-label="Done: ${esc(a.title)}">
      <div>
        <div class="work-title">${titleHTML(a)}</div>
        <div class="work-meta">${courseTagHTML(course)}<span class="due">${friendlyDue(due, now)}</span></div>
      </div>
      ${tag || '<span></span>'}
      ${estimateHTML(a)}
    </li>`;
}

function classesHTML(now) {
  const today = weekdayShort(now);   // "Mon", "Tue", ...
  const nowTime = nowHHMM(now);
  const classes = [];

  for (const course of DATA.courses) {
    for (const meeting of (course.schedule || [])) {
      if (normalizeDay(meeting.day) === today) classes.push({ course, ...meeting });
    }
  }
  classes.sort((a, b) => (a.start || '').localeCompare(b.start || ''));

  const body = classes.length
    ? `<ol class="class-list">${classes.map(c => {
        const isNow = c.start && c.end && c.start <= nowTime && nowTime < c.end;
        const isPast = c.end && c.end <= nowTime;
        return `
          <li class="class-row${isPast ? ' is-past' : ''}">
            <span class="class-time">${timeRange(c.start, c.end)}</span>
            <div>
              <div class="class-what">${courseTagHTML(c.course)}<span>${esc(c.type || 'Class')}</span></div>
              <div class="class-where">${c.location ? esc(c.location) : 'Room not available'}</div>
            </div>
            ${isNow ? '<span class="tag tag-now">Now</span>' : '<span></span>'}
          </li>`;
      }).join('')}</ol>`
    : '<p class="empty">No classes today.</p>';

  return `<section class="card" aria-labelledby="classes-h"><h2 id="classes-h">Today's classes</h2>${body}</section>`;
}

// "monday", "Mon", "MON" -> "Mon"
function normalizeDay(day) {
  const s = String(day || '').trim().slice(0, 3).toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function comingUpHTML(work, now) {
  const onToday = new Set(work.items.map(a => a.id));
  const list = DATA.assignments
    .filter(a => {
      const due = toDate(a.dueAt);
      return due && !isDone(a) && !onToday.has(a.id) && due >= now
        && daysFromToday(due, now) <= COMING_UP_DAYS;
    })
    .sort(compareByDue);

  const body = list.length
    ? `<ul class="mini-list">${list.map(a => `
        <li class="mini-row">
          <span class="mini-title">${titleHTML(a)}</span>
          ${estimateHTML(a)}
          <span class="mini-meta">${courseTagHTML(courseOf(a))}<span class="due">${friendlyDue(toDate(a.dueAt), now)}</span></span>
        </li>`).join('')}</ul>`
    : `<p class="empty">Nothing else due in the next ${COMING_UP_DAYS} days.</p>`;

  return `<section class="card" aria-labelledby="coming-h"><h2 id="coming-h">Coming up</h2>${body}</section>`;
}

function announcementsHTML(now) {
  const cutoff = now.getTime() - ANNOUNCEMENT_DAYS * 24 * 3600 * 1000;
  const recent = [];
  for (const course of DATA.courses) {
    for (const ann of (course.announcements || [])) {
      const posted = toDate(ann.postedAt);
      if (posted && posted.getTime() >= cutoff) recent.push({ course, ann, posted });
    }
  }
  recent.sort((a, b) => b.posted - a.posted);   // newest first

  const body = recent.length
    ? `<ul class="news-list">${recent.map(({ course, ann, posted }) => `
        <li class="news-item">
          <div class="news-head">${courseTagHTML(course)}<span>${friendlyWhen(posted, now)}</span></div>
          <h3>${esc(ann.title || 'Untitled announcement')}</h3>
          ${ann.summary ? `<p>${esc(ann.summary)}</p>` : ''}
        </li>`).join('')}</ul>`
    : `<p class="empty">No announcements in the last ${ANNOUNCEMENT_DAYS} days.</p>`;

  return `<section class="card news-card" aria-labelledby="news-h"><h2 id="news-h">Recent announcements</h2>${body}</section>`;
}

// Hovering a row lights up its piece of the load bar, and the other way round.
function setupLoadBarHover() {
  const panel = document.getElementById('panel-home');
  const setHot = (id, on) => {
    panel.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach(el => el.classList.toggle('is-hot', on));
  };
  panel.addEventListener('pointerover', e => {
    const el = e.target.closest('.seg, .work-row');
    if (el) setHot(el.dataset.id, true);
  });
  panel.addEventListener('pointerout', e => {
    const el = e.target.closest('.seg, .work-row');
    if (el && !el.contains(e.relatedTarget)) setHot(el.dataset.id, false);
  });
}

/* =====================================================================
   "Done" checkboxes (on Home and Assignments)
   ===================================================================== */

function setupDoneCheckboxes() {
  document.addEventListener('change', e => {
    const box = e.target.closest('input[data-done-id]');
    if (!box) return;

    const id = box.dataset.doneId;
    const ticked = box.checked;
    const wasAllDone = todaysWorkAllDone();

    if (ticked) {
      doneSet.add(id);
      sessionChecked.add(id);
    } else {
      doneSet.delete(id);
    }
    saveDoneSet();

    const panelId = box.closest('[role="tabpanel"]').id;
    const inTable = panelId === 'panel-assignments';

    const redraw = () => {
      // Redrawing mid-way through a tab's opening animation would replay it.
      document.querySelectorAll('.panel.is-entering').forEach(p => p.classList.remove('is-entering'));
      const before = inTable ? rowPositions() : null;
      renderHome();
      renderAssignmentsTable();
      if (before) glideRowsIntoPlace(before);
      markJustToggled(id, ticked);

      // Redrawing replaced the checkbox, so put keyboard focus back on the new one.
      const again = document.querySelector(`#${panelId} input[data-done-id="${CSS.escape(id)}"]`);
      if (again) again.focus();

      // That was the last thing in Today's Work: celebrate!
      if (ticked && !wasAllDone && todaysWorkAllDone()) celebrate(again);
    };

    // On the Assignments tab (unless showing All), a ticked row is about to leave the
    // list: let it slide away first, then redraw.
    const row = box.closest('tr');
    if (inTable && row && filters.status !== 'all' && !reduceMotion()) {
      row.classList.add('is-leaving');
      setTimeout(redraw, 240);
    } else {
      redraw();
    }
  });
}

// Is every item in Today's Work ticked off? (False when there's nothing in it.)
function todaysWorkAllDone() {
  if (!DATA) return false;
  const { items } = computeTodaysWork(new Date());
  return items.length > 0 && items.every(isDone);
}

// Play the "just ticked" animations on the new elements for this assignment.
function markJustToggled(id, ticked) {
  const cls = ticked ? 'just-done' : 'just-undone';
  const els = document.querySelectorAll(`[data-id="${CSS.escape(id)}"], [data-row-id="${CSS.escape(id)}"]`);
  els.forEach(el => el.classList.add(cls));
  setTimeout(() => els.forEach(el => el.classList.remove(cls)), 1000);
}

/* =====================================================================
   Motion: sliding highlights, moving rows, and the all-done party
   (Python note: "=>" makes a small function, like a lambda.)
   ===================================================================== */

// True when animations should be skipped: Settings > Animations decides,
// and "System" follows the device's own "reduce motion" setting.
function reduceMotion() {
  const choice = document.documentElement.dataset.motion;
  if (choice === 'on') return false;
  if (choice === 'off') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// A highlight that slides to the selected item in a row of options: the tab
// light, and the white thumb in the filter and Settings switches.
// Returns place(slide): call it after the choice changes. slide=false jumps.
function makeGlider(container, className, getTarget) {
  const glider = document.createElement('span');
  glider.className = className;
  glider.setAttribute('aria-hidden', 'true');
  container.prepend(glider);

  const place = slide => {
    const target = getTarget();
    const visible = target && target.offsetWidth > 0;   // 0 while its tab is hidden
    const animate = slide && visible && glider.dataset.placed && !reduceMotion();

    if (!animate) glider.classList.add('no-glide');
    if (visible) {
      glider.style.width = `${target.offsetWidth}px`;
      glider.style.height = `${target.offsetHeight}px`;
      glider.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
      glider.style.opacity = '';
      glider.dataset.placed = 'yes';
    } else {
      glider.style.opacity = '0';
    }
    if (!animate) {
      void glider.offsetWidth;            // apply the jump now, so later moves slide
      glider.classList.remove('no-glide');
    }
  };

  // Resizing, turning a phone, or a hidden tab becoming visible: re-place it, no slide.
  if (window.ResizeObserver) new ResizeObserver(() => place(false)).observe(container);
  else window.addEventListener('resize', () => place(false));
  place(false);
  return place;
}

// After a filter change, the table's rows ripple in from the top.
function rowsRiseIn() {
  if (reduceMotion()) return;
  document.querySelectorAll('#a-table tbody tr').forEach((row, i) => {
    if (i > 14) return;                   // further rows are off screen anyway
    row.animate(
      [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: 300, delay: i * 22, easing: 'cubic-bezier(.2, .7, .2, 1)', fill: 'backwards' });
  });
}

// Where each assignment row sits on screen, so we can tell how far it moved.
function rowPositions() {
  const positions = new Map();
  document.querySelectorAll('#a-table tr[data-row-id]').forEach(row => {
    positions.set(row.dataset.rowId, row.getBoundingClientRect().top);
  });
  return positions;
}

// After a row leaves, the rows below slide up into the gap instead of jumping.
function glideRowsIntoPlace(before) {
  if (reduceMotion()) return;
  document.querySelectorAll('#a-table tr[data-row-id]').forEach(row => {
    const oldTop = before.get(row.dataset.rowId);
    if (oldTop === undefined) return;
    const moved = oldTop - row.getBoundingClientRect().top;
    if (Math.abs(moved) < 1) return;
    row.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }],
      { duration: 340, easing: 'cubic-bezier(.2, .7, .2, 1)' });
  });
}

// Everything in Today's Work is ticked off: confetti, and a rainbow flash of the bar.
let barFlashPending = false;

function celebrate(tickedBox) {
  announce('All done for today!');
  const note = document.querySelector('#panel-home .all-done');
  if (note) note.classList.add('just-now');
  if (reduceMotion()) return;

  // A little buzz on Android phones (browsers only allow it after a real tap; iPhones never do).
  if (navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate([18, 60, 28]);

  const home = document.getElementById('panel-home');
  const bar = home.querySelector('.load-bar');
  const onScreen = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width && r.bottom > 0 && r.top < window.innerHeight ? r : null;
  };

  if (!home.hidden && bar) flashBar();
  else barFlashPending = true;            // ticked on Assignments: flash when you go back Home

  // The confetti bursts out of the bar if you can see it, otherwise out of the checkbox.
  const from = (!home.hidden && onScreen(bar)) || onScreen(tickedBox)
    || { left: window.innerWidth * 0.3, right: window.innerWidth * 0.7, top: window.innerHeight * 0.75 };
  launchConfetti(from);
}

function flashBar() {
  const bar = document.querySelector('#panel-home .load-bar');
  if (!bar || reduceMotion()) return;
  bar.classList.remove('is-celebrating');
  void bar.offsetWidth;                   // restart the animation if it's already running
  bar.classList.add('is-celebrating');
  setTimeout(() => bar.classList.remove('is-celebrating'), 1700);
}

// Tells screen readers about something that happened (they can't see confetti).
function announce(text) {
  let live = document.getElementById('sr-live');
  if (!live) {
    live = document.createElement('div');
    live.id = 'sr-live';
    live.className = 'sr-only';
    live.setAttribute('role', 'status');
    document.body.appendChild(live);
  }
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 60);
}

// Hand-made confetti (no library): little paper pieces drawn on a see-through
// <canvas> over the page. They shoot up from `from` (a box on screen), tumble,
// drift, fall, and fade out. The canvas is removed after about 3.5 seconds.
let confettiRun = null;

function launchConfetti(from) {
  if (confettiRun) confettiRun.stop();

  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);

  const W = window.innerWidth;
  const H = window.innerHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 2);   // sharp on phones, not too heavy
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');

  // Rainbow, plus the logo's lavender
  const colors = ['#FF4D6D', '#FF9F1C', '#FFD23F', '#2EC4B6', '#3A86FF', '#8338EC', '#B9A2F5'];
  const phone = W < 700;
  const pieces = [];
  for (let i = 0; i < (phone ? 90 : 150); i++) {
    const angle = (-90 + (Math.random() - 0.5) * 80) * Math.PI / 180;   // mostly upward
    const speed = (phone ? 12 : 14) + Math.random() * (phone ? 8 : 12);  // pixels per frame
    pieces.push({
      x: from.left + Math.random() * (from.right - from.left),
      y: from.top + Math.random() * 6,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 5,
      round: Math.random() < 0.25,                 // a few dots among the strips
      color: colors[i % colors.length],
      spin: (Math.random() - 0.5) * 0.35,
      angle: Math.random() * Math.PI,
      flip: 0.08 + Math.random() * 0.12,           // how fast it tumbles
      sway: 0.4 + Math.random() * 0.9,             // side-to-side drift while falling
      phase: Math.random() * Math.PI * 2,
    });
  }

  const LIFE = 3.4;   // seconds
  const FADE = 0.8;   // last part fades out
  let start = null;
  let last = null;
  let frame = 0;
  let stopped = false;

  const step = time => {
    if (stopped) return;
    if (start === null) { start = time; last = time; }
    const t = (time - start) / 1000;
    const f = Math.min((time - last) / (1000 / 60), 3);   // frames passed at 60 fps (works on 120 Hz too)
    last = time;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = Math.max(0, Math.min(1, (LIFE - t) / FADE));

    for (const p of pieces) {
      p.vx *= Math.pow(0.95, f);                        // air slows the sideways throw quickly...
      p.vy = Math.min(p.vy * Math.pow(0.975, f) + 0.32 * f, 3.8);   // ...then gravity, but paper falls slowly
      p.x += (p.vx + Math.sin(p.phase + t * 5) * p.sway) * f;
      p.y += p.vy * f;
      p.angle += p.spin * f;
      p.phase += p.flip * f;
      if (p.y > H + 20) continue;

      ctx.setTransform(scale, 0, 0, scale, p.x * scale, p.y * scale);
      ctx.rotate(p.angle);
      ctx.scale(1, Math.cos(p.phase));                 // the "tumbling" look
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w / 2.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
    }

    if (t < LIFE) frame = requestAnimationFrame(step);
    else run.stop();
  };

  const run = {
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      canvas.remove();
      if (confettiRun === run) confettiRun = null;
    },
  };
  confettiRun = run;
  frame = requestAnimationFrame(step);
}

/* =====================================================================
   Tab 2: Grades
   ===================================================================== */

function renderGrades() {
  const panel = document.getElementById('panel-grades');
  const grades = DATA.grades;
  const head = `<header class="page-head"><h1>Grades</h1></header>`;

  if (grades.source === 'none' || !grades.courses.length) {
    panel.innerHTML = head + gradesEmptyHTML();
    return;
  }

  const cards = grades.courses.map(g => {
    const course = coursesById.get(g.courseId)
      || DATA.courses.find(c => c.code === g.courseCode)
      || { code: g.courseCode || 'Unknown course', name: null, color: null };
    const source = g.source || grades.source;
    const result = gradePercent(g);
    const items = Array.isArray(g.items) ? g.items : [];

    let figure;
    if (!result) {
      figure = '<span class="grade-num is-na">Not available</span>';
    } else if (result.calculated) {
      figure = `<span class="grade-num">${result.value.toFixed(1)}%</span>
        <span class="grade-note">calculated from items worth ${round1(result.weightCovered)}% of your final grade</span>`;
    } else {
      figure = `<span class="grade-num">${round1(result.value)}%</span><span class="grade-note">current grade</span>`;
    }

    const table = items.length
      ? `<table class="grade-table">
          <thead><tr><th>Item</th><th class="t-right">Score</th><th class="t-right">%</th><th class="t-right">Weight</th></tr></thead>
          <tbody>${items.map(it => {
            const hasScore = isNum(it.score) && isNum(it.outOf) && it.outOf > 0;
            return `<tr>
              <td>${esc(it.title || 'Untitled')}</td>
              <td class="t-right">${hasScore ? `${round1(it.score)}/${round1(it.outOf)}` : (isNum(it.score) ? round1(it.score) : '–')}</td>
              <td class="t-right">${hasScore ? `${round1((it.score / it.outOf) * 100)}%` : '–'}</td>
              <td class="t-right">${isNum(it.weight) ? `${round1(it.weight)}%` : '–'}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>`
      : '<p class="empty">No graded items yet.</p>';

    return `
      <article class="card grade-card" style="--c:${safeColor(course.color)}">
        <div class="grade-head">${courseTagHTML(course)}<span class="tag tag-source">Source: ${source === 'chat2l' ? 'Chat2L' : 'manual'}</span></div>
        <h2>${esc(course.name || 'Course name not available')}</h2>
        <div class="grade-figure">${figure}</div>
        ${table}
      </article>`;
  }).join('');

  panel.innerHTML = `${head}<div class="grade-grid">${cards}</div>`;
}

function round1(x) { return Math.round(x * 10) / 10; }

// Use the course's current % if there is one; otherwise work out a weighted average.
function gradePercent(g) {
  if (isNum(g.currentPercent)) return { value: g.currentPercent, calculated: false };

  const usable = (g.items || []).filter(it =>
    isNum(it.score) && isNum(it.outOf) && it.outOf > 0 && isNum(it.weight) && it.weight > 0);
  if (!usable.length) return null;

  const weightCovered = usable.reduce((sum, it) => sum + it.weight, 0);
  const earned = usable.reduce((sum, it) => sum + (it.score / it.outOf) * it.weight, 0);
  return { value: (earned / weightCovered) * 100, calculated: true, weightCovered };
}

function gradesEmptyHTML() {
  return `
    <section class="card empty-state">
      <h2>No grades yet</h2>
      <p>Chat2L doesn't share grades from DC Connect, so this tab shows the grades you type in yourself.</p>
      <ol>
        <li>Open <code>data/manual-grades.json</code> in Notepad or VS Code.</li>
        <li>Add a block for each course, like the example below. The course code must match the one on the Course info tab.</li>
        <li>Save, then double-click <code>refresh\\refresh.bat</code>. Your grades show up here.</li>
      </ol>
      <pre>{
  "COSC 1100": {
    "currentPercent": null,
    "items": [
      { "title": "Assignment 1", "score": 18, "outOf": 20, "weight": 5, "gradedAt": "2026-09-30" },
      { "title": "Quiz 1", "score": 9, "outOf": 10, "weight": 2, "gradedAt": null }
    ]
  }
}</pre>
      <p style="margin:1rem 0 0">Leave <code>currentPercent</code> as <code>null</code> and the dashboard works it out from the weights.</p>
    </section>`;
}

/* =====================================================================
   Tab 3: Course info
   ===================================================================== */

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function renderCourses() {
  const panel = document.getElementById('panel-courses');
  const now = new Date();
  const head = `<header class="page-head"><h1>Course info</h1></header>`;

  if (!DATA.courses.length) {
    panel.innerHTML = head + '<p class="empty">No courses yet. They appear after the first refresh from Chat2L.</p>';
    return;
  }

  const cards = DATA.courses.map(course => {
    const instructorEmail = safeUrl(course.instructorEmail ? `mailto:${course.instructorEmail}` : null);
    const d2l = safeUrl(course.d2lUrl);

    const instructor = course.instructor
      ? (instructorEmail ? `<a href="${esc(instructorEmail)}">${esc(course.instructor)}</a>` : esc(course.instructor))
      : 'Not available';

    const schedule = [...(course.schedule || [])].sort((a, b) =>
      DAY_ORDER.indexOf(normalizeDay(a.day)) - DAY_ORDER.indexOf(normalizeDay(b.day))
      || (a.start || '').localeCompare(b.start || ''));

    const scheduleHTML = schedule.length
      ? `<ul class="cc-sched">${schedule.map(m => `
          <li><span class="day">${esc(normalizeDay(m.day))}</span>
              <span class="num">${timeRange(m.start, m.end)}</span>
              <span class="where">${esc(m.type || 'Class')}, ${m.location ? esc(m.location) : 'room not available'}</span></li>`).join('')}</ul>`
      : '<p class="empty">Not available</p>';

    const modules = course.modules || [];
    const modulesHTML = modules.length
      ? `<div>${modules.map(mod => {
          const items = mod.items || [];
          return `<details class="module">
            <summary>${esc(mod.title || 'Untitled module')}<span class="muted">${plural(items.length, 'item')}</span></summary>
            ${items.length ? `<ul>${items.map(it => `<li>${esc(it)}</li>`).join('')}</ul>` : ''}
          </details>`;
        }).join('')}</div>`
      : '<p class="empty">Not available</p>';

    const news = [...(course.announcements || [])]
      .sort((a, b) => (toDate(b.postedAt) || 0) - (toDate(a.postedAt) || 0))
      .slice(0, 5);
    const newsHTML = news.length
      ? `<ul class="cc-news">${news.map(n => {
          const posted = toDate(n.postedAt);
          return `<li>
            <span class="when">${posted ? friendlyWhen(posted, now) : 'Date not available'}</span>
            <strong>${esc(n.title || 'Untitled announcement')}</strong>
            ${n.summary ? `<p>${esc(n.summary)}</p>` : ''}
          </li>`;
        }).join('')}</ul>`
      : '<p class="empty">No announcements.</p>';

    return `
      <details class="card course-card" style="--c:${safeColor(course.color)}">
        <summary>
          <span class="cc-title"><span class="cc-code">${esc(course.code || 'No code')}</span>${esc(course.name || 'Name not available')}</span>
          <span class="cc-sub">${course.instructor ? esc(course.instructor) : 'Instructor not available'}</span>
        </summary>
        <div class="cc-body">
          <dl class="cc-facts">
            <dt>Instructor</dt><dd>${instructor}</dd>
            <dt>Email</dt><dd>${course.instructorEmail ? esc(course.instructorEmail) : 'Not available'}</dd>
            <dt>DC Connect</dt><dd>${d2l ? `<a href="${esc(d2l)}" target="_blank" rel="noopener noreferrer">Open the course page</a>` : 'Not available'}</dd>
          </dl>
          <div><h3>Weekly classes</h3>${scheduleHTML}</div>
          <div><h3>Modules</h3>${modulesHTML}</div>
          <div><h3>Latest announcements</h3>${newsHTML}</div>
        </div>
      </details>`;
  }).join('');

  panel.innerHTML = `${head}<div class="course-list">${cards}</div>`;
}

/* =====================================================================
   Tab 4: Assignments
   ===================================================================== */

// The filter controls are built once; only the table is redrawn when they change.
function setupAssignmentsPanel() {
  const panel = document.getElementById('panel-assignments');
  const courseOptions = [...DATA.courses]
    .sort((a, b) => (a.code || '').localeCompare(b.code || ''))
    .map(c => `<option value="${esc(c.id)}">${esc(c.code)}${c.name ? ` – ${esc(c.name)}` : ''}</option>`)
    .join('');

  const statusOptions = [['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['done', 'Done'], ['all', 'All']]
    .map(([value, label]) => `
      <label><input type="radio" name="a-status" value="${value}" ${filters.status === value ? 'checked' : ''}><span>${label}</span></label>`)
    .join('');

  panel.innerHTML = `
    <header class="page-head"><h1>Assignments</h1></header>
    <div class="filters">
      <label class="field">Course
        <select id="f-course"><option value="all">All courses</option>${courseOptions}</select>
      </label>
      <fieldset class="seg-control">
        <legend>Show</legend>
        <div class="seg-options">${statusOptions}</div>
      </fieldset>
      <label class="field field-search">Search
        <input type="search" id="f-search" placeholder="Title, course or type" autocomplete="off">
      </label>
    </div>
    <div class="result-line" id="a-result" aria-live="polite"></div>
    <div id="a-table"></div>`;

  // The white thumb that slides between Upcoming / Overdue / Done / All.
  const statusBox = panel.querySelector('.seg-options');
  const placeStatusThumb = makeGlider(statusBox, 'seg-thumb', () => statusBox.querySelector('input:checked')?.parentElement);

  panel.querySelector('#f-course').addEventListener('change', e => {
    filters.course = e.target.value;
    renderAssignmentsTable();
    rowsRiseIn();
  });
  panel.querySelectorAll('input[name="a-status"]').forEach(radio => radio.addEventListener('change', e => {
    filters.status = e.target.value;
    placeStatusThumb(true);
    renderAssignmentsTable();
    rowsRiseIn();
  }));
  panel.querySelector('#f-search').addEventListener('input', e => {
    filters.search = e.target.value.trim().toLowerCase();
    renderAssignmentsTable();
  });
  panel.addEventListener('click', e => {
    if (!e.target.closest('[data-clear-filters]')) return;
    filters.course = 'all';
    filters.status = 'all';
    filters.search = '';
    panel.querySelector('#f-course').value = 'all';
    panel.querySelector('#f-search').value = '';
    panel.querySelector('input[name="a-status"][value="all"]').checked = true;
    placeStatusThumb(true);
    renderAssignmentsTable();
    rowsRiseIn();
  });
}

function renderAssignmentsTable() {
  const now = new Date();

  const list = DATA.assignments.filter(a => {
    if (filters.course !== 'all' && a.courseId !== filters.course) return false;

    const key = statusInfo(a, now).key;
    if (filters.status === 'upcoming' && !(key === 'upcoming' || key === 'today')) return false;
    if (filters.status === 'overdue' && key !== 'overdue') return false;
    if (filters.status === 'done' && key !== 'done') return false;

    if (filters.search) {
      const course = courseOf(a);
      const haystack = [a.title, course.code, course.name, TYPE_NAMES[a.type] || a.type]
        .join(' ').toLowerCase();
      if (!haystack.includes(filters.search)) return false;
    }
    return true;
  }).sort(compareByDue);

  const result = document.getElementById('a-result');
  const tableBox = document.getElementById('a-table');

  if (!list.length) {
    result.innerHTML = DATA.assignments.length
      ? 'No assignments match these filters. <button type="button" class="link-button" data-clear-filters>Show all assignments</button>'
      : 'No assignments yet. They appear after the first refresh from Chat2L.';
    tableBox.innerHTML = '';
    return;
  }

  result.textContent = plural(list.length, 'assignment');

  const rows = list.map(a => {
    const course = courseOf(a);
    const due = toDate(a.dueAt);
    const status = statusInfo(a, now);
    const done = status.key === 'done';
    const toggle = isDoneByD2L(a)
      ? ''
      : `<label class="done-toggle"><input type="checkbox" class="done-box" data-done-id="${esc(a.id)}"
           ${doneSet.has(a.id) ? 'checked' : ''} aria-label="Done: ${esc(a.title)}">Done</label>`;

    return `
      <tr role="row" class="${done ? 'is-done' : ''}" data-row-id="${esc(a.id)}">
        <td role="cell" data-label="Course">${courseTagHTML(course)}</td>
        <td role="cell" data-label="Title" class="a-title">${titleHTML(a)}</td>
        <td role="cell" data-label="Type">${esc(TYPE_NAMES[a.type] || 'Other')}</td>
        <td role="cell" data-label="Due">${due ? friendlyDue(due, now) : 'Not available'}</td>
        <td role="cell" data-label="Estimate">${estimateHTML(a)}</td>
        <td role="cell" data-label="Status"><div class="status-cell"><span class="tag tag-${status.key}">${status.label}</span>${toggle}</div></td>
      </tr>`;
  }).join('');

  tableBox.innerHTML = `
    <div class="card table-card">
      <table class="a-table" role="table">
        <thead><tr role="row">
          <th role="columnheader">Course</th><th role="columnheader">Title</th><th role="columnheader">Type</th>
          <th role="columnheader">Due</th><th role="columnheader">Estimate</th><th role="columnheader">Status</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

/* =====================================================================
   Tabs (keyboard accessible, remembered in the URL hash: #home, #grades...)
   ===================================================================== */

function setupTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const tablist = document.querySelector('[role="tablist"]');

  tabs.forEach(tab => tab.addEventListener('click', () => goToTab(tab.dataset.tab)));

  // Links inside the page like "+3 more coming up" (href="#assignments") switch tabs the same way.
  document.addEventListener('click', e => {
    const link = e.target.closest('a[href^="#"]');
    const name = link && link.getAttribute('href').slice(1);
    if (!TABS.includes(name)) return;
    e.preventDefault();
    goToTab(name);
  });

  // Arrow keys move between tabs; Home/End jump to the first/last.
  tablist.addEventListener('keydown', e => {
    const index = tabs.indexOf(document.activeElement);
    if (index < 0) return;
    let next = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    goToTab(tabs[next].dataset.tab);
    tabs[next].focus();
  });

  // The tab bar is vertical on wide screens and horizontal on phones.
  const phone = window.matchMedia('(max-width: 699px)');
  const setOrientation = () => tablist.setAttribute('aria-orientation', phone.matches ? 'horizontal' : 'vertical');
  setOrientation();
  phone.addEventListener('change', setOrientation);

  // The highlight + light that slides to the selected tab.
  placeTabGlider = makeGlider(tablist, 'tab-glider', () => tablist.querySelector('[aria-selected="true"]'));

  window.addEventListener('hashchange', () => showTab(currentTab(), true));
  showTab(currentTab(), false);
}

let placeTabGlider = null;

// Switch tabs like an app: the address (#home, #grades...) is swapped in place
// instead of adding a page to the browser history, so swiping back/forward
// (or the browser's Back button) doesn't flick through tabs.
function goToTab(name) {
  if (name === currentTab()) return;
  history.replaceState(null, '', `#${name}`);
  showTab(name, true);
}

function currentTab() {
  const name = location.hash.slice(1);
  return TABS.includes(name) ? name : 'home';
}

function showTab(name, fromNavigation) {
  for (const tab of TABS) {
    const button = document.getElementById(`tab-${tab}`);
    const panel = document.getElementById(`panel-${tab}`);
    const active = tab === name;
    const wasHidden = panel.hidden;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    panel.hidden = !active;
    if (active && wasHidden) playEntrance(panel);
  }
  if (placeTabGlider) placeTabGlider(fromNavigation);
  document.title = `${TAB_TITLES[name]} – ADHDiploma`;
  if (fromNavigation) window.scrollTo(0, 0);

  // You finished Today's Work from the Assignments tab: the bar flashes when you come back.
  if (name === 'home' && barFlashPending) {
    barFlashPending = false;
    if (todaysWorkAllDone()) setTimeout(flashBar, 350);
  }
}

// The panel's blocks rise into place one after another (see .is-entering in styles.css).
function playEntrance(panel) {
  if (reduceMotion()) return;
  panel.classList.remove('is-entering');
  void panel.offsetWidth;              // forget the last run so the animation can play again
  panel.classList.add('is-entering');
  clearTimeout(panel._enterTimer);
  panel._enterTimer = setTimeout(() => panel.classList.remove('is-entering'), 800);
}

/* =====================================================================
   Settings tab: add to home screen, theme, lock
   ===================================================================== */

function setupSettings() {
  const panel = document.getElementById('panel-settings');
  const theme = document.documentElement.dataset.theme || 'system';
  const themeNames = { system: 'System', light: 'Light', dark: 'Dark' };

  const themeOptions = Object.keys(themeNames).map(value => `
    <label>
      <input type="radio" name="theme" value="${value}"${value === theme ? ' checked' : ''}>
      <span>${themeNames[value]}</span>
    </label>`).join('');

  const motion = document.documentElement.dataset.motion || 'system';
  const motionNames = { system: 'System', on: 'On', off: 'Off' };
  const motionOptions = Object.keys(motionNames).map(value => `
    <label>
      <input type="radio" name="motion" value="${value}"${value === motion ? ' checked' : ''}>
      <span>${motionNames[value]}</span>
    </label>`).join('');

  const lockCard = !unlockedOnline ? '' : `
      <section class="card setting" aria-labelledby="set-lock-h">
        <div class="setting-text">
          <h2 id="set-lock-h">Lock</h2>
          <p>Closes ADHDiploma and forgets the password on this device, so it's needed again next time.
          Do this on any computer that isn't yours.</p>
        </div>
        <button class="button button-quiet" type="button" id="lock-button">Lock now</button>
      </section>`;

  panel.innerHTML = `
    <header class="page-head"><h1>Settings</h1></header>
    <div class="settings-list">
      <section class="card setting" aria-labelledby="set-home-h">
        <img class="setting-art" src="assets/logo.png" alt="" width="72" height="72">
        <div class="setting-text">
          <h2 id="set-home-h">Add to home screen</h2>
          <p id="install-status"></p>
        </div>
        <button class="button" type="button" id="install-button">Add to home screen</button>
        <div class="install-steps" id="install-steps" hidden></div>
      </section>

      <section class="card setting" aria-labelledby="set-theme-h">
        <div class="setting-text">
          <h2 id="set-theme-h">Theme</h2>
          <p>System matches your device's light or dark mode.</p>
        </div>
        <fieldset class="seg-control">
          <legend class="sr-only">Theme</legend>
          <div class="seg-options" id="theme-options">${themeOptions}</div>
        </fieldset>
      </section>

      <section class="card setting" aria-labelledby="set-motion-h">
        <div class="setting-text">
          <h2 id="set-motion-h">Animations</h2>
          <p id="motion-note"></p>
        </div>
        <fieldset class="seg-control">
          <legend class="sr-only">Animations</legend>
          <div class="seg-options" id="motion-options">${motionOptions}</div>
        </fieldset>
      </section>
      ${lockCard}
    </div>`;

  // The white thumb slides to the chosen option in both switches.
  const themeBox = panel.querySelector('#theme-options');
  const motionBox = panel.querySelector('#motion-options');
  const placeThemeThumb = makeGlider(themeBox, 'seg-thumb', () => themeBox.querySelector('input:checked')?.parentElement);
  const placeMotionThumb = makeGlider(motionBox, 'seg-thumb', () => motionBox.querySelector('input:checked')?.parentElement);

  // Theme: System / Light / Dark
  panel.querySelectorAll('input[name="theme"]').forEach(input => {
    input.addEventListener('change', () => {
      if (input.value === 'system') {
        delete document.documentElement.dataset.theme;
        storageRemove('dash.theme');
      } else {
        document.documentElement.dataset.theme = input.value;
        storageSet('dash.theme', input.value);
      }
      placeThemeThumb(true);
    });
  });

  // Animations: System / On / Off
  const motionNote = panel.querySelector('#motion-note');
  const describeMotion = () => {
    const choice = document.documentElement.dataset.motion || 'system';
    const systemReduces = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (choice === 'on') motionNote.textContent = 'Animations and confetti are on.';
    else if (choice === 'off') motionNote.textContent = 'Animations are off. Everything changes instantly.';
    else if (systemReduces) motionNote.textContent = 'Following this device, which is set to reduce motion, so animations are off. Choose On to see them.';
    else motionNote.textContent = 'Following this device’s motion setting. Animations are on.';
  };
  describeMotion();
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', describeMotion);

  panel.querySelectorAll('input[name="motion"]').forEach(input => {
    input.addEventListener('change', () => {
      if (input.value === 'system') {
        delete document.documentElement.dataset.motion;
        storageRemove('dash.motion');
      } else {
        document.documentElement.dataset.motion = input.value;
        storageSet('dash.motion', input.value);
      }
      describeMotion();
      placeMotionThumb(true);
    });
  });

  // Lock: forget the saved key on this device and lock again.
  const lockButton = document.getElementById('lock-button');
  if (lockButton) {
    lockButton.addEventListener('click', () => {
      storageRemove(KEY_STORAGE);
      location.reload();
    });
  }

  document.getElementById('install-button').addEventListener('click', () => {
    addToHomeScreen(document.getElementById('install-steps'));
  });
  updateInstallCard();
}

/* ---------- Add to home screen ----------
   Android (Chrome, Edge, Samsung): the browser hands us an "install" prompt
   (the beforeinstallprompt event) that the button can open directly.
   iPhone and iPad: Apple doesn't allow that, so the button shows the steps
   instead (Share -> Add to Home Screen).
   It only works on the online copy: a file you double-clicked can't be installed. */

let installPrompt = null;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();          // don't let the browser show its own banner; our button does it
  installPrompt = event;
  updateInstallCard();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  updateInstallCard('added');
  hideInstallHint();
});

// No zooming on phones. index.html's viewport tag handles Android, and styles.css stops
// double-tap zoom everywhere, but iPhones ignore the viewport tag for two-finger pinch,
// so block Safari's pinch gesture here. Only on touch screens, so desktop isn't affected.
if (navigator.maxTouchPoints > 0) {
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(name, event => event.preventDefault(), { passive: false });
  }
  // Two fingers moving on the page (a pinch that slipped past the gesture events): stop it.
  document.addEventListener('touchmove', event => {
    if (event.touches.length > 1) event.preventDefault();
  }, { passive: false });

  // iPhone home-screen apps still zoom on a double-tap, even with the settings above.
  // Two taps on (almost) the same spot within 350 ms: cancel the second one, so a
  // double-tap counts as one tap instead of zooming.
  let lastTap = { time: 0, x: 0, y: 0 };
  document.addEventListener('touchend', event => {
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    const now = Date.now();
    const sameSpot = Math.abs(touch.clientX - lastTap.x) < 40 && Math.abs(touch.clientY - lastTap.y) < 40;
    if (now - lastTap.time < 350 && sameSpot) event.preventDefault();
    lastTap = { time: now, x: touch.clientX, y: touch.clientY };
  }, { passive: false });
}

// The service worker (sw.js) is what makes the online copy installable and work offline.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* installing still works without it on most phones */ });
  });
}

function isIPhoneOrIPad() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);   // iPads say they're Macs
}

function installState() {
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) return 'installed';
  if (location.protocol === 'file:') return 'local';
  if (installPrompt) return 'prompt';
  if (isIPhoneOrIPad()) return 'ios';
  return 'manual';
}

function updateInstallCard(note) {
  const status = document.getElementById('install-status');
  const button = document.getElementById('install-button');
  if (!status) return;   // the Settings tab hasn't been drawn yet
  const state = installState();

  const messages = {
    installed: "ADHDiploma is on your home screen, and you're using the app version right now.",
    local: `This is the copy on your PC. To put ADHDiploma on your phone, open the online copy there:
            <a href="${esc(ONLINE_ADDRESS)}">${esc(ONLINE_ADDRESS.replace(/^https:\/\//, ''))}</a>`,
    prompt: 'Opens like an app, straight from your home screen, without the browser around it.',
    ios: 'Opens like an app, straight from your home screen, without the browser around it.',
    manual: 'Opens like an app, straight from your home screen, without the browser around it.',
  };
  status.innerHTML = note === 'added'
    ? 'Added. Look for ADHDiploma on your home screen.'
    : messages[state];
  button.hidden = state === 'installed' || state === 'local' || note === 'added';
}

// Android, and Chrome/Edge on a computer: opens the browser's own "Install" box (one tap).
// iPhone/iPad: Apple doesn't let websites do that, so show the Share steps instead.
async function addToHomeScreen(steps) {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;            // each prompt can only be used once
    prompt.prompt();
    const choice = await prompt.userChoice;
    updateInstallCard(choice.outcome === 'accepted' ? 'added' : undefined);
    if (choice.outcome === 'accepted') hideInstallHint();
    return;
  }
  if (steps) {
    steps.innerHTML = installStepsHTML();
    steps.hidden = false;
  }
}

function installStepsHTML() {
  const shareIcon = '<svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  return isIPhoneOrIPad()
    ? `${reduceMotion() ? '' : iosInstallDemoHTML()}
       <ol>
         <li>Tap the <strong>Share</strong> button ${shareIcon}. On iOS 26 Safari, press and hold the
             address bar (the website name in the middle of the bottom bar), then tap <strong>Share</strong>.</li>
         <li>Tap <strong>Add to Home Screen</strong> (you may need to tap <strong>More</strong> or scroll down).</li>
         <li>Tap <strong>Add</strong>.</li>
       </ol>`
    : `<ol>
         <li>Open your browser's menu (<strong>&#8942;</strong> or <strong>&#8943;</strong>).</li>
         <li>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>
         <li>Confirm with <strong>Add</strong> or <strong>Install</strong>.</li>
       </ol>
       <p class="muted">On a computer, look for the install icon at the right end of the address bar.</p>`;
}

// A little looping cartoon of iOS 26 Safari: hold the address bar, tap Share,
// tap Add to Home Screen. Pure HTML + CSS (see .ios-demo in styles.css).
// It's a sketch of the steps, not a screenshot, so screen readers skip it.
function iosInstallDemoHTML() {
  const shareIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  const addIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  return `
    <div class="ios-demo" aria-hidden="true">
      <div class="ios-demo-screen">
        <div class="ios-demo-menu">
          <span class="ios-demo-row ios-demo-blank"></span>
          <span class="ios-demo-row ios-demo-share">${shareIcon}Share</span>
        </div>
        <div class="ios-demo-sheet">
          <span class="ios-demo-row ios-demo-blank"></span>
          <span class="ios-demo-row ios-demo-blank"></span>
          <span class="ios-demo-row ios-demo-add">${addIcon}Add to Home Screen</span>
          <span class="ios-demo-row ios-demo-blank"></span>
        </div>
        <div class="ios-demo-bar">
          <span class="ios-demo-back">&#8249;</span>
          <span class="ios-demo-url">github.io</span>
          <span class="ios-demo-more">&#8943;</span>
        </div>
        <span class="ios-demo-ring"></span>
        <span class="ios-demo-finger"></span>
      </div>
      <p class="ios-demo-caption">
        <span>Hold the address bar</span><span>Tap Share</span><span>Tap Add to Home Screen</span>
      </p>
    </div>`;
}

/* ---------- The "put it on your home screen" card on Home ----------
   Shows on phones and tablets until you add the app or tap "Not now".
   (Settings > Add to home screen always works too.) */

const INSTALL_HINT_KEY = 'dash.installHint';
let installHintSteps = false;        // keep the steps open when Home redraws every minute

function shouldShowInstallHint() {
  const state = installState();
  return (state === 'prompt' || state === 'ios' || state === 'manual')
    && window.matchMedia('(pointer: coarse)').matches       // touch screens only
    && storageGet(INSTALL_HINT_KEY) !== 'dismissed';
}

function installHintHTML() {
  if (!shouldShowInstallHint()) return '';
  return `
    <section class="card install-hint" aria-labelledby="hint-h">
      <img class="install-hint-art" src="assets/logo.png" alt="" width="56" height="56" draggable="false">
      <div class="install-hint-text">
        <h2 id="hint-h">Put ADHDiploma on your home screen</h2>
        <p>It opens full screen like a real app, without the browser around it.
        You can also do this anytime in Settings.</p>
      </div>
      <div class="install-hint-actions">
        <button class="button" type="button" data-install>Add to home screen</button>
        <button class="button button-quiet" type="button" data-install-later>Not now</button>
      </div>
      <div class="install-steps" data-install-steps${installHintSteps ? '' : ' hidden'}>${installHintSteps ? installStepsHTML() : ''}</div>
    </section>`;
}

function setupInstallHint() {
  document.getElementById('panel-home').addEventListener('click', e => {
    if (e.target.closest('[data-install]')) {
      const steps = document.querySelector('#panel-home [data-install-steps]');
      if (!installPrompt) installHintSteps = true;
      addToHomeScreen(steps);
    } else if (e.target.closest('[data-install-later]')) {
      hideInstallHint();
    }
  });
}

// Never show the card again on this device, and fold it away.
function hideInstallHint() {
  storageSet(INSTALL_HINT_KEY, 'dismissed');
  installHintSteps = false;
  const card = document.querySelector('#panel-home .install-hint');
  if (!card) return;
  if (reduceMotion()) { card.remove(); return; }
  card.style.overflow = 'hidden';
  card.animate(
    [{ opacity: 1, height: `${card.offsetHeight}px` },
     { opacity: 0, height: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px' }],
    { duration: 320, easing: 'cubic-bezier(.4, 0, .2, 1)' }
  ).finished.then(() => card.remove(), () => card.remove());
}

/* =====================================================================
   Password lock (only used by the online copy)
   ---------------------------------------------------------------------
   publish/publish.ps1 puts an encrypted copy of your data online
   (data/data.enc.js). It's locked with your password like this:
     key = PBKDF2-SHA256(password, salt, 600,000 rounds)  -> 64 bytes
       first 32 bytes: AES-256-CBC key  (scrambles the data)
       last 32 bytes:  HMAC-SHA256 key  (spots a wrong password or tampering)
   The 600,000 rounds make each password guess slow, so a long password
   is very hard to crack. Everything happens in your browser; the password
   is never sent anywhere.
   ===================================================================== */

const KEY_STORAGE = 'adhd.key';   // where "Remember on this device" keeps the key (never the password)
let unlockedOnline = false;

async function unlock(onReady) {
  const enc = window.DASHBOARD_ENCRYPTED;

  const finish = data => {
    window.DASHBOARD_DATA = data;
    unlockedOnline = true;
    document.body.classList.remove('is-locked');
    document.getElementById('lock').hidden = true;
    onReady();
  };

  const hasCrypto = !!(window.crypto && window.crypto.subtle);

  // 1. Remembered on this device? Try the saved key first.
  const saved = readSavedKey();
  if (hasCrypto && saved && saved.salt === enc.salt) {
    let data = null;
    try { data = await decryptData(enc, saved.key); } catch (e) { /* re-encrypted with a new password */ }
    if (data) { finish(data); return; }
  }
  storageRemove(KEY_STORAGE);

  // 2. Ask for the password.
  const lock = document.getElementById('lock');
  const form = document.getElementById('lock-form');
  const input = document.getElementById('lock-password');
  const remember = document.getElementById('lock-remember');
  const button = document.getElementById('lock-submit');
  const error = document.getElementById('lock-error');

  document.body.classList.add('is-locked');
  lock.hidden = false;
  input.focus();

  if (!hasCrypto) {
    error.textContent = "This browser can't unlock ADHDiploma. Open the https:// address in an up-to-date browser.";
    button.disabled = true;
    return;
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    error.textContent = '';
    button.disabled = true;
    button.textContent = 'Unlocking…';

    let keyBytes = null;
    let data = null;
    try {
      keyBytes = await deriveKey(input.value, enc);
      data = await decryptData(enc, keyBytes);
    } catch (err) {
      data = null;
    }

    button.disabled = false;
    button.textContent = 'Unlock';
    if (!data) {
      error.textContent = "That password didn't work. Check it and try again.";
      input.select();
      return;
    }
    if (remember.checked) {
      storageSet(KEY_STORAGE, JSON.stringify({ salt: enc.salt, key: bytesToBase64(keyBytes) }));
    }
    input.value = '';
    finish(data);
  });
}

// Password -> 64 key bytes (the slow part, on purpose)
async function deriveKey(password, enc) {
  if (enc.v !== 1 || enc.kdf !== 'PBKDF2-SHA256') throw new Error('Unknown encryption format');
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: base64ToBytes(enc.salt), iterations: enc.iterations, hash: 'SHA-256' },
    base, 512);
  return new Uint8Array(bits);
}

// 64 key bytes -> your data. Throws if the key is wrong.
async function decryptData(enc, keyBytes) {
  const aesKey = await crypto.subtle.importKey('raw', keyBytes.slice(0, 32), 'AES-CBC', false, ['decrypt']);
  const macKey = await crypto.subtle.importKey('raw', keyBytes.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);

  const iv = base64ToBytes(enc.iv);
  const cipher = base64ToBytes(enc.data);
  const signed = new Uint8Array(iv.length + cipher.length);   // the fingerprint covers iv + data
  signed.set(iv);
  signed.set(cipher, iv.length);

  const ok = await crypto.subtle.verify('HMAC', macKey, base64ToBytes(enc.mac), signed);
  if (!ok) throw new Error('Wrong password');

  const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, cipher);
  return JSON.parse(new TextDecoder().decode(plain));
}

function readSavedKey() {
  try {
    const saved = JSON.parse(storageGet(KEY_STORAGE) || 'null');
    return saved && saved.salt && saved.key ? { salt: saved.salt, key: base64ToBytes(saved.key) } : null;
  } catch (e) {
    return null;
  }
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/* ---------- Go! ---------- */
loadData(start);
