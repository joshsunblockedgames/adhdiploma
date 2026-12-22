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
const SPLIT_OVER_MINUTES = 120;    // anything longer than this is split into a part for each day...
const LONGEST_PART_MINUTES = 90;   // ...starting early enough to keep the parts about this long at most
const SHORTEST_PART_MINUTES = 30;  // on a full day a part can be shorter, but not shorter than this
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

// Who is looking at the page. The parent pages (parent.js) swap this for
// { role: 'parent', canEdit: false, name, hasTicks }, and the same drawing code below then
// leaves out everything that changes something.
//   name      the student's name, for the wording
//   hasTicks  true once your ticks have arrived through sync.js
const STUDENT_VIEWER = { role: 'student', canEdit: true };
let viewer = STUDENT_VIEWER;

const TABS = ['home', 'grades', 'courses', 'assignments', 'email', 'settings'];
const TAB_TITLES = { home: 'Home', grades: 'Grades', courses: 'Course info', assignments: 'Assignments', email: 'Email', settings: 'Settings' };
const TYPE_NAMES = {
  assignment: 'Assignment', quiz: 'Quiz', lab: 'Lab', discussion: 'Discussion',
  project: 'Project', test: 'Test', reading: 'Reading', other: 'Other',
};

/* =====================================================================
   Start-up
   ===================================================================== */

// Find the data: encrypted (online copy), plain (this PC), or fake (no refresh yet).
function loadData(onReady) {
  if (window.DASHBOARD_ENCRYPTED) { unlock(onReady); return; }

  // On your PC, some small files sit next to the data: what Mom and Dad see (from
  // parent-options.bat), the locked sync keys (from publish.bat), and your emails (from
  // refresh\check-email.bat). Any of them can be missing. The page works without them.
  const files = ['data/parents.js', 'data/sync.js', 'data/emails.js'];

  // data/data.js didn't load (no refresh has run yet)? Load the fake data instead.
  if (!window.DASHBOARD_DATA) files.push('data/mock-data.js');
  loadScripts(files, onReady);   // start() shows a message if there's still no data
}

// Load some .js files, then carry on. A missing file is skipped.
function loadScripts(files, onReady) {
  let waiting = files.length;
  const oneDone = () => { waiting -= 1; if (waiting === 0) onReady(); };
  for (const file of files) {
    const script = document.createElement('script');
    script.src = file;
    script.onload = oneDone;
    script.onerror = oneDone;
    document.head.appendChild(script);
  }
}

function start() {
  matchBrowserColor();
  for (const change of ['(prefers-color-scheme: dark)', '(max-width: 699px)']) {
    window.matchMedia(change).addEventListener?.('change', matchBrowserColor);
  }
  setupTabs();
  setupSettings();

  if (!window.DASHBOARD_DATA) { showNoData(); return; }

  // Your emails are in a file of their own on your PC. The online copy has them inside.
  if (window.DASHBOARD_EMAILS) window.DASHBOARD_DATA.email = window.DASHBOARD_EMAILS;

  const data = normalizeData(window.DASHBOARD_DATA);
  useData(data, data.parentLogin ? new Set() : loadDoneSet());   // a parent never gets your ticks

  setupAssignmentsPanel();
  setupDoneCheckboxes();
  setupLoadBarHover();
  setupInstallHint();
  setupEstimateTips();
  setupInstructions();             // instructions.js: the "Instructions" button on every assignment
  setupCalculators();              // calculator.js: "What do I need?" inside each course
  setupSync();                     // sync.js: shares ticks between devices, if it's set up
  setupReminders();                // reminders.js: notifications on your phone
  setupParentView();               // parent.js: the parent pages and the "Who can see this" card
  if (signedInParent) startParentView();
  else renderAll();

  // Keep "overdue", "today" and "Now" correct if the page stays open all day.
  setInterval(renderTimeSensitive, 60 * 1000);

  // Coming back to the tab after a while? Reload to pick up the morning's new data.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - pageOpenedAt > 30 * 60 * 1000) location.reload();
    else renderTimeSensitive();
  });
}

// Point the whole page at one student's data and their done marks.
function useData(data, done) {
  DATA = data;
  doneSet = done;
  TZ = data.meta.timezone || DEFAULT_TIMEZONE;
  formatterCache.clear();          // the saved date formatters remember the old time zone
  coursesById = new Map(data.courses.map(c => [c.id, c]));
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

  // Which parts this copy holds. publish.ps1 leaves out whatever you hide from a parent,
  // so a missing part means "don't draw that card". canSee() checks this list.
  d.parts = {
    grades: !!raw.grades,
    schedule: d.courses.some(c => 'schedule' in c),
    announcements: d.courses.some(c => 'announcements' in c),
  };
  return d;
}

// Can the person looking at the page see this part? You always can.
function canSee(part) { return viewer.canEdit || DATA.parts[part]; }

function renderAll() {
  renderBanners();
  renderHome();
  renderGrades();
  renderCourses();
  renderAssignmentsTable();
  renderEmail();                   // email.js
}

