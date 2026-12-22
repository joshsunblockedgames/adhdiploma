/* =====================================================================
   ADHDiploma: parent.js (what Mom and Dad see)
   ---------------------------------------------------------------------
   Four pages:
     1. Students   a card for the student
     2. Overview   click the card: your note, what's new, grades, the week,
                   big dates and marks
     3. Dashboard  the student's own Home, Grades, Course info and
                   Assignments tabs, but read-only
     4. Settings   their own theme and text size

   The cards on the overview are in parent-cards.js. The dashboard tabs
   aren't copied: app.js draws them for both, and checks `viewer.canEdit`
   to leave out checkboxes and other controls.

   Two ways in:
     - A parent signs in on the online copy with their own password. That
       unlocks THEIR file, which publish.ps1 builds with only the things
       that parent may see. That's the real protection, not hidden buttons.
     - You press "See what Mom sees" in Settings, to preview it.

   This file only defines functions. app.js loads after it and calls
   setupParentView() once the data is ready.
   ===================================================================== */
'use strict';

const PARENT_NAMES = { mom: 'Mom', dad: 'Dad' };

// What you can hide from a parent, in the words the Settings card uses.
// publish\parent-options.bat makes the choice, and publish.ps1 leaves it out of their file.
const PART_NAMES = {
  grades: 'grades',
  schedule: 'class times and rooms',
  announcements: 'announcements',
  ticks: 'done ticks',
};

/* ---------- State ---------- */

let parentPage = null;      // 'students', 'overview', 'settings' or 'dashboard'. null = your own dashboard
let parentId = null;        // 'mom' or 'dad': whose page is showing
let signedInParent = null;  // 'Mom' or 'Dad' when a parent signed in, null when it's you
let ownData = null;         // your own data and ticks, kept safe while you preview
let ownDoneSet = null;
let drawnHTML = '';         // what the page shows now, so an unchanged page isn't redrawn
const openRows = new Set();      // which rows are open (data-keep-open), so a redraw doesn't close them

// True on every parent page except the read-only dashboard, which uses the normal tabs
function onParentPage() { return !!parentPage && parentPage !== 'dashboard'; }
function previewing() { return !!parentPage && !signedInParent; }

function setupParentView() {
  signedInParent = DATA.parentLogin || null;   // only a parent's own file has this
  setupStudentsPage();
  if (!signedInParent) renderParentsCard();
}

// Your choices from publish\parent-options.bat. Online they're inside your own locked copy.
// On your PC they're in data/parents.js.
function parentOptions() {
  const saved = (ownData || DATA).parents || window.DASHBOARD_PARENTS || {};
  const hide = saved.hide || {};
  return {
    note: saved.note || null,
    phone: saved.phone || null,
    hide: { mom: hide.mom || [], dad: hide.dad || [] },
  };
}

/* =====================================================================
   Moving between the pages
   ===================================================================== */

// Used for both a signed-in parent and your preview. id = 'mom' or 'dad'
function startParentView(id) {
  viewer = { role: 'parent', canEdit: false, name: DATA.student.firstName || 'Student', hasTicks: false };

  if (signedInParent) {
    parentId = DATA.parentId;
    startVisit();                  // parent-cards.js: work out what's new
  } else {
    parentId = id;
    ownData = DATA;
    ownDoneSet = doneSet;
    // They only get your ticks when syncing is on and you haven't hidden them.
    viewer.hasTicks = syncIsOn() && !parentOptions().hide[id].includes('ticks');
    useData(normalizeData(copyForParent(ownData, id)), viewer.hasTicks ? ownDoneSet : new Set());
  }

  drawnHTML = '';                                           // always draw the page fresh
  document.body.classList.add('is-parent-view');            // hides the Settings cards that are only yours
  document.getElementById('tab-settings').hidden = true;    // they have their own Settings button
  document.getElementById('tab-email').hidden = true;       // your email is never theirs to see
  document.getElementById('tab-grades').hidden = !canSee('grades');
  document.getElementById('nav-students').hidden = false;
  showParentPage('students');
}

// The same data that parent's own file would hold, for your preview.
// (Get-ParentJson in publish.ps1 builds the real one.)
function copyForParent(data, id) {
  const { note, phone, hide } = parentOptions();
  const hidden = hide[id];
  const copy = Object.assign({}, data, { note, phone });
  delete copy.parents;
  delete copy.sync;
  delete copy.email;
  if (hidden.includes('grades')) delete copy.grades;
  copy.courses = data.courses.map(course => {
    const c = Object.assign({}, course);
    if (hidden.includes('schedule')) delete c.schedule;
    if (hidden.includes('announcements')) delete c.announcements;
    return c;
  });
  return copy;
}

