/* =====================================================================
   ADHDiploma: parent-cards.js (the cards on the parents' overview page)
   ---------------------------------------------------------------------
   parent.js decides which page is showing and puts these cards on it:

     noteCardHTML       your note to them (from publish\parent-options.bat)
     whatsNewCardHTML   what was added since they last looked on this device
     weekCardHTML       the next 7 days: what's due, classes, how busy
     bigDatesCardHTML   countdown to tests, exams and projects
     marksCardHTML      the newest marks
     classDetailsHTML   one class: how much is decided, and its grade over time
     downloadCalendar   a calendar file with the due dates
     printWeek          one page for the fridge

   Each ...HTML function returns HTML as text, or '' when there's nothing
   to show. This file only defines things. app.js starts everything.
   ===================================================================== */
'use strict';

/* ---------- Settings you can change ---------- */

const BIG_TYPES = ['test', 'project'];  // these always count as big dates...
const BIG_WEIGHT = 10;                  // ...and so does anything worth this much of the final grade (%)
const RECENT_MARKS = 5;                 // how many marks "Recent marks" shows
const NEW_SHOWN = 6;                    // how many lines "New since your last visit" shows
const NEW_VISIT_MINUTES = 30;           // away longer than this? Coming back counts as a new visit

/* ---------- Small helpers ---------- */

function isBig(a) { return BIG_TYPES.includes(a.type) || (a.weight ?? 0) >= BIG_WEIGHT; }

function worthText(a) {
  return isNum(a.weight) ? `Worth ${round1(a.weight)}% of the final grade` : 'Worth: not available';
}

// 34 out of 40 -> "34/40 (85%)"
function scoreText(item) {
  if (!isNum(item.outOf) || item.outOf <= 0) return `${round1(item.score)}`;
  return `${round1(item.score)}/${round1(item.outOf)} (${round1((item.score / item.outOf) * 100)}%)`;
}

// Every mark in every class: [{ course, item }]
function allMarks() {
  const marks = [];
  for (const g of DATA.grades.courses) {
    for (const item of (g.items || [])) {
      if (isNum(item.score)) marks.push({ course: courseOfGrade(g), item });
    }
  }
  return marks;
}

function newTagHTML(isNew) { return isNew ? '<span class="tag tag-new">New</span>' : ''; }

/* =====================================================================
   Your note
   ===================================================================== */

// { text, writtenAt, until }, or null if there's no note or its last day has passed
function currentNote(now) {
  const note = DATA.note;
  if (!note || !note.text) return null;
  const until = toDate(note.until);
  if (until && daysFromToday(until, now) < 0) return null;
  return note;
}

function noteCardHTML(now) {
  const note = currentNote(now);
  if (!note) return '';
  const written = toDate(note.writtenAt);
  return `
    <section class="card overview-card note-card" aria-label="Note from ${esc(viewer.name)}">
      <p class="note-text">${esc(note.text)}</p>
      <p class="note-by">${esc(viewer.name)}${written ? `, ${monthDay(written)}` : ''}</p>
    </section>`;
}

/* =====================================================================
   New since the last visit
   ---------------------------------------------------------------------
   Each device remembers what was here last time. It keeps only short
   fingerprints (like "k3f9x2"), never titles or marks, so nobody can read
   grades out of the browser's storage. Nothing is sent anywhere.
   ===================================================================== */

let lastVisit = null;   // { at, work, marks, grades } from the visit before, or null the first time

