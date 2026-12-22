/* =====================================================================
   ADHDiploma: reminders.js (notifications on your phone)
   ---------------------------------------------------------------------
   Reminds you the evening before something is due, and again a few hours
   before, unless you've ticked it off. It works while ADHDiploma is closed:

     1. This page works out the whole list of reminders ahead of time and
        scrambles the text, so nobody on the way can read it.
     2. Your sync server (sync/worker.js) keeps the list and an alarm clock.
     3. At the right time it sends one to your phone, through Apple or Google.
     4. The phone wakes up sw.js, which unscrambles the text and shows it.

   Tick something off on any device and a new list goes to the server, without
   it. After the morning refresh your PC sends a new list too
   (publish/send-reminders.js), so you don't have to open the app for that.

   Part 1 is the rules. Your PC uses those too, so it can't use anything from
   app.js. Parts 2 and 3 are only for the page. Only you get this: parents
   can't have reminders.
   ===================================================================== */
'use strict';

/* ---------- Settings you can change ---------- */

const REMIND_EVENING_HOUR = 19;      // the evening before: 19 = 7 PM
const REMIND_HOURS_BEFORE = 3;       // and again this many hours before it's due...
const REMIND_NOT_BEFORE_HOUR = 8;    // ...but not earlier than 8 AM
const REMIND_DAYS_AHEAD = 60;        // how far ahead the list goes

/* =====================================================================
   1. The rules: which reminders, when, and what they say
   ===================================================================== */

// Gives back [{ at, until, title, body, tag }, ...], soonest first. Times are in milliseconds.
//   at       when to send it
//   until    after this it's no use any more (your phone was off, for example)
//   doneIds  the ids you ticked off
function buildReminders(data, doneIds, now) {
  const timeZone = data.meta?.timezone || 'America/Toronto';
  const HOUR = 3600000;
  const DAY = 24 * HOUR;

  // What the clock on your wall says at a moment, written down as if it were London time
  const wallFormat = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const wallTime = time => {
    const p = {};
    for (const { type, value } of wallFormat.formatToParts(time)) p[type] = Number(value);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  const dayOf = time => Math.floor(wallTime(time) / DAY);
  // The other way round: 7 PM on some day -> a moment. The second step is for the days the clocks change.
  const momentAt = (day, hour) => {
    const wanted = day * DAY + hour * HOUR;
    let time = wanted;
    for (let step = 0; step < 2; step++) time += wanted - wallTime(time);
    return time;
  };
  const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  const clock = time => clockFormat.format(time).replace(/\s/g, ' ');       // some browsers put an odd space before PM

  const short = text => {
    const letters = [...String(text || 'Untitled')];
    return letters.length > 80 ? `${letters.slice(0, 79).join('')}…` : letters.join('');
  };

  const codes = new Map((data.courses || []).map(c => [c.id, c.code]));
  const done = new Set(doneIds);
  const groups = new Map();          // things that need a reminder at the same moment share one
  const add = (kind, at, until, work) => {
    if (at <= now || at > now + REMIND_DAYS_AHEAD * DAY) return;
    const tag = `${kind}-${at}`;
    if (!groups.has(tag)) groups.set(tag, { kind, at, until, tag, works: [] });
    const group = groups.get(tag);
    group.until = Math.max(group.until, until);
    group.works.push(work);
  };

  for (const a of data.assignments || []) {
    if (!a.dueAt || a.status === 'submitted' || a.status === 'graded' || done.has(a.id)) continue;
    // A date with no time counts as the middle of the day, like everywhere on the site
    const due = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(a.dueAt) ? `${a.dueAt}T12:00:00Z` : a.dueAt);
    if (Number.isNaN(due)) continue;
    const work = { title: short(a.title), course: codes.get(a.courseId) || 'Unknown course', due };

    // The evening before. It says "tomorrow", so it stops being right at midnight.
    const dueDay = dayOf(due);
    add('evening', momentAt(dueDay - 1, REMIND_EVENING_HOUR), momentAt(dueDay, 0), work);

    // A few hours before. Too early in the morning? Then later, if that still leaves you an hour.
    let before = due - REMIND_HOURS_BEFORE * HOUR;
    before = Math.max(before, momentAt(dayOf(before), REMIND_NOT_BEFORE_HOUR));
    if (due - before >= HOUR) add('before', before, due, work);
  }

  return [...groups.values()].sort((a, b) => a.at - b.at || (a.tag < b.tag ? -1 : 1)).map(({ kind, at, until, tag, works }) => {
    works.sort((a, b) => a.due - b.due || (a.title < b.title ? -1 : 1));
    const [first] = works;
    const sameTime = works.every(w => w.due === first.due);
    const when = kind === 'evening' ? 'due tomorrow' : sameTime ? `due at ${clock(first.due)}` : 'due soon';

    if (works.length === 1) {
      const title = `${when[0].toUpperCase()}${when.slice(1)}: ${first.title}`;
      return { at, until, tag, title, body: kind === 'evening' ? `${first.course}, ${clock(first.due)}` : `${first.course}. Not ticked off yet.` };
    }
    const lines = works.slice(0, 5).map(w => `${w.title} (${w.course}), ${clock(w.due)}`);
    if (works.length > 5) lines.push(`and ${works.length - 5} more`);
    return { at, until, tag, title: `${works.length} things ${when}`, body: lines.join('\n') };
  });
}