// End of the preview: back to your own dashboard, as you left it.
function endPreview() {
  const data = ownData;
  const done = ownDoneSet;
  parentPage = parentId = ownData = ownDoneSet = null;
  viewer = STUDENT_VIEWER;
  useData(data, done);

  document.body.classList.remove('is-parent-view');
  document.getElementById('tab-settings').hidden = false;
  document.getElementById('tab-email').hidden = false;
  document.getElementById('tab-grades').hidden = false;
  document.getElementById('nav-students').hidden = true;
  document.getElementById('nav-parent-settings').hidden = true;
  document.getElementById('panel-students').hidden = true;
  document.querySelector('.tabs').hidden = false;

  resetFilters();
  setupAssignmentsPanel();
  renderAll();
  openTab('settings');
}

// page is 'students' (the card), 'overview' or 'settings'
function showParentPage(page) {
  parentPage = page;
  calendarNote = '';               // parent-cards.js: forget the last "Downloaded..." line
  document.querySelectorAll('.panel').forEach(panel => { panel.hidden = true; });
  document.querySelector('.tabs').hidden = true;

  // The sidebar: Students and Settings, with the current one lit up
  document.getElementById('nav-parent-settings').hidden = false;
  document.getElementById('nav-students').setAttribute('aria-current', page === 'settings' ? 'false' : 'page');
  document.getElementById('nav-parent-settings').setAttribute('aria-current', page === 'settings' ? 'page' : 'false');

  renderStudentsPage();
  const panel = document.getElementById(page === 'settings' ? 'panel-settings' : 'panel-students');
  panel.hidden = false;
  playEntrance(panel);
  panel.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// Open the student's real tabs, read-only.
function openDashboard(tab) {
  parentPage = 'dashboard';
  document.getElementById('panel-students').hidden = true;
  document.getElementById('nav-parent-settings').hidden = true;   // five buttons is all a phone has room for
  document.querySelector('.tabs').hidden = false;
  document.getElementById('nav-students').removeAttribute('aria-current');

  resetFilters();
  setupAssignmentsPanel();
  renderAll();
  openTab(tab);
}

function openTab(name) {
  history.replaceState(null, '', `#${name}`);
  showTab(name, true);
  document.getElementById(`panel-${name}`).focus({ preventScroll: true });
}

function resetFilters() { Object.assign(filters, { course: 'all', status: 'upcoming', search: '' }); }

// New ticks came in (sync.js). While you preview, yours wait in ownDoneSet.
function useDoneSet(done) {
  if (previewing()) ownDoneSet = done;
  if (!previewing() || viewer.hasTicks) doneSet = done;
}

/* =====================================================================
   The bars above the page
   ===================================================================== */

// renderBanners() in app.js puts these first. Empty on your own dashboard.
function parentBarsHTML() {
  if (!parentPage) return [];
  const bars = [signedInParent
    ? `<div class="banner banner-preview">
        <span>Signed in as <strong>${esc(signedInParent)}</strong></span>
        <button type="button" class="link-button" data-log-out>Log out</button>
      </div>`
    : `<div class="banner banner-preview">
        <span><strong>Preview.</strong> This is what ${PARENT_NAMES[parentId]} sees.</span>
        <button type="button" class="link-button" data-end-preview>Back to my dashboard</button>
      </div>`];
  if (parentPage === 'dashboard') {
    bars.push(`
      <div class="banner banner-readonly">
        <span>Viewing ${esc(viewer.name)}’s dashboard. Read-only.</span>
        <button type="button" class="link-button" data-overview>Back to overview</button>
      </div>`);
  }
  return bars;
}

/* =====================================================================
   The student card, and the overview
   ===================================================================== */

function renderStudentsPage() {
  const now = new Date();
  const titles = { students: 'Students', overview: viewer.name, settings: 'Settings' };
  document.title = `${titles[parentPage]} – ADHDiploma`;
  renderBanners();
  if (parentPage === 'settings') return;       // setupSettings() in app.js already drew that page

  // This runs every minute. Leave the page alone unless something on it changed.
  const html = parentPage === 'overview' ? overviewHTML(now) : studentCardHTML(now);
  if (html === drawnHTML) return;
  drawnHTML = html;

  const panel = document.getElementById('panel-students');
  panel.innerHTML = html;
  panel.querySelectorAll('[data-keep-open]').forEach(el => { el.open = openRows.has(el.dataset.keepOpen); });
}

// The whole card is one button, so it works with the keyboard too.
function studentCardHTML(now) {
  const { overdue, thisWeek, upcoming } = openWork(now);
  const next = upcoming[0];
  const note = currentNote(now);
  const newCount = whatsNew(now).length;
  const fact = (label, value) => `<span class="student-fact"><span>${label}</span><strong>${value}</strong></span>`;

  // Just the numbers here. Where each grade came from is on the overview, one click away.
  const grades = canSee('grades') && DATA.courses.length ? `
      <span class="student-grades"><span class="student-grades-title">Grades</span>${DATA.courses.map(course => `
        <span class="student-fact">${courseTagHTML(course)}${percentHTML(courseGrade(course).result)}</span>`).join('')}
      </span>` : '';

  return `
    <header class="page-head"><h1>Students</h1></header>
    <button type="button" class="card student-card" data-overview>
      <span class="student-name">${esc(viewer.name)}</span>
      ${note ? `<span class="student-note">${esc(note.text)}</span>` : ''}
      <span class="student-next">${next
        ? `Next: ${esc(next.title)}, ${friendlyDue(toDate(next.dueAt), now)}`
        : 'Nothing coming up'}</span>
      ${newCount ? fact(`New since ${lastVisitText()}`, newCount) : ''}
      ${fact(`Due in the next ${COMING_UP_DAYS} days`, thisWeek.length)}
      ${fact(lateLabel(), overdue.length)}
      ${grades}
      <span class="student-updated">${updatedText(now)}</span>
    </button>`;
}

function overviewHTML(now) {
  const name = esc(viewer.name);
  return `
    <button type="button" class="link-button back-link" data-all-students>&lsaquo; All students</button>
    <header class="page-head overview-head">
      <div>
        <h1>${name}</h1>
        <p class="page-sub"><span>${updatedText(now)}</span></p>
      </div>
      ${textButtonHTML()}
    </header>
    ${noteCardHTML(now)}
    ${whatsNewCardHTML(now)}
    ${summaryCardHTML(now)}
    ${weekCardHTML(now)}
    <div class="overview-pair">
      ${bigDatesCardHTML(now)}
      ${marksCardHTML()}
    </div>
    <button type="button" class="button" data-open-dashboard="home">Open ${name}’s full dashboard</button>`;
}

// "+19055550134" -> "(905) 555-0134". Numbers from elsewhere are shown as they are.
function phoneText(phone) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone;
}