// Re-draw the parts that depend on the clock, unless you're in the middle of using them.
function renderTimeSensitive() {
  renderBanners();
  if (onParentPage()) {            // parent.js: the student card, the overview, or a parent's settings
    if (!panelHasFocus('panel-students')) renderStudentsPage();
    return;
  }
  if (!panelHasFocus('panel-home')) renderHome();
  if (!panelHasFocus('panel-assignments')) renderAssignmentsTable();
  if (!panelHasFocus('panel-email')) renderEmail();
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
  // A date with no time ("2026-09-30") means midnight in London, which is still the
  // evening before in Toronto. Use the middle of the day so it stays on the right date.
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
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

/* ---------- Big assignments: a part for each day ----------
   Longer than SPLIT_OVER_MINUTES? Then Today's work shows a part of it on each of the days
   before it's due. Nothing is planned ahead: every day it's worked out again as
     what's left / days left
   so if you skip a day, the days after it get a bit more.

   Ticking off a part saves an id like "part|20808|75|a12" with your other ticks: the number
   of the day, how many minutes, and which assignment. */

function partId(a, day, minutes) { return `part|${day}|${minutes}|${a.id}`; }

// The parts you've finished of one assignment: day number -> minutes
function finishedParts(a) {
  const parts = new Map();
  for (const id of doneSet) {
    const [kind, day, minutes, ...assignment] = id.split('|');
    if (kind !== 'part' || assignment.join('|') !== a.id) continue;
    parts.set(+day, Math.max(+minutes, parts.get(+day) || 0));     // one part a day, even if two devices ticked it
  }
  return parts;
}

function finishedMinutes(a) { return [...finishedParts(a).values()].reduce((sum, m) => sum + m, 0); }

// The estimate, minus the parts you've finished
function minutesLeft(a) {
  const finished = finishedMinutes(a);
  if (!finished || !minutesOf(a)) return minutesOf(a);
  return Math.max(minutesOf(a) - finished, 15);    // the estimate can shrink later, but handing it in still takes a bit
}

// How many days there are to work on it, counting today. If it's due in the morning, the
// day it's due doesn't count.
function workDaysLeft(a, now) {
  const due = toDate(a.dueAt);
  return daysFromToday(due, now) + (+zonedParts(due).hour < 12 ? 0 : 1);
}

// Is this a big one whose parts have started?
function isSplitNow(a, now) {
  const due = toDate(a.dueAt);
  if (minutesOf(a) <= SPLIT_OVER_MINUTES || due < now || daysFromToday(due, now) === 0) return false;
  const days = Math.max(LOOKAHEAD_DAYS + 1, Math.ceil(minutesOf(a) / LONGEST_PART_MINUTES));
  return workDaysLeft(a, now) <= days;
}

// What to do today for one assignment: { minutes, part, lastDay }.
// part is null if today's work is all that's left. Otherwise it's { id, number, of, done }.
function planToday(a, now) {
  const everything = { minutes: minutesLeft(a), part: null, lastDay: false };
  if (!isSplitNow(a, now)) return everything;

  const today = dayIndex(now);
  const finished = finishedParts(a);
  const daysLeft = workDaysLeft(a, now);
  const number = [...finished.keys()].filter(day => day < today).length + 1;
  const of = number + daysLeft - 1;

  if (finished.has(today)) {
    const minutes = finished.get(today);
    return { minutes, part: { id: partId(a, today, minutes), number, of, done: true }, lastDay: false };
  }
  const minutes = Math.ceil(minutesLeft(a) / daysLeft / 5) * 5;    // rounded up to 5 minutes
  if (minutes >= minutesLeft(a)) return { ...everything, lastDay: daysLeft === 1 };
  return { minutes, part: { id: partId(a, today, minutes), number, of, done: false }, lastDay: false };
}

function courseOf(a) {
  return coursesById.get(a.courseId) || { code: 'Unknown course', name: null, color: null };
}

// Parents see softer words for late work. Nothing here proves whether it was handed in,
// so the page must not tell them "overdue" or "missing". With syncing on they get your
// ticks too (viewer.hasTicks), so it can say a little more.
function lateLabel() {
  if (viewer.canEdit) return 'Overdue';
  return viewer.hasTicks ? 'Past due, not marked done' : 'Past due, may be done';
}

// The status shown in tables: { key, label }
function statusInfo(a, now) {
  if (a.status === 'graded') return { key: 'done', label: 'Graded' };
  if (a.status === 'submitted') return { key: 'done', label: 'Submitted' };
  if (doneSet.has(a.id)) return { key: 'done', label: 'Marked done' };
  const due = toDate(a.dueAt);
  if (due && due < now) return { key: 'overdue', label: lateLabel() };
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
// Today's work passes its plan (from planToday), so the chip shows today's part.
function estimateHTML(a, plan) {
  const e = a.estimate;
  if (!e || !isNum(e.minutes)) return '<span class="est est-none">No estimate</span>';

  const range = isNum(e.low) && isNum(e.high) && e.low !== e.high
    ? `${formatMinutes(e.low)} to ${formatMinutes(e.high)}`
    : formatMinutes(e.minutes);
  const isOwn = e.source === 'override';
  const who = isOwn
    ? (viewer.canEdit ? 'Your own estimate' : `${esc(viewer.name)}’s own estimate`)
    : `Estimate, ${esc(e.confidence || 'unknown')} confidence`;
  // The reason on your own estimates can hold a note you wrote to yourself, so parents don't get it.
  const showReason = e.reason && (viewer.canEdit || !isOwn);
  const finished = isDone(a) ? 0 : finishedMinutes(a);
  const minutes = plan ? plan.minutes : finished ? minutesLeft(a) : e.minutes;

  return `<span class="est" tabindex="0">~${formatMinutes(minutes)}<span class="tip">`
    + (plan?.part ? `<span>Today’s part of about ${formatMinutes(e.minutes)}.</span>` : '')
    + (finished ? `<span>${formatMinutes(finished)} of about ${formatMinutes(e.minutes)} is done.</span>` : '')
    + `<span>${who}: ${range}.</span>`
    + (showReason ? `<span>${esc(e.reason)}</span>` : '')
    + (viewer.canEdit ? `<span class="tip-id">Id for overrides.json: ${esc(a.id)}</span>` : '')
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
  const out = parentBarsHTML();    // parent.js: "Preview..." and "Read-only" (empty on your own dashboard)

  if (meta.source === 'mock') {
    out.push(`
      <div class="banner banner-mock" role="status">
        <strong>Mock data.</strong>
        <span>Everything here is made up${DATA.email && !DATA.email.madeUp ? ', except your emails' : ''}.</span>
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
        <span>${viewer.canEdit ? `${error}To try again, double-click <code>refresh\\refresh.bat</code>.` : 'Newer changes may be missing.'}</span>
      </div>`);
  }

  // Warnings are about files on your PC, so only you see them.
  for (const warning of (viewer.canEdit && Array.isArray(meta.warnings) ? meta.warnings : [])) {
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
                 OR a big one whose daily parts have started
    sort: overdue first, then due date (soonest first), then weight (heaviest first)
    always show: everything overdue + everything due today
    then add the rest in order while the total stays within DAILY_BUDGET_MINUTES.
    A part of something big can be shorter to fit. The days after it take over what's left.

  Gives back { items, total, more }. Each item is { a, minutes, part, done, tickId }:
  the assignment, today's minutes, which part it is (or null), and the id its checkbox saves.
  bot/logic.js follows the same rules, so change both (bot/test.js compares them).
*/
function computeTodaysWork(now) {
  const candidates = DATA.assignments.filter(a => {
    const due = toDate(a.dueAt);
    if (!due) return false;
    // Ticked this session? Keep it in the list (struck through) so it can be unticked.
    if (isDone(a) && !(viewer.canEdit && sessionChecked.has(a.id))) return false;
    return due < now || daysFromToday(due, now) <= LOOKAHEAD_DAYS || isSplitNow(a, now);
  });

  candidates.sort((a, b) => {
    const aOver = toDate(a.dueAt) < now;
    const bOver = toDate(b.dueAt) < now;
    if (aOver !== bOver) return aOver ? -1 : 1;
    const byDue = compareByDue(a, b);
    if (byDue !== 0) return byDue;
    return (b.weight ?? 0) - (a.weight ?? 0);
  });

  const plans = candidates.map(a => ({ a, ...planToday(a, now) }));
  const add = (sum, plan) => sum + plan.minutes;

  // A part you finished today stays in the list, so you can untick it. It's still part of today's hours.
  const always = plans.filter(({ a, part, lastDay }) => {
    const due = toDate(a.dueAt);
    return due < now || daysFromToday(due, now) === 0 || lastDay || part?.done;
  });
  const rest = plans.filter(plan => !always.includes(plan));

  const picked = [...always];
  let i = 0;
  for (; i < rest.length; i++) {
    const plan = rest[i];
    const room = DAILY_BUDGET_MINUTES - picked.reduce(add, 0);
    if (plan.minutes > room) {
      const shorter = Math.floor(room / 5) * 5;
      if (plan.part && shorter >= SHORTEST_PART_MINUTES) {
        plan.minutes = shorter;
        plan.part.id = partId(plan.a, dayIndex(now), shorter);
      } else if (picked.length) {
        break;                       // stop at the first one that doesn't fit, but never leave the list empty
      }
    }
    picked.push(plan);
  }

  const items = plans.filter(plan => picked.includes(plan))      // back in the sorted order
    .map(plan => ({
      ...plan,
      done: isDone(plan.a) || !!plan.part?.done,
      tickId: plan.part && !isDone(plan.a) ? plan.part.id : plan.a.id,
    }))
    .filter(item => viewer.canEdit || !item.done);               // finished work isn't in a parent's list
  return { items, total: items.reduce(add, 0), more: rest.slice(i) };
}

function renderHome() {
  const now = new Date();
  const work = computeTodaysWork(now);
  const panel = document.getElementById('panel-home');

  panel.innerHTML = `
    ${homeHeaderHTML(now)}
    ${viewer.canEdit ? installHintHTML() : ''}
    ${statsHTML(now)}
    <div class="home-grid">
      ${todaysWorkHTML(work, now)}
      <div class="home-side">
        ${canSee('schedule') ? classesHTML(now) : ''}
        ${importantEmailHTML(now)}
        ${comingUpHTML(work, now)}
      </div>
      ${canSee('announcements') ? announcementsHTML(now) : ''}
    </div>`;

  firstHomeRender = false;
}

function homeHeaderHTML(now) {
  const hour = +zonedParts(now).hour;
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const name = DATA.student.firstName || 'there';
  const title = viewer.canEdit ? `${hello}, ${esc(name)}` : 'Home';
  const today = fmt({ weekday: 'long', month: 'long', day: 'numeric' }).format(now);

  return `
    <header class="page-head">
      <h1>${title}</h1>
      <p class="page-sub"><span>${today}</span><span>${updatedText(now)}</span></p>
    </header>`;
}

// "Updated 6:02 AM", or with the date if it wasn't today
function updatedText(now) {
  const updated = toDate(DATA.meta.lastSuccessfulRefresh) || toDate(DATA.meta.generatedAt);
  return updated ? `Updated ${shortWhen(updated, now)}` : 'Not updated yet';
}

// "6:02 AM" if it was today, otherwise "Dec 18, 6:02 AM"
function shortWhen(date, now) {
  return daysFromToday(date, now) === 0 ? formatClock(date) : `${monthDay(date)}, ${formatClock(date)}`;
}

// Everything that still needs doing, sorted into overdue / due today / due in the next
// 7 days (which includes today). The parent pages use it too, so the counts always match.
function openWork(now) {
  const open = DATA.assignments.filter(a => !isDone(a) && toDate(a.dueAt)).sort(compareByDue);
  const due = a => toDate(a.dueAt);
  return {
    overdue: open.filter(a => due(a) < now),
    dueToday: open.filter(a => due(a) >= now && daysFromToday(due(a), now) === 0),
    thisWeek: open.filter(a => due(a) >= now && daysFromToday(due(a), now) < COMING_UP_DAYS),
    upcoming: open.filter(a => due(a) >= now),
  };
}

function statsHTML(now) {
  const { overdue, dueToday, thisWeek } = openWork(now);
  const weekMinutes = [...overdue, ...thisWeek].reduce((sum, a) => sum + minutesLeft(a), 0);
  const weekTime = !weekMinutes ? '0h' : `~${weekMinutes < 60 ? formatMinutes(weekMinutes) : `${Math.round(weekMinutes / 60)}h`}`;

  return `
    <ul class="stats" aria-label="At a glance">
      <li><strong>${dueToday.length}</strong> due today</li>
      <li class="${overdue.length ? 'is-alert' : ''}"><strong>${overdue.length}</strong> ${lateLabel().toLowerCase()}</li>
      <li><strong>${thisWeek.length}</strong> due in the next 7 days</li>
      <li><strong>${weekTime}</strong> estimated this week</li>
    </ul>`;
}

function todaysWorkHTML(work, now) {
  const { items, total, more } = work;
  const budget = DAILY_BUDGET_MINUTES;
  const left = items.filter(item => !item.done).reduce((sum, item) => sum + item.minutes, 0);

  // The bar's full width is the budget. If you're over it, the full width is the total,
  // with a mark where the budget ends.
  const scale = Math.max(total, budget);
  const over = total - budget;
  const budgetText = `${viewer.canEdit ? 'your' : 'a'} ${formatMinutes(budget)} daily budget`;

  const segments = items.map(({ a, minutes, done, tickId }, i) => {
    const course = courseOf(a);
    return `<span class="seg${done ? ' is-done' : ''}" data-id="${esc(tickId)}"
      style="--m:${Math.max(minutes, 1)};--c:${safeColor(course.color)};--i:${i}"
      title="${esc(course.code)}: ${esc(a.title)} (~${formatMinutes(minutes)})"></span>`;
  }).join('');

  const rows = items.map(item => workRowHTML(item, now)).join('');

  // An empty list can also mean that today's part of something is done (parents don't see finished parts).
  const dueSoon = openWork(now).upcoming.some(a => daysFromToday(toDate(a.dueAt), now) <= LOOKAHEAD_DAYS);
  const heading = '<h2 id="work-h">Today’s work</h2>';
  if (!items.length) {
    return `
    <section class="card work-card" aria-labelledby="work-h">
      ${heading}
      <p class="empty">${dueSoon ? 'Nothing left to do today.' : `Nothing due in the next ${LOOKAHEAD_DAYS} days.`}
        <a href="#assignments">See all assignments</a></p>
    </section>`;
  }

  let leftText = '';
  if (left === 0) leftText = '<span class="all-done">All done for today \u{1F389}</span>';
  else if (left !== total) leftText = `<span>~${formatMinutes(left)} still to do</span>`;
  const moreLink = more.length ? `<a class="card-link" href="#assignments">+${more.length} more coming up</a>` : '';

  return `
    <section class="card work-card" aria-labelledby="work-h">
      <div class="card-head">
        ${heading}
        <p class="load-figure"><strong class="load-total">~${formatMinutes(total)}</strong> estimated,
          ${over > 0 ? `<span class="load-over">${formatMinutes(over)} over</span>` : 'of'} ${budgetText}</p>
      </div>
      <div class="load-bar${over > 0 ? ' is-over' : ''}" role="img"
           aria-label="About ${formatMinutes(total)} of estimated work, against a ${formatMinutes(budget)} daily budget">
        <div class="load-fill${firstHomeRender ? ' animate' : ''}" style="width:${(total / scale) * 100}%">${segments}</div>
        ${over > 0 ? `<span class="load-budget" style="left:${(budget / scale) * 100}%"><span>${formatMinutes(budget)} budget</span></span>` : ''}
      </div>
      <ul class="work-list">${rows}</ul>
      ${leftText || moreLink ? `<footer class="work-foot">${leftText}${moreLink}</footer>` : ''}
    </section>`;
}

// item comes from computeTodaysWork
function workRowHTML(item, now) {
  const { a, part, done, tickId } = item;
  const { bar, box } = instructionsHTML(a, 'home');          // instructions.js
  const due = toDate(a.dueAt);
  const course = courseOf(a);
  const isPart = part && !isDone(a);

  let tag = '';
  let when = friendlyDue(due, now);
  if (isPart) tag = `<span class="tag tag-part">Part ${part.number} of ${part.of}${part.done ? ' done' : ''}</span>`;
  else if (!done && due < now) tag = `<span class="tag tag-overdue">${lateLabel()}</span>`;
  else if (!done && daysFromToday(due, now) === 0) {
    tag = '<span class="tag tag-today">Due today</span>';
    when = formatClock(due);                                 // the tag says "today" already
  }

  // Something big: say how much there is in total, and let you finish it early.
  const partInfo = isPart ? `<span>~${formatMinutes(minutesLeft(a))} left in total</span>` : '';
  const finish = isPart && viewer.canEdit
    ? `<button type="button" class="link-button" data-finish-id="${esc(a.id)}">Mark all of it done</button>`
    : '';

  // Read-only: no checkbox at all (finished work already isn't in a parent's list).
  const checkbox = viewer.canEdit
    ? `<input type="checkbox" class="done-box" data-done-id="${esc(tickId)}" ${done ? 'checked' : ''}
             aria-label="Done: ${isPart ? 'today’s part of ' : ''}${esc(a.title)}">`
    : '';

  return `
    <li class="work-row${done ? ' is-done' : ''}${viewer.canEdit ? '' : ' is-readonly'}" data-id="${esc(tickId)}">
      ${checkbox}
      <div>
        <div class="work-title">${titleHTML(a)}</div>
        <div class="work-meta">${courseTagHTML(course)}<span class="due">${isPart ? 'Due ' : ''}${when}</span>${partInfo}${bar}${finish}</div>
      </div>
      ${tag || '<span></span>'}
      ${estimateHTML(a, item)}
      ${box}
    </li>`;
}

// Every class on a weekday ("Mon", "Tue"...), earliest first
function classesOn(weekday) {
  const classes = [];
  for (const course of DATA.courses) {
    for (const meeting of (course.schedule || [])) {
      if (normalizeDay(meeting.day) === weekday) classes.push({ course, ...meeting });
    }
  }
  return classes.sort((a, b) => (a.start || '').localeCompare(b.start || ''));
}

function classesHTML(now) {
  const nowTime = nowHHMM(now);
  const classes = classesOn(weekdayShort(now));

  const body = classes.length
    ? `<ol class="class-list">${classes.map(c => {
        const isNow = c.start && c.end && c.start <= nowTime && nowTime < c.end;
        const isPast = c.end && c.end <= nowTime;
        return `
          <li class="class-row${isPast ? ' is-past' : ''}">
            <span class="class-time">${isPast ? '<span class="sr-only">Over: </span>' : ''}${timeRange(c.start, c.end)}</span>
            <div>
              ${courseTagHTML(c.course)}
              <div class="class-where">${esc(c.type || 'Class')}, ${c.location ? esc(c.location) : 'room not available'}</div>
            </div>
            ${isNow ? '<span class="tag tag-now">Now</span>' : ''}
          </li>`;
      }).join('')}</ol>`
    : '<p class="empty">No classes today.</p>';

  return `<section class="card" aria-labelledby="classes-h"><h2 id="classes-h">Today’s classes</h2>${body}</section>`;
}

// "monday", "Mon", "MON" -> "Mon"
function normalizeDay(day) {
  const s = String(day || '').trim().slice(0, 3).toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function comingUpHTML(work, now) {
  const onToday = new Set(work.items.map(item => item.a.id));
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

  return `
    <section class="card" aria-labelledby="coming-h">
      <div class="card-head"><h2 id="coming-h">Coming up</h2><a class="card-link" href="#assignments">All assignments</a></div>
      ${body}
    </section>`;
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
    if (box) changeDone(box, box.dataset.doneId, box.checked);
  });
  // "Mark all of it done", next to a part of something big
  document.addEventListener('click', e => {
    const button = e.target.closest('[data-finish-id]');
    if (button) changeDone(button, button.dataset.finishId, true);
  });

  // `from` is the checkbox or button you used
  const changeDone = (from, id, ticked) => {
    if (!viewer.canEdit) return;
    const wasAllDone = todaysWorkAllDone();

    if (ticked) {
      doneSet.add(id);
      sessionChecked.add(id);
    } else {
      doneSet.delete(id);
    }
    saveDoneSet();
    tickChanged(id, ticked);         // sync.js: send it to your other devices

    const panelId = from.closest('[role="tabpanel"]').id;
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
    const row = from.closest('tr');
    if (inTable && row && filters.status !== 'all' && !reduceMotion()) {
      row.classList.add('is-leaving');
      setTimeout(redraw, 240);
    } else {
      redraw();
    }
  };
}

// Is every item in Today's Work ticked off? (False when there's nothing in it.)
function todaysWorkAllDone() {
  if (!DATA) return false;
  const { items } = computeTodaysWork(new Date());
  return items.length > 0 && items.every(item => item.done);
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

// One sheet, like a transcript: a row for every course, with the grade on the left and the marks on the right.
function renderGrades() {
  const panel = document.getElementById('panel-grades');
  const grades = DATA.grades;
  const title = '<h1>Grades</h1>';

  if (grades.source === 'none' || !grades.courses.length) {
    panel.innerHTML = `<header class="page-head">${title}</header>`
      + (viewer.canEdit ? gradesEmptyHTML() : '<p class="empty">No grades yet.</p>');
    return;
  }

  // Where the grades came from. If it's the same for all of them, the top of the page says it once.
  const sourceOf = g => ((g.source || grades.source) === 'chat2l' ? 'From DC Connect' : 'Typed in by you');
  const sources = new Set(grades.courses.map(sourceOf));
  const sayOnce = viewer.canEdit && sources.size === 1;

  const rows = grades.courses.map(g => {
    const course = courseOfGrade(g);
    const result = gradePercent(g);
    const items = Array.isArray(g.items) ? g.items : [];

    const notes = [];
    if (result) {
      notes.push(result.calculated ? `Worked out from ${round1(result.weightCovered)}% of the final grade` : 'Current grade');
      if (!viewer.canEdit) notes.push(capital(gradeSourceText(g)));      // parent.js: "typed in by Josh", and how old it is
      else if (!sayOnce) notes.push(sourceOf(g));
    }

    const table = items.length
      ? `<table class="grade-table">
          <thead><tr><th>Item</th><th class="t-right">Score</th><th class="t-right">Mark</th><th class="t-right">Weight</th></tr></thead>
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
      <article class="sheet-row grade-row">
        <div class="grade-side">
          <h2>${courseTagHTML(course)}<span>${esc(course.name || 'Course name not available')}</span></h2>
          <p class="grade-num${result ? '' : ' is-na'}">${result ? `${round1(result.value)}%` : 'Not available'}</p>
          ${notes.length ? `<p class="grade-note">${notes.map(note => `<span>${esc(note)}</span>`).join('')}</p>` : ''}
          ${viewer.canEdit && course.id ? `<button type="button" class="link-button grade-need" data-open-calculator="${esc(course.id)}">What do I need?</button>` : ''}
        </div>
        ${table}
      </article>`;
  }).join('');

  panel.innerHTML = `
    <header class="page-head">${title}${sayOnce ? `<p class="page-sub"><span>${[...sources][0]}</span></p>` : ''}</header>
    <div class="card sheet">${rows}</div>`;
}

function capital(text) { return text.charAt(0).toUpperCase() + text.slice(1); }

function round1(x) { return Math.round(x * 10) / 10; }

// Which course a block of grades belongs to
function courseOfGrade(g) {
  return coursesById.get(g.courseId)
    || DATA.courses.find(c => c.code === g.courseCode)
    || { code: g.courseCode || 'Unknown course', name: null, color: null };
}

// The marks that count toward the final grade: they have a score and a weight
function weightedMarks(g) {
  return (g.items || []).filter(it =>
    isNum(it.score) && isNum(it.outOf) && it.outOf > 0 && isNum(it.weight) && it.weight > 0);
}

// Use the course's current % if there is one; otherwise work out a weighted average.
function gradePercent(g) {
  if (isNum(g.currentPercent)) return { value: g.currentPercent, calculated: false };

  const usable = weightedMarks(g);
  if (!usable.length) return null;

  const weightCovered = usable.reduce((sum, it) => sum + it.weight, 0);
  const earned = usable.reduce((sum, it) => sum + (it.score / it.outOf) * it.weight, 0);
  return { value: (earned / weightCovered) * 100, calculated: true, weightCovered };
}

function gradesEmptyHTML() {
  return `
    <section class="card empty-state">
      <h2>No grades yet</h2>
      <p>Chat2L doesn’t share grades from DC Connect, so this tab shows the grades you type in yourself.</p>
      <ol>
        <li>Open <code>data/manual-grades.json</code> in Notepad or VS Code.</li>
        <li>Add a block for each course, like the example below. The course code must match the one on the Course info tab.</li>
        <li>Save, then double-click <code>refresh\\refresh.bat</code>. Your grades show up here.</li>
      </ol>
      <pre>{
  "COSC 1100": {
    "currentPercent": null,
    "items": [
      { "title": "Assignment 1", "score": 18, "outOf": 20,
        "weight": 5, "gradedAt": "2026-09-30" },
      { "title": "Quiz 1", "score": 9, "outOf": 10,
        "weight": 2, "gradedAt": null }
    ]
  }
}</pre>
      <p>Leave <code>currentPercent</code> as <code>null</code> and the dashboard works it out from the weights.</p>
    </section>`;
}

/* =====================================================================
   Tab 3: Course info
   ===================================================================== */

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// "Mon 9:00 AM, Wed 1:00 PM", for the closed row
function classTimesText(schedule) {
  return schedule.map(m => {
    const start = clockFromHHMM(m.start);
    return start ? `${normalizeDay(m.day)} ${start.text} ${start.suffix}` : normalizeDay(m.day);
  }).join(', ');
}

function renderCourses() {
  const panel = document.getElementById('panel-courses');
  const now = new Date();

  if (!DATA.courses.length) {
    panel.innerHTML = '<header class="page-head"><h1>Course info</h1></header><p class="empty">No courses yet. They appear after the first refresh from Chat2L.</p>';
    return;
  }

  const rows = DATA.courses.map(course => {
    const email = course.instructorEmail;
    const emailLink = safeUrl(email ? `mailto:${email}` : null);
    const d2l = safeUrl(course.d2lUrl);

    const schedule = [...(course.schedule || [])].sort((a, b) =>
      DAY_ORDER.indexOf(normalizeDay(a.day)) - DAY_ORDER.indexOf(normalizeDay(b.day))
      || (a.start || '').localeCompare(b.start || ''));

    const scheduleHTML = schedule.length
      ? `<ul class="cc-sched">${schedule.map(m => `
          <li><span class="cc-day">${esc(normalizeDay(m.day))}</span>
              <span class="num">${timeRange(m.start, m.end)}</span>
              <span class="where">${esc(m.type || 'Class')}, ${m.location ? esc(m.location) : 'room not available'}</span></li>`).join('')}</ul>`
      : '<p>Not available</p>';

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
            <strong>${esc(n.title || 'Untitled announcement')}</strong>
            <span class="when">${posted ? friendlyWhen(posted, now) : 'Date not available'}</span>
            ${n.summary ? `<p>${esc(n.summary)}</p>` : ''}
          </li>`;
        }).join('')}</ul>`
      : '<p class="empty">No announcements.</p>';

    return `
      <details class="course-row">
        <summary>
          ${courseTagHTML(course)}
          <span class="cc-name">${esc(course.name || 'Name not available')}</span>
          <span class="cc-who">${esc(course.instructor || 'Instructor not available')}</span>
          <span class="cc-when">${canSee('schedule') ? esc(classTimesText(schedule)) : ''}</span>
        </summary>
        <div class="cc-body">
          <div class="cc-facts">
            <div>
              <h3>Instructor</h3>
              <p>${esc(course.instructor || 'Not available')}</p>
              <p>${email ? (emailLink ? `<a href="${esc(emailLink)}">${esc(email)}</a>` : esc(email)) : 'Email not available'}</p>
            </div>
            ${canSee('schedule') ? `<div><h3>Weekly classes</h3>${scheduleHTML}</div>` : ''}
            <div>
              <h3>DC Connect</h3>
              <p>${d2l ? `<a href="${esc(d2l)}" target="_blank" rel="noopener noreferrer">Open the course page</a>` : 'Not available'}</p>
            </div>
          </div>
          <div class="cc-main">
            ${viewer.canEdit ? calculatorHTML(course) : ''}
            <div><h3>Modules</h3>${modulesHTML}</div>
            ${canSee('announcements') ? `<div><h3>Latest announcements</h3>${newsHTML}</div>` : ''}
          </div>
        </div>
      </details>`;
  }).join('');

  panel.innerHTML = `
    <header class="page-head"><h1>Course info</h1><p class="page-sub"><span>${plural(DATA.courses.length, 'course')}</span></p></header>
    <div class="card sheet course-list">${rows}</div>`;
  panel.querySelectorAll('[data-calculator]').forEach(updateCalculator);   // calculator.js: fill in the answers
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

  const statusOptions = [['upcoming', 'Upcoming'], ['overdue', viewer.canEdit ? 'Overdue' : 'Past due'], ['done', 'Done'], ['all', 'All']]
    .map(([value, label]) => `
      <label><input type="radio" name="a-status" value="${value}" ${filters.status === value ? 'checked' : ''}><span>${label}</span></label>`)
    .join('');

  panel.innerHTML = `
    <header class="page-head"><h1>Assignments</h1><p class="page-sub" id="a-result" aria-live="polite"></p></header>
    <div class="filters">
      <span class="select filter-course">
        <select id="f-course" aria-label="Course"><option value="all">All courses</option>${courseOptions}</select>
      </span>
      <fieldset class="seg-control">
        <legend class="sr-only">Show</legend>
        <div class="seg-options">${statusOptions}</div>
      </fieldset>
      <input type="search" id="f-search" aria-label="Search" placeholder="Search by title, course or type" autocomplete="off">
    </div>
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
  // The "Show all assignments" button is there when nothing matches.
  panel.querySelector('#a-table').addEventListener('click', e => {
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

  const tableBox = document.getElementById('a-table');
  document.getElementById('a-result').textContent = plural(list.length, 'assignment');

  if (!list.length) {
    tableBox.innerHTML = `<p class="card empty">${DATA.assignments.length
      ? 'No assignments match these filters. <button type="button" class="link-button" data-clear-filters>Show all assignments</button>'
      : 'No assignments yet. They appear after the first refresh from Chat2L.'}</p>`;
    return;
  }

  // A parent can't tick or see instructions, so those columns are only there when they hold something.
  const hasChecks = viewer.canEdit || list.some(isDone);
  const columns = 5 + (hasChecks ? 1 : 0) + (viewer.canEdit ? 1 : 0);
  let group = '';                 // the heading we're under: Today, Tomorrow...

  const rows = list.map(a => {
    const course = courseOf(a);
    const due = toDate(a.dueAt);
    const status = statusInfo(a, now);
    const done = status.key === 'done';
    const { bar, box } = instructionsHTML(a, 'table');       // instructions.js

    // DC Connect says it's handed in, or it's a parent's page: a plain tick instead of a checkbox.
    const check = viewer.canEdit && !isDoneByD2L(a)
      ? `<input type="checkbox" class="done-box" data-done-id="${esc(a.id)}" ${doneSet.has(a.id) ? 'checked' : ''}
           aria-label="Done: ${esc(a.title)}">`
      : done ? tickIconHTML() : '';                          // parent-cards.js
    // Only late or finished work says so. For the rest, the heading above it is enough.
    const tag = done || status.key === 'overdue' ? `<span class="tag tag-${status.key}">${status.label}</span>` : '';

    const heading = dueGroup(due, now);
    const headingRow = heading === group ? '' : `
      <tr role="row" class="a-group" data-row-id="heading|${heading}"><th role="columnheader" colspan="${columns}">${heading}</th></tr>`;
    group = heading;
    const timeOnly = heading === 'Today' || heading === 'Tomorrow';

    return `${headingRow}
      <tr role="row" class="a-row${done ? ' is-done' : ''}" data-row-id="${esc(a.id)}">
        ${hasChecks ? `<td role="cell" class="a-check">${check}</td>` : ''}
        <td role="cell" class="a-title">${titleHTML(a)} ${tag}</td>
        <td role="cell">${courseTagHTML(course)}</td>
        <td role="cell">${esc(TYPE_NAMES[a.type] || 'Other')}</td>
        <td role="cell" class="a-due${due ? '' : ' is-na'}">${!due ? 'Not available' : timeOnly ? formatClock(due) : friendlyDue(due, now)}</td>
        <td role="cell" class="a-est">${estimateHTML(a)}</td>
        ${bar ? `<td role="cell" class="a-actions"><div class="how-bar">${bar}</div></td>` : ''}
      </tr>
      ${box ? `<tr role="row" class="how-row"><td role="cell" colspan="${columns}">${box}</td></tr>` : ''}`;
  }).join('');

  const head = text => `<th role="columnheader">${text}</th>`;
  tableBox.innerHTML = `
    <div class="card table-card">
      <table class="a-table${hasChecks ? ' has-checks' : ''}" role="table">
        <thead><tr role="row">
          ${hasChecks ? head('<span class="sr-only">Done</span>') : ''}${head('Title')}${head('Course')}${head('Type')}${head('Due')}
          <th role="columnheader" class="a-est">Estimate</th>${viewer.canEdit ? head('<span class="sr-only">Instructions and dropbox</span>') : ''}
        </tr></thead>
        <tbody role="rowgroup">${rows}</tbody>
      </table>
    </div>`;
}

// The heading an assignment is under. It only looks at the day, so ticking something off doesn't move it.
function dueGroup(due, now) {
  if (!due) return 'Due date not available';
  const days = daysFromToday(due, now);
  if (days < 0) return 'Earlier';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return days < COMING_UP_DAYS ? `Next ${COMING_UP_DAYS} days` : 'Later';
}

/* =====================================================================
   Tabs (keyboard accessible, remembered in the URL hash: #home, #grades...)
   ===================================================================== */

function setupTabs() {
  const allTabs = [...document.querySelectorAll('[role="tab"]')];
  const tablist = document.querySelector('[role="tablist"]');

  allTabs.forEach(tab => tab.addEventListener('click', () => goToTab(tab.dataset.tab)));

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
    const tabs = allTabs.filter(tab => !tab.hidden);   // parents don't get the Settings tab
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

  window.addEventListener('hashchange', () => { if (!onParentPage()) showTab(currentTab(), true); });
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
  // Parents have their own way into the settings (parent.js), and never get your email.
  if (['settings', 'email'].includes(name) && !viewer.canEdit) return 'home';
  if (name === 'grades' && DATA && !canSee('grades')) return 'home';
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
   Settings tab: add to home screen, theme, text size, animations, lock
   (Parents get the same tab, without the cards marked own-only.)
   ===================================================================== */

// The three switches. Each choice is saved on this device only.
//   key    its name in localStorage
//   data   the data-... name on <html> that styles.css looks for
//   names  the options. The first one is the default, and is saved as "nothing".
const SWITCHES = {
  theme:  { key: 'dash.theme',    data: 'theme',  names: { system: 'System', light: 'Light', dark: 'Dark' } },
  text:   { key: 'dash.textSize', data: 'text',   names: { normal: 'Normal', large: 'Large', larger: 'Larger' } },
  motion: { key: 'dash.motion',   data: 'motion', names: { system: 'System', on: 'On', off: 'Off' } },
};

function switchHTML(name, title, note) {
  const { data, names } = SWITCHES[name];
  const current = document.documentElement.dataset[data] || Object.keys(names)[0];
  const options = Object.keys(names).map(value => `
    <label>
      <input type="radio" name="${name}" value="${value}"${value === current ? ' checked' : ''}>
      <span>${names[value]}</span>
    </label>`).join('');

  return `
        <div class="setting">
          <div class="setting-text">
            <h3>${title}</h3>
            <p id="${name}-note">${note}</p>
          </div>
          <fieldset class="seg-control">
            <legend class="sr-only">${title}</legend>
            <div class="seg-options" id="${name}-options">${options}</div>
          </fieldset>
        </div>`;
}

// A part of the page: what it's about on the left, its sheet on the right.
function settingsPartHTML(title, about, sheet, look = '') {
  return `
    <section class="settings-part ${look}">
      <div class="settings-about"><h2>${title}</h2><p>${about}</p></div>
      ${sheet}
    </section>`;
}

function setupSettings() {
  const panel = document.getElementById('panel-settings');

  const homeScreen = `
        <div class="setting">
          <div class="setting-text">
            <h3>Home screen</h3>
            <p id="install-status"></p>
          </div>
          <button class="button button-quiet" type="button" id="install-button">Add to home screen</button>
          <div class="install-steps" id="install-steps" hidden></div>
        </div>`;
  const lock = `
        <div class="setting">
          <p class="setting-text">Closes ADHDiploma and forgets the password on this device, so it’s needed again next time.${
            window.DASHBOARD_DATA?.parentLogin ? '' : ' It also turns off reminders here.'}</p>
          <button class="button button-quiet" type="button" id="lock-button">Lock now</button>
        </div>`;

  // sync.js, reminders.js and parent.js fill in their own parts (#sync-card and so on).
  panel.innerHTML = `
    <header class="page-head"><h1>Settings</h1></header>
    ${settingsPartHTML('Appearance', 'How ADHDiploma looks on this device. Your other devices keep their own choices.', `
      <div class="card sheet">
        ${switchHTML('theme', 'Theme', 'System matches your device’s light or dark mode.')}
        ${switchHTML('text', 'Text size', 'Makes everything on the page bigger.')}
        ${switchHTML('motion', 'Animations', '')}
      </div>`)}
    ${settingsPartHTML('Devices', 'Use ADHDiploma like an app, on your phone or your computer.', `
      <div class="card sheet">
        ${homeScreen}
        <div class="setting-block own-only" id="sync-card" hidden></div>
        <div class="setting-block own-only" id="reminders-card" hidden></div>
      </div>`)}
    ${settingsPartHTML('Who can see this', 'Mom and Dad can each have their own password for the online copy. It opens a read-only page. Anything you hide is left out of their copy completely.', `
      <div class="card" id="parents-card" hidden></div>`, 'own-only')}
    ${unlockedOnline ? settingsPartHTML('Lock', 'Do this on any computer that isn’t yours.', `
      <div class="card sheet">${lock}</div>`) : ''}`;

  // Under Animations: say what "System" means on this device
  const describeMotion = () => {
    const choice = document.documentElement.dataset.motion || 'system';
    const systemReduces = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let text = 'Following this device’s motion setting. Animations are on.';
    if (choice === 'on') text = 'Animations and confetti are on.';
    else if (choice === 'off') text = 'Animations are off. Everything changes instantly.';
    else if (systemReduces) text = 'Following this device, which is set to reduce motion, so animations are off. Choose On to see them.';
    panel.querySelector('#motion-note').textContent = text;
  };
  describeMotion();
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', describeMotion);

  // Picking an option: apply it, save it, and slide the white thumb over
  for (const [name, { key, data, names }] of Object.entries(SWITCHES)) {
    const box = panel.querySelector(`#${name}-options`);
    const placeThumb = makeGlider(box, 'seg-thumb', () => box.querySelector('input:checked')?.parentElement);
    box.addEventListener('change', event => {
      const value = event.target.value;
      if (value === Object.keys(names)[0]) {
        delete document.documentElement.dataset[data];
        storageRemove(key);
      } else {
        document.documentElement.dataset[data] = value;
        storageSet(key, value);
      }
      describeMotion();
      placeThumb(true);
      matchBrowserColor();
    });
  }

  // Lock: forget the saved key on this device and lock again.
  document.getElementById('lock-button')?.addEventListener('click', lockNow);

  document.getElementById('install-button').addEventListener('click', () => {
    addToHomeScreen(document.getElementById('install-steps'));
  });
  updateInstallCard();
}

async function lockNow() {
  storageRemove(KEY_STORAGE);
  const wait = new Promise(done => setTimeout(done, 3000));          // don't wait longer than this for the server
  await Promise.race([turnOffReminders().catch(() => {}), wait]);    // reminders.js
  location.reload();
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
    installed: 'ADHDiploma is on your home screen, and you’re using the app version right now.',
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
         <li>Open your browser’s menu (<strong>&#8942;</strong> or <strong>&#8943;</strong>).</li>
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

   Mom and Dad each have their own password and their own locked copy
   (window.DASHBOARD_PARENT_COPIES). The password you type is tried on every
   copy, and the one it opens decides who you are. Theirs can't open yours.
   ===================================================================== */

const KEY_STORAGE = 'adhd.key';   // where "Remember on this device" keeps the key (never the password)
let unlockedOnline = false;

async function unlock(onReady) {
  // Every locked copy: yours, then one for each parent with a login.
  const copies = [window.DASHBOARD_ENCRYPTED, ...Object.values(window.DASHBOARD_PARENT_COPIES || {})];

  const finish = data => {
    window.DASHBOARD_DATA = data;
    unlockedOnline = true;
    document.body.classList.remove('is-locked');
    document.getElementById('lock').hidden = true;
    matchBrowserColor();
    onReady();
  };

  const hasCrypto = !!(window.crypto && window.crypto.subtle);

  // 1. Remembered on this device? Try the saved key first. Every copy has its own salt,
  //    so the salt says whose key it is.
  const saved = readSavedKey();
  const savedCopy = saved && copies.find(copy => copy.salt === saved.salt);
  if (hasCrypto && savedCopy) {
    let data = null;
    try { data = await decryptData(savedCopy, saved.key); } catch (e) { /* re-encrypted with a new password */ }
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
  matchBrowserColor();
  input.focus();

  // "Show" lets you check what you typed. A long password is hard to type on a phone.
  const show = document.getElementById('lock-show');
  const showPassword = on => {
    input.type = on ? 'text' : 'password';
    show.textContent = on ? 'Hide' : 'Show';
    show.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
  };
  show.addEventListener('click', () => { showPassword(input.type === 'password'); input.focus(); });

  if (!hasCrypto) {
    error.textContent = 'This browser can’t unlock ADHDiploma. Open the https:// address in an up-to-date browser.';
    button.disabled = true;
    return;
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    error.textContent = '';
    showPassword(false);
    button.disabled = true;
    button.textContent = 'Unlocking…';

    const opened = await openWithPassword(input.value, copies);

    button.disabled = false;
    button.textContent = 'Unlock';
    if (!opened) {
      error.textContent = 'That password didn’t work. Check it and try again.';
      input.select();
      return;
    }
    if (remember.checked) {
      storageSet(KEY_STORAGE, JSON.stringify({ salt: opened.copy.salt, key: bytesToBase64(opened.keyBytes) }));
    }
    input.value = '';
    finish(opened.data);
  });
}

// Try the password on every locked copy at once. Only one can match, because
// set-password.ps1 doesn't let two people have the same password.
// Returns { copy, keyBytes, data }, or null if it opens none of them.
async function openWithPassword(password, copies) {
  const tries = await Promise.all(copies.map(async copy => {
    try {
      const keyBytes = await deriveKey(password, copy);
      return { copy, keyBytes, data: await decryptData(copy, keyBytes) };
    } catch (err) {
      return null;                 // not this person's password
    }
  }));
  return tries.find(Boolean) || null;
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

/* ---------- The colour of the browser's own bar ----------
   On a phone, the bar with the clock gets the colour of the page below it. On a computer, the
   title bar of the installed app gets the colour of the sidebar. */

function matchBrowserColor() {
  const narrow = window.matchMedia('(max-width: 699px)').matches;
  const next = narrow || document.body.classList.contains('is-locked') ? document.body : document.querySelector('.sidebar');
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(next).backgroundColor;
}

/* ---------- Go! ---------- */
loadData(start);