// Text -> a short code. The same text always gives the same code (like Python's hash()).
function fingerprint(text) {
  let h = 5381;
  for (const ch of String(text)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h.toString(36);
}

function markPrint({ course, item }) {
  return fingerprint([course.code, item.title, item.score, item.outOf].join('|'));
}
function gradePrint(result) { return fingerprint(round1(result.value)); }

// What's on the page right now, as fingerprints
function takeSnapshot() {
  const grades = {};
  for (const course of DATA.courses) {
    const { result } = courseGrade(course);
    if (result) grades[fingerprint(course.id)] = gradePrint(result);
  }
  return {
    at: Date.now(),
    work: DATA.assignments.map(a => fingerprint(a.id)),
    marks: allMarks().map(markPrint),
    grades,
  };
}

// Called once when a parent signs in. Your preview doesn't count as a visit.
function startVisit() {
  const key = `dash.seen.${parentId}`;
  let saved = null;
  try { saved = JSON.parse(storageGet(key) || 'null'); } catch (e) { /* start fresh */ }

  // Reloading the page a minute later is still the same visit, so keep comparing with the
  // visit before it. Otherwise everything "new" would vanish on the first reload.
  const sameVisit = saved && Date.now() - saved.latest.at < NEW_VISIT_MINUTES * 60000;
  lastVisit = saved ? (sameVisit ? saved.before : saved.latest) : null;

  const save = () => storageSet(key, JSON.stringify({ before: lastVisit, latest: takeSnapshot() }));
  save();
  // The visit lasts as long as they're looking at the page.
  setInterval(() => { if (document.visibilityState === 'visible') save(); }, 60 * 1000);
}

function isNewWork(a) { return !!lastVisit && !lastVisit.work.includes(fingerprint(a.id)); }
function isNewMark(mark) { return !!lastVisit && !lastVisit.marks.includes(markPrint(mark)); }

// "New since 3:10 PM" on the same day, "New since Dec 21" after that
function lastVisitText() {
  const at = new Date(lastVisit.at);
  return daysFromToday(at, new Date()) ? monthDay(at) : formatClock(at);
}

// Everything added since the last visit: [{ kind, course, title, detail }]
function whatsNew(now) {
  if (!lastVisit) return [];
  const found = [];

  const marks = allMarks().filter(isNewMark);
  for (const mark of marks) {
    found.push({ kind: 'New mark', course: mark.course, title: mark.item.title || 'Untitled', detail: scoreText(mark.item) });
  }

  // A class grade that moved without a new mark to explain it
  for (const course of DATA.courses) {
    const { result } = courseGrade(course);
    if (!result || marks.some(mark => mark.course.code === course.code)) continue;
    const before = lastVisit.grades[fingerprint(course.id)];
    if (before !== gradePrint(result)) {
      found.push({ kind: before ? 'Changed' : 'First one', course, title: 'Class grade', detail: `${round1(result.value)}%` });
    }
  }

  for (const a of openWork(now).upcoming.filter(isNewWork)) {
    found.push({ kind: 'Added', course: courseOf(a), title: a.title, detail: `Due ${friendlyDue(toDate(a.dueAt), now)}` });
  }
  return found;
}

function whatsNewCardHTML(now) {
  const found = whatsNew(now);
  if (!found.length) return '';
  const more = found.length - NEW_SHOWN;
  return `
    <section class="card overview-card" aria-labelledby="ov-new-h">
      <h2 id="ov-new-h">New since ${lastVisitText()}</h2>
      <ul class="mini-list">${found.slice(0, NEW_SHOWN).map(thing => `
        <li class="mini-row">
          <span class="mini-title">${esc(thing.title)}</span>
          <span class="mini-side">${esc(thing.detail)}</span>
          <span class="mini-meta">${courseTagHTML(thing.course)}<span>${thing.kind}</span></span>
        </li>`).join('')}</ul>
      ${more > 0 ? `<p class="overview-note">And ${more} more, marked “New” below or in the full dashboard.</p>` : ''}
    </section>`;
}

/* =====================================================================
   Week at a glance, with a bar for how busy each day is
   ===================================================================== */

// The next 7 days, starting today: [{ date, name, due, classes, minutes }]
function weekDays(now) {
  const today = dayIndex(now);
  const days = [];
  for (let i = 0; i < COMING_UP_DAYS; i++) {
    // Noon in London is the same calendar day in Toronto, so a clock change can't skip a day.
    const date = new Date((today + i) * 86400000 + 12 * 3600000);
    const due = DATA.assignments.filter(a => {
      const when = toDate(a.dueAt);
      if (!when || dayIndex(when) !== today + i) return false;
      return when >= now || isDone(a);   // late work gets its own list above the week
    }).sort(compareByDue);

    days.push({
      date,
      due,
      name: i === 0 ? 'Today' : weekdayShort(date),
      classes: canSee('schedule') ? classesOn(weekdayShort(date)) : [],
      minutes: due.filter(a => !isDone(a)).reduce((sum, a) => sum + minutesLeft(a), 0),
    });
  }
  return days;
}

function dayHTML(day, busiest) {
  // A piece for everything that's due, in the colour of its class (like the bar on Home)
  const pieces = day.due.filter(a => !isDone(a) && minutesLeft(a)).map(a =>
    `<span style="--m:${minutesLeft(a)};--c:${safeColor(courseOf(a).color)}"></span>`).join('');
  const bar = day.minutes ? `
        <span class="day-hours">~${formatMinutes(day.minutes)}<span class="sr-only"> of estimated work due</span></span>
        <span class="day-bar">${pieces}</span>` : '';

  const due = day.due.map(a => `
        <li class="day-due${isDone(a) ? ' is-done' : ''}">
          <span class="day-title">${isDone(a) ? `${tickIconHTML()}<span class="sr-only">Done: </span>` : ''}${esc(a.title)}</span>
          <span class="day-meta">
            ${courseTagHTML(courseOf(a))}
            <span>${formatClock(toDate(a.dueAt))}</span>
            ${isDone(a) ? '' : estimateHTML(a)}
            ${isBig(a) && isNum(a.weight) ? `<span>Worth ${round1(a.weight)}%</span>` : ''}
            ${newTagHTML(isNewWork(a))}
          </span>
        </li>`).join('');

  const classes = day.classes.map(c => `
        <li>${courseTagHTML(c.course)}<span>${timeRange(c.start, c.end)}</span></li>`).join('');

  return `
      <li class="day">
        <h3 class="day-name">${day.name}<span>${monthDay(day.date)}</span></h3>
        <div class="day-load${day.minutes ? '' : ' is-clear'}" style="--load:${busiest ? day.minutes / busiest : 0}">${bar}</div>
        ${due ? `<ul class="day-list">${due}</ul>` : '<p class="day-empty">Nothing due</p>'}
        ${classes ? `<div class="day-classes"><h4>Classes</h4><ul>${classes}</ul></div>` : ''}
      </li>`;
}

let calendarNote = '';   // what to say under the buttons after a calendar download

function weekCardHTML(now) {
  const { overdue } = openWork(now);
  const days = weekDays(now);
  const busiest = Math.max(...days.map(day => day.minutes));   // this day gets the longest bar

  const late = overdue.length ? `
      <div class="late">
        <h3>${lateLabel()}</h3>
        ${workListHTML(overdue, now)}
        <p class="overview-note">${viewer.hasTicks
          ? `${esc(viewer.name)} ticks things off by hand, so this may already be handed in.`
          : `${esc(viewer.name)}’s own “done” ticks don’t show here, so this may already be handed in.`}</p>
      </div>` : '';

  return `
    <section class="card overview-card week-card" aria-labelledby="ov-week-h">
      <h2 id="ov-week-h">Week at a glance</h2>
      ${late}
      <ol class="week">${days.map(day => dayHTML(day, busiest)).join('')}</ol>
      <p class="overview-note">The bars show the estimated time for work due that day.${canSee('schedule')
        ? ' Classes are the usual weekly times, so holidays and breaks may still show some.' : ''}</p>
      <div class="card-actions">
        <button type="button" class="button button-quiet" data-print-week>Print this week</button>
        <button type="button" class="button button-quiet" data-calendar>Add to calendar</button>
      </div>
      ${calendarNote ? `<p class="overview-note" role="status">${esc(calendarNote)}</p>` : ''}
    </section>`;
}

// A plain list of work, one line each
function workListHTML(list, now) {
  return `<ul class="mini-list">${list.map(a => `
    <li class="mini-row">
      <span class="mini-title">${esc(a.title)}</span>
      ${estimateHTML(a)}
      <span class="mini-meta">${courseTagHTML(courseOf(a))}<span class="due">${friendlyDue(toDate(a.dueAt), now)}</span></span>
    </li>`).join('')}</ul>`;
}

function tickIconHTML() {
  return '<svg class="done-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
}

/* =====================================================================
   Big dates: tests, exams, projects and anything worth a lot, after this week
   ===================================================================== */

function bigDates(now) {
  return openWork(now).upcoming.filter(a =>
    isBig(a) && daysFromToday(toDate(a.dueAt), now) >= COMING_UP_DAYS);
}

// "Wed, Dec 30, 9:00 AM"
function longDue(date) { return `${weekdayShort(date)}, ${monthDay(date)}, ${formatClock(date)}`; }

function bigDatesCardHTML(now) {
  const list = bigDates(now);
  const body = list.length
    ? `<ul class="big-dates">${list.map(a => {
        const due = toDate(a.dueAt);
        return `
        <li>
          <span class="big-days"><strong>${daysFromToday(due, now)}</strong> days</span>
          <div>
            <p class="mini-title">${esc(a.title)} ${newTagHTML(isNewWork(a))}</p>
            <p class="mini-meta">${courseTagHTML(courseOf(a))}<span>${longDue(due)}</span><span>${worthText(a)}</span></p>
          </div>
        </li>`;
      }).join('')}</ul>`
    : '<p class="empty">No tests, exams or projects after this week yet.</p>';

  return `
    <section class="card" aria-labelledby="ov-big-h">
      <h2 id="ov-big-h">Big dates after this week</h2>
      ${body}
    </section>`;
}

/* =====================================================================
   Recent marks
   ===================================================================== */

function marksCardHTML() {
  if (!canSee('grades')) return '';
  const dated = allMarks()
    .filter(mark => toDate(mark.item.gradedAt))
    .sort((a, b) => toDate(b.item.gradedAt) - toDate(a.item.gradedAt));   // newest first

  const body = dated.length
    ? `<ul class="mini-list">${dated.slice(0, RECENT_MARKS).map(mark => `
        <li class="mini-row">
          <span class="mini-title">${esc(mark.item.title || 'Untitled')} ${newTagHTML(isNewMark(mark))}</span>
          <span class="mini-side">${scoreText(mark.item)}</span>
          <span class="mini-meta">${courseTagHTML(mark.course)}<span>${monthDay(toDate(mark.item.gradedAt))}</span></span>
        </li>`).join('')}</ul>
        ${allMarks().length > dated.length ? '<p class="overview-note">Marks with no date aren’t listed here. They’re on the Grades tab.</p>' : ''}`
    : '<p class="empty">No marks with a date yet.</p>';

  return `
    <section class="card" aria-labelledby="ov-marks-h">
      <h2 id="ov-marks-h">Recent marks</h2>
      ${body}
    </section>`;
}

/* =====================================================================
   One class: how much of the final grade is decided, and the trend
   ===================================================================== */

function classDetailsHTML(course, now) {
  return `
      <div class="class-details">
        ${breakdownHTML(course, now)}
        ${trendHTML(course)}
        <button type="button" class="link-button" data-open-dashboard="grades">See every mark</button>
      </div>`;
}

function breakdownHTML(course, now) {
  const { g } = courseGrade(course);
  const marks = g ? weightedMarks(g) : [];
  if (!marks.length) {
    return `<div><h4>Final grade so far</h4>
      <p class="muted">Not available. The marks for this class don’t say how much they count.</p></div>`;
  }

  // Rounded first, so the numbers on the page add up exactly.
  const decided = round1(marks.reduce((sum, it) => sum + it.weight, 0));
  const earned = round1(marks.reduce((sum, it) => sum + (it.score / it.outOf) * it.weight, 0));
  const lost = round1(Math.max(0, decided - earned));
  const toCome = round1(Math.max(0, 100 - decided));

  // Upcoming work with a known weight. The rest hasn't been posted or marked yet.
  const ahead = openWork(now).upcoming.filter(a => a.courseId === course.id && isNum(a.weight) && a.weight > 0);
  const other = round1(toCome - ahead.reduce((sum, a) => sum + a.weight, 0));

  const part = (name, size) => size > 0 ? `<span class="split-${name}" style="--size:${size}"></span>` : '';
  return `
        <div>
          <h4>Final grade so far</h4>
          <p>${decided}% of the final grade is decided. ${toCome}% is still to come.</p>
          <div class="split" aria-hidden="true">${part('earned', earned)}${part('lost', lost)}${part('ahead', toCome)}</div>
          <ul class="split-list">
            <li><span class="key split-earned"></span>Earned<strong>${earned}%</strong></li>
            <li><span class="key split-lost"></span>Not earned<strong>${lost}%</strong></li>
            <li><span class="key split-ahead"></span>Still to come<strong>${toCome}%</strong></li>
            ${ahead.map(a => `<li class="is-sub">${esc(a.title)}<span>${round1(a.weight)}%</span></li>`).join('')}
            ${ahead.length && other > 0 ? `<li class="is-sub">Not posted or not marked yet<span>${other}%</span></li>` : ''}
          </ul>
        </div>`;
}

// One class's saved grades, oldest first: [{ date, percent }].
// refresh.ps1 adds a point whenever a grade changes (data/grade-history.json).
function trendPoints(course) {
  const saved = (DATA.grades.history || {})[course.id];
  return (Array.isArray(saved) ? saved : [])
    .map(p => ({ date: toDate(p.date), percent: p.percent }))
    .filter(p => p.date && isNum(p.percent))
    .sort((a, b) => a.date - b.date);
}

// The numbers the chart is drawn with. x and y are percentages of its width and height.
function trendChart(points) {
  // Top and bottom of the chart: at least 20 points apart, so a small change doesn't look
  // like a cliff, and a multiple of 20, so the middle line is a round number too.
  const values = points.map(p => p.percent);
  let low = Math.floor(Math.min(...values) / 10) * 10;
  let high = Math.ceil(Math.max(...values) / 10) * 10;
  while (high === low || (high - low) % 20 !== 0) {
    if (high < 100) high += 10;
    else low -= 10;
  }

  const first = points[0].date;
  const refreshed = toDate(DATA.meta.lastSuccessfulRefresh);
  const newest = points[points.length - 1].date;
  const last = refreshed && refreshed > newest ? refreshed : newest;
  return {
    low, high, first, last,
    x: date => ((date - first) / (last - first)) * 100,
    y: percent => ((high - percent) / (high - low)) * 100,
  };
}

function trendHTML(course) {
  const points = trendPoints(course);
  if (points.length < 2) {
    return `<div><h4>Grade over time</h4>
      <p class="muted">${points.length
        ? `Recording since ${monthDay(points[0].date)}. The line starts once the grade changes.`
        : 'Not available yet. It starts recording at the next refresh.'}</p></div>`;
  }

  const { low, high, first, last, x, y } = trendChart(points);
  // A line of steps: a grade stays the same until the next mark comes in.
  let path = `M0 ${y(points[0].percent)}`;
  for (const p of points.slice(1)) path += `H${x(p.date)}V${y(p.percent)}`;
  path += 'H100';

  const now = points[points.length - 1].percent;
  const lines = [high, (high + low) / 2, low].map(value => `
              <span class="trend-line" style="--y:${y(value)}%"><span>${value}%</span></span>`).join('');

  return `
        <div>
          <h4>Grade over time</h4>
          <div class="trend">
            <div class="trend-plot" data-trend="${esc(course.id)}">${lines}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg>
              <span class="trend-dot" style="--x:100%;--y:${y(now)}%"></span>
              <span class="trend-end" style="--y:${y(now)}%">${round1(now)}%</span>
              <span class="trend-cross" hidden></span>
              <span class="trend-tip" hidden></span>
            </div>
            <div class="trend-dates"><span>${monthDay(first)}</span><span>${monthDay(last)}</span></div>
          </div>
          <details class="trend-list" data-keep-open="${esc(course.id)}/changes">
            <summary>Show every change</summary>
            <ul>${[...points].reverse().map(p => `<li><span>${monthDay(p.date)}</span><strong>${round1(p.percent)}%</strong></li>`).join('')}</ul>
          </details>
        </div>`;
}

// Point at (or tap) the chart to see the grade on that day.
function setupTrendHover(panel) {
  const hide = () => panel.querySelectorAll('.trend-cross, .trend-tip').forEach(el => { el.hidden = true; });

  const show = event => {
    const plot = event.target.closest('.trend-plot');
    if (!plot) { hide(); return; }
    const course = coursesById.get(plot.dataset.trend);
    const points = course ? trendPoints(course) : [];
    if (points.length < 2) return;

    const { first, last, x } = trendChart(points);
    const box = plot.getBoundingClientRect();
    const day = +first + ((event.clientX - box.left) / box.width) * (last - first);
    let hit = points[0];
    for (const p of points) if (+p.date <= day) hit = p;    // the newest change up to that day

    const cross = plot.querySelector('.trend-cross');
    const tip = plot.querySelector('.trend-tip');
    const at = x(hit.date);
    cross.style.setProperty('--x', `${at}%`);
    tip.style.setProperty('--x', `${at}%`);
    tip.classList.toggle('is-left', at > 50);               // stay inside the chart
    tip.textContent = `${round1(hit.percent)}% from ${monthDay(hit.date)}`;
    cross.hidden = false;
    tip.hidden = false;
  };

  panel.addEventListener('pointermove', show);
  panel.addEventListener('pointerdown', show);
  // A finger "leaves" as soon as it lifts, so after a tap the grade stays until the next tap.
  panel.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') hide(); });
  panel.addEventListener('pointercancel', hide);            // the tap turned out to be a scroll
}

/* =====================================================================
   Add to calendar: a .ics file, which every calendar app can open
   ===================================================================== */

// 2026-12-22T04:59:00Z -> "20261222T045900Z"
function icsTime(date) { return date.toISOString().replace(/[-:]|\.\d{3}/g, ''); }

// These characters mean something in a calendar file, so they need a \ in front.
function icsText(text) { return String(text).replace(/[\\;,]/g, ch => `\\${ch}`).replace(/\r?\n/g, '\\n'); }

// A line may only be 75 bytes long. Longer ones continue on the next line, after a space.
function icsFold(line) {
  const out = [];
  let part = '';
  let size = 0;
  for (const ch of line) {
    const bytes = new TextEncoder().encode(ch).length;
    if (size + bytes > 74) { out.push(part); part = ' '; size = 1; }
    part += ch;
    size += bytes;
  }
  out.push(part);
  return out.join('\r\n');
}

// Titles, course codes, dates and what each is worth. Never grades.
function calendarText(list, now) {
  const fake = DATA.meta.source === 'mock' ? 'MADE UP: ' : '';   // so test data can't pass for real dates
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ADHDiploma//Due dates//EN'];
  for (const a of list) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${icsText(a.id)}@adhdiploma`,      // the same every time, so adding it again updates it in most apps
      `DTSTAMP:${icsTime(now)}`,
      `DTSTART:${icsTime(toDate(a.dueAt))}`,
      `SUMMARY:${icsText(`${fake}${courseOf(a).code}: ${a.title}`)}`,
      `DESCRIPTION:${icsText(`${worthText(a)}. Copied from ADHDiploma on ${monthDay(now)}. It won't update itself.`)}`,
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(icsFold).join('\r\n')}\r\n`;
}

function downloadCalendar(now) {
  const list = openWork(now).upcoming;
  if (!list.length) {
    calendarNote = 'Nothing is due yet, so there’s nothing to add.';
    return;
  }
  const file = new Blob([calendarText(list, now)], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = `${viewer.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-due-dates.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60 * 1000);
  calendarNote = `Downloaded ${plural(list.length, 'due date')}. Open the file to add them to your calendar. `
    + 'It’s a one-time copy, so download it again if dates change.';
}

/* =====================================================================
   Print this week: one plain page. No grades, since it may go on a fridge.
   ===================================================================== */

function printWeekHTML(now) {
  const days = weekDays(now);
  const big = bigDates(now);
  const showClasses = canSee('schedule');
  const longDay = date => fmt({ weekday: 'long', month: 'short', day: 'numeric' }).format(date);

  const rows = days.map(day => `
        <tr>
          <th scope="row">${longDay(day.date)}</th>
          <td>${day.due.map(a => `<p><strong>${esc(a.title)}</strong><br>${esc(courseOf(a).code)}, ${formatClock(toDate(a.dueAt))}${isDone(a) ? ', done' : ''}</p>`).join('') || 'Nothing due'}</td>
          ${showClasses ? `<td>${day.classes.map(c => `<p>${timeRange(c.start, c.end)}<br>${esc(c.course.code)}${c.location ? `, ${esc(c.location)}` : ''}</p>`).join('') || 'No classes'}</td>` : ''}
        </tr>`).join('');

  return `
      <h1>${esc(viewer.name)}’s week: ${monthDay(days[0].date)} to ${monthDay(days[days.length - 1].date)}</h1>
      ${DATA.meta.source === 'mock' ? '<p><strong>Made-up data, for testing.</strong></p>' : ''}
      <table>
        <thead><tr><th scope="col">Day</th><th scope="col">Due</th>${showClasses ? '<th scope="col">Classes</th>' : ''}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${big.length ? `<h2>Big dates after this week</h2>
      <ul>${big.map(a => `<li>${longDue(toDate(a.dueAt))}: <strong>${esc(a.title)}</strong>, ${esc(courseOf(a).code)}</li>`).join('')}</ul>` : ''}
      <p class="print-foot">Printed ${monthDay(now)}. Dates can change after this.</p>`;
}

// Everything on the page is hidden while printing, except this sheet (see @media print in styles.css).
function printWeek(now) {
  let sheet = document.getElementById('print-sheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'print-sheet';
    document.body.appendChild(sheet);
  }
  sheet.innerHTML = printWeekHTML(now);
  document.body.classList.add('is-printing-week');
  window.addEventListener('afterprint', () => document.body.classList.remove('is-printing-week'), { once: true });
  window.print();
}