// Opens the messaging app on their own phone, with your number filled in. Computers mostly
// can't do that, so they don't get the button (your preview always shows it).
function textButtonHTML() {
  const phone = DATA.phone;
  if (!/^\+?\d{7,15}$/.test(phone || '')) return '';
  if (!previewing() && !window.matchMedia('(pointer: coarse)').matches) return '';
  return `<a class="button text-button" href="sms:${phone}">Text ${esc(viewer.name)}</a>`;
}

function summaryCardHTML(now) {
  // The sentences are written by the morning refresh. If there aren't any, the card
  // still shows the grades, which always come straight from the data.
  const written = toDate(DATA.meta.generatedAt);
  const sentences = typeof DATA.parentSummary === 'string' && DATA.parentSummary.trim()
    ? `<p>${esc(DATA.parentSummary)}</p>
       ${written ? `<p class="overview-written">Written ${shortWhen(written, now)}</p>` : ''}`
    : '';
  const grades = canSee('grades') ? `<h3>Grades</h3>${overviewGradesHTML(now)}` : '';
  if (!sentences && !grades) return '';

  return `
    <section class="card overview-card" aria-labelledby="sum-h">
      <h2 id="sum-h">Summary</h2>
      ${sentences}
      ${grades}
    </section>`;
}

// One class's grade: { g: its entry in the data, result: the percent, or null if there's none }
function courseGrade(course) {
  const g = DATA.grades.courses.find(x => x.courseId === course.id || (!x.courseId && x.courseCode === course.code));
  return { g, result: g ? gradePercent(g) : null };
}

function percentHTML(result) {
  return `<span class="ov-percent${result ? '' : ' is-na'}">${result ? `${round1(result.value)}%` : 'Not available'}</span>`;
}

// One row per class, even the ones without a grade. A row opens to show how much of the
// final grade is decided, and how the grade has moved.
function overviewGradesHTML(now) {
  if (!DATA.courses.length) return '<p class="empty">No classes yet.</p>';
  return `<ul class="ov-grades">${DATA.courses.map(course => {
    const { g, result } = courseGrade(course);
    let note = 'No grade yet';
    if (result) {
      note = gradeSourceText(g);
      if (result.calculated) note += `, worked out from ${round1(result.weightCovered)}% of the final grade`;
    }
    return `
      <li><details class="ov-class" data-keep-open="${esc(course.id)}">
        <summary>
          ${courseTagHTML(course)}
          <span class="ov-note">${esc(capital(note))}</span>
          ${percentHTML(result)}
        </summary>
        ${classDetailsHTML(course, now)}
      </details></li>`;
  }).join('')}</ul>`;
}