// How new the school data is, so an old page can't replace a newer list. Null means there's nothing
// to send: no refresh has worked yet, or it's the made-up data.
function remindersMadeFrom(data) {
  const time = Date.parse(data.meta?.lastSuccessfulRefresh);
  return data.meta?.source === 'mock' || Number.isNaN(time) ? null : time;
}

// publish/send-reminders.js loads this file with Node, and stops reading here.
if (typeof module !== 'undefined') module.exports = { buildReminders, remindersMadeFrom };

/* =====================================================================
   2. Talking to the server and to your phone
   ===================================================================== */

const REMINDERS_KEY = 'dash.reminders';   // 'on' if you turned reminders on, on this device
let reminderServer = null;       // what the server said: { key, phones: [{ id, problem }], madeFrom, stamp }
let reminderServerIsOld = false; // the server works, but doesn't know about reminders yet
let thisPhone = null;            // this browser's push subscription, or null
let thisPhoneId = null;          // the name the server uses for it
let phoneChecked = null;         // finishes once we know if this browser is subscribed
let reminderProblem = '';
let reminderNote = '';
let remindersBusy = false;

function setupReminders() {
  if (DATA.parentLogin) return;
  phoneChecked = findThisPhone().catch(() => {}).then(renderRemindersCard);
  document.getElementById('reminders-card').addEventListener('click', e => {
    const button = e.target.closest('[data-reminders]');
    if (!button || remindersBusy) return;
    useReminderButton({ on: turnOnReminders, off: turnOffReminders, test: testReminder }[button.dataset.reminders]);
  });
}

async function useReminderButton(work) {
  remindersBusy = true;
  reminderProblem = reminderNote = '';
  renderRemindersCard();
  try { await work(); } catch (err) {
    reminderProblem = err instanceof TypeError ? 'Can’t reach the sync server. Try again in a moment.' : err.message;
  }
  remindersBusy = false;
  renderRemindersCard();
}