// Where a grade came from and how old it is, so an old typed-in number isn't
// mistaken for a live one.
function gradeSourceText(g) {
  const source = g.source || DATA.grades.source;
  if (source === 'chat2l') {
    const updated = toDate(DATA.meta.lastSuccessfulRefresh);
    return `from D2L, ${updated ? `updated ${monthDay(updated)}` : 'date not available'}`;
  }
  // Typed-in grades don't record when they were typed, so use the newest marked item's date.
  const dates = (g.items || []).filter(it => isNum(it.score)).map(it => toDate(it.gradedAt)).filter(Boolean);
  const newest = dates.length ? new Date(Math.max(...dates)) : null;
  return `typed in by ${viewer.name}, ${newest ? `newest mark ${monthDay(newest)}` : 'date not available'}`;
}

// All the clicks for the parent pages, attached once.
function setupStudentsPage() {
  const panel = document.getElementById('panel-students');
  const onClick = e => {
    const open = e.target.closest('[data-open-dashboard]');
    if (open) openDashboard(open.dataset.openDashboard);
    else if (e.target.closest('[data-overview]')) showParentPage('overview');
    else if (e.target.closest('[data-all-students]')) showParentPage('students');
    else if (e.target.closest('[data-end-preview]')) endPreview();
    else if (e.target.closest('[data-log-out]')) lockNow();
    else if (e.target.closest('[data-print-week]')) printWeek(new Date());
    else if (e.target.closest('[data-calendar]')) { downloadCalendar(new Date()); renderStudentsPage(); }
  };
  panel.addEventListener('click', onClick);
  document.getElementById('banners').addEventListener('click', onClick);
  document.getElementById('nav-students').addEventListener('click', () => showParentPage('students'));
  document.getElementById('nav-parent-settings').addEventListener('click', () => showParentPage('settings'));

  // Remember which rows are open. ("toggle" doesn't bubble up, so listen on the way down: true.)
  panel.addEventListener('toggle', e => {
    const id = e.target.dataset.keepOpen;
    if (!id) return;
    if (e.target.open) openRows.add(id);
    else openRows.delete(id);
  }, true);

  setupTrendHover(panel);
}

/* =====================================================================
   Settings: "Who can see this" (only you get this card)
   ===================================================================== */

// ['grades', 'done ticks'] -> "grades or done ticks"
function orList(words) {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

function renderParentsCard() {
  // The online copy carries one locked file per parent with a login. The copy on your
  // PC has none of that, so it can't tell.
  const online = !!window.DASHBOARD_ENCRYPTED;
  const copies = window.DASHBOARD_PARENT_COPIES || {};
  const { note, phone, hide } = parentOptions();

  const rows = Object.entries(PARENT_NAMES).map(([id, name]) => {
    const hidden = hide[id].map(part => PART_NAMES[part] || part);
    let status = hidden.length ? `Doesn’t see your ${orList(hidden)}.` : 'Sees everything.';
    if (online && !copies[id]) status = 'No login.';
    return `
        <li>
          <span><strong>${name}</strong><span class="muted">${esc(status)}</span></span>
          <button type="button" class="button button-quiet" data-preview="${id}">See what ${name} sees</button>
        </li>`;
  }).join('');

  const until = note && toDate(note.until);
  const card = document.getElementById('parents-card');
  card.hidden = false;
  card.innerHTML = `
    <ul class="parent-list">${rows}</ul>
    ${online ? '' : `<p class="muted">Open the <a href="${esc(ONLINE_ADDRESS)}">online copy</a> to see who has a login.</p>`}
    <dl class="parent-facts">
      <dt>Your note</dt><dd>${note && note.text ? `${esc(note.text)}${until ? ` (until ${monthDay(until)})` : ''}` : 'None'}</dd>
      <dt>Text button</dt><dd>${phone ? esc(phoneText(phone)) : 'Off, no phone number set'}</dd>
    </dl>
    <p class="muted">On your PC, <code>publish\\parent-options.bat</code> changes what they see, your note and
      your number. <code>publish\\set-parent-password.bat</code> changes their passwords. Then run
      <code>publish\\publish.bat</code>.</p>`;

  card.querySelectorAll('[data-preview]').forEach(button => {
    button.addEventListener('click', () => startParentView(button.dataset.preview));
  });
}