function canHavePush() {
  return location.protocol !== 'file:' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// Did this browser subscribe earlier?
async function findThisPhone() {
  if (!canHavePush()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  await usePhone(await registration?.pushManager.getSubscription());
}

async function usePhone(subscription) {
  thisPhone = subscription || null;
  thisPhoneId = null;
  if (!subscription) return;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
  thisPhoneId = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function base64UrlToBytes(text) { return base64ToBytes(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')); }

// You turned reminders on here, and nothing has turned them off since. (This doesn't need the server.)
function wantsReminders() {
  return storageGet(REMINDERS_KEY) === 'on' && canHavePush() && Notification.permission === 'granted' && !!thisPhone;
}

// Subscribed with a different server's key? Then that server's messages won't arrive here.
function phoneFitsServer() {
  const key = thisPhone?.options.applicationServerKey;
  return !!key && !!reminderServer && bytesToBase64(new Uint8Array(key)) === bytesToBase64(base64UrlToBytes(reminderServer.key));
}

function remindersAreOn() { return wantsReminders() && phoneFitsServer(); }

/* ---------- The key for the text ---------- */

// A key of its own, made from your sync key. Your phone has to keep this one where sw.js can reach it,
// and it opens nothing except reminders.
async function reminderKey() { return bytesToBase64(await keyedHash(sync.keys.ticks, 'reminders')); }

// HMAC-SHA256: only someone with the key can make the same hash
async function keyedHash(key, text) {
  const hmacKey = await crypto.subtle.importKey('raw', base64ToBytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(text)));
}

// sw.js can't read localStorage, so the key goes in IndexedDB, the browser's other storage.
// Pass null to remove it.
function saveKeyForPhone(key) {
  return new Promise((done, failed) => {
    const open = indexedDB.open('adhdiploma', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => failed(new Error('This browser wouldn’t save the key for reminders.'));
    open.onsuccess = () => {
      const change = open.result.transaction('keys', 'readwrite');
      if (key) change.objectStore('keys').put(key, 'reminders');
      else change.objectStore('keys').delete('reminders');
      change.oncomplete = () => { open.result.close(); done(); };
      change.onerror = () => { open.result.close(); failed(new Error('This browser wouldn’t save the key for reminders.')); };
    };
  });
}

/* ---------- On, off and a test ---------- */

async function turnOnReminders() {
  // Phones only allow this question right after a tap.
  if (await Notification.requestPermission() !== 'granted') return;       // the card says what to do then

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  await usePhone(subscription);
  if (subscription && !phoneFitsServer()) { await subscription.unsubscribe(); subscription = null; }
  try {
    subscription = subscription || await registration.pushManager.subscribe({
      userVisibleOnly: true,         // a promise that every message shows a notification
      applicationServerKey: base64UrlToBytes(reminderServer.key),
    });
  } catch (e) {
    throw new Error(`This browser didn’t allow it (${e.name}).`);
  }
  await usePhone(subscription);
  await saveKeyForPhone(await reminderKey());
  await tellServerAboutPhone();
  storageSet(REMINDERS_KEY, 'on');
  syncNow();                         // sends the list
}

async function tellServerAboutPhone() {
  const { endpoint, keys } = thisPhone.toJSON();
  const answer = await askServer('PUT', '/phones', { address: endpoint, p256dh: keys.p256dh, auth: keys.auth });
  if (answer.status !== 200) throw new Error(problemText(answer));
  reminderServer.phones = [...reminderServer.phones.filter(p => p.id !== answer.id), { id: answer.id, problem: null }];
}

async function turnOffReminders() {
  if (storageGet(REMINDERS_KEY) !== 'on' && !thisPhone) return;
  storageRemove(REMINDERS_KEY);
  await saveKeyForPhone(null).catch(() => {});
  const phone = thisPhone;
  await usePhone(null);
  if (!phone) return;
  await phone.unsubscribe().catch(() => {});       // from here on nothing can arrive, even if the server isn't told
  if (sync) await askServer('POST', '/phones/off', { address: phone.endpoint });
}

async function testReminder() {
  const message = { title: 'Reminders work', body: 'This is what one looks like. The real ones say what’s due.', tag: 'test' };
  const answer = await askServer('POST', '/phones/test',
    { address: thisPhone.endpoint, body: await scramble(await reminderKey(), message, 'reminder') });
  if (answer.status !== 200) throw new Error(problemText(answer));
  reminderNote = 'It’s on its way. Close ADHDiploma now and lock your phone: it arrives in about a minute.';
}

/* ---------- Keeping the server's list right ---------- */

function myReminders() {
  return buildReminders(previewing() ? ownData : DATA, doneIds(ticks), Date.now());     // parent.js, sync.js
}

// sync.js calls this after every sync, with what the server said about reminders.
async function updateReminders(server) {
  reminderServer = server || null;
  reminderServerIsOld = !server;
  if (!server) return;
  await phoneChecked;
  try {
    // A new password, or a reminder that bounced, makes the server forget phones. Sign up again.
    if (remindersAreOn() && !server.phones.some(p => p.id === thisPhoneId)) {
      await saveKeyForPhone(await reminderKey());
      await tellServerAboutPhone();
    }

    const madeFrom = remindersMadeFrom(previewing() ? ownData : DATA);
    if (!server.phones.length || madeFrom === null || madeFrom < server.madeFrom) return;
    const list = myReminders();
    const key = await reminderKey();
    const stamp = bytesToBase64(await keyedHash(key, JSON.stringify(list)));
    if (stamp === server.stamp && madeFrom === server.madeFrom) return;      // it already has this exact list

    const sealed = [];
    for (const { at, until, title, body, tag } of list) {
      sealed.push({ at, until, body: await scramble(key, { title, body, tag }, 'reminder') });
    }
    const answer = await askServer('PUT', '/reminders', { madeFrom, stamp, list: sealed });
    if (answer.status !== 200 && answer.status !== 409) throw new Error(problemText(answer));    // 409: it has a newer list
    if (answer.status === 200) Object.assign(server, { madeFrom, stamp });
    reminderProblem = '';
  } catch (err) {
    reminderProblem = 'Your newest reminders couldn’t be saved. It tries again by itself.';
  }
}

/* =====================================================================
   3. Settings: the "Reminders" card (only you get it)
   ===================================================================== */

let drawnReminders = '';

function renderRemindersCard() {
  if (DATA.parentLogin) return;
  const card = document.getElementById('reminders-card');
  card.hidden = false;
  const html = `<h3>Reminders</h3>${remindersCardBody()}`;
  if (html === drawnReminders) return;             // nothing changed, so leave the buttons (and the focus) alone
  drawnReminders = html;
  card.innerHTML = html;
}

function remindersCardBody() {
  const text = words => `<p class="muted">${words}</p>`;
  const what = `A notification at ${hourName(REMIND_EVENING_HOUR)} the evening before something is due, and again about ${REMIND_HOURS_BEFORE} hours before,
    unless you’ve ticked it off. They arrive even when ADHDiploma is closed.`;

  if (!syncIsOn()) return text(`${what} They go through your sync server, so turn on Sync first.`);
  if (location.protocol === 'file:') return text(`${what} Turn them on in ADHDiploma on your phone: Settings, then Reminders.`);
  if (isIPhoneOrIPad() && installState() !== 'installed') {
    return text(`${what} On an iPhone they only work from your home screen. Add ADHDiploma to it (just above), open it from there, and come back here.`);
  }
  if (!canHavePush()) {
    return text(isIPhoneOrIPad() ? 'Reminders need iOS 16.4 or newer. Update your iPhone first.' : 'This browser can’t show reminders. Try Chrome or Edge.');
  }
  if (reminderServerIsOld) {
    return text(`${what} Your sync server needs an update for this. On your PC, run <code>sync\\setup-sync.bat</code> and choose U.`);
  }
  if (Notification.permission === 'denied') {
    return text(isIPhoneOrIPad()
      ? 'Notifications are blocked for ADHDiploma. To allow them, open the iPhone’s Settings, tap Notifications, then ADHDiploma.'
      : 'Notifications are blocked for this site. Allow them in your browser’s site settings, then reload this page.');
  }

  if (!reminderServer) return text(`${wantsReminders() ? 'On for this device.' : what} ${esc(syncProblem || 'Connecting…')}`);

  const problem = reminderProblem ? `<p class="lock-error" role="alert">${esc(reminderProblem)}</p>` : '';
  const button = (name, label, look = '') =>
    `<button type="button" class="button ${look}" data-reminders="${name}" ${remindersBusy ? 'disabled' : ''}>${label}</button>`;

  if (!remindersAreOn()) {
    // On, but the phone dropped it? That can happen after an update, or after clearing the browser's data.
    const stopped = !remindersBusy && storageGet(REMINDERS_KEY) === 'on' ? '<p><strong>Reminders stopped on this device.</strong> Turn them on again below.</p>' : '';
    return `${stopped}${text(`${what} The names show on your lock screen. On the way there they’re scrambled, so the server, Apple and Google can’t read them.`)}
      ${problem}<div class="reminder-buttons">${button('on', remindersBusy ? 'Turning on…' : 'Turn on reminders')}</div>`;
  }

  // The last one didn't arrive? Then the server knows why.
  const bounced = reminderServer.phones.find(p => p.id === thisPhoneId)?.problem;
  const madeUp = (previewing() ? ownData : DATA).meta.source === 'mock';
  const [next] = madeUp ? [] : myReminders();
  const status = madeUp
    ? 'These assignments are made up, so you won’t get reminders about them. You can still send a test.'
    : next ? `Next one: ${friendlyDue(new Date(next.at), new Date())}, “${esc(next.title)}”.` : 'Nothing to remind you about right now.';
  return `
      <p><strong>On for this device.</strong> ${status}</p>
      ${text(what)}
      ${bounced ? `<p class="lock-error" role="alert">The last one couldn’t be delivered (${esc(bounced)}).</p>` : ''}
      ${reminderNote ? `<p role="status">${esc(reminderNote)}</p>` : ''}
      ${problem}
      <div class="reminder-buttons">${button('test', 'Send a test')}${button('off', 'Turn off on this device', 'button-quiet')}</div>`;
}

function hourName(hour) { return `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`; }     // 19 -> "7 PM"
