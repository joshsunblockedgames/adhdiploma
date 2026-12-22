/* =====================================================================
   ADHDiploma: sync.js (done ticks, shared between devices)
   ---------------------------------------------------------------------
   The rest of the site is files that publish.bat uploads. Ticks change
   all day, on different devices, so they go through a small server
   (sync/worker.js, on a free Cloudflare account).

   The server can't read them:
     - This page scrambles everything with AES-256-GCM before sending it.
     - The keys are inside each person's own locked copy, so only their
       password gets them out.
     - The server does see when something was sent and how long it is.

   All of this is optional. Until you run sync\setup-sync.bat, ticks stay on
   each device.

   Messages with Mom and Dad used to be in here too. That code is kept in
   reference/messages, in case you want them back.

   This file only defines functions. app.js calls setupSync() at the start.
   ===================================================================== */
'use strict';

const SYNC_SECONDS = 30;           // how often an open page asks for anything new
const TICKS_KEY = 'dash.ticks';    // every tick with its time, on this device
const SYNC_KEY = 'adhd.sync';      // the copy on your PC keeps its sync keys here

let sync = null;                   // { url, who, token, keys }, or null when syncing is off
let syncWorkedAt = null;           // when the last sync worked
let syncProblem = '';              // what went wrong with the last one, in plain words
let syncBusy = false;
let syncAgain = false;             // something changed during a sync, so do one more after it
let ticks = {};                    // id -> [1 = done or 0 = not done, when it was changed]
let ticksVersion = 0;              // the server's number for the newest ticks this page has seen
let tickTimer = null;

function syncIsOn() { return !!sync; }

/* =====================================================================
   Start-up
   ===================================================================== */

function setupSync() {
  const isStudent = !DATA.parentLogin;
  sync = DATA.sync || (isStudent ? savedSync() : null);   // online the keys are in the unlocked data
  if (sync && !sync.url) sync = null;                     // you turned it off
  if (isStudent) {
    loadTicks();
    renderSyncCard();
  }

  syncNow();
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, SYNC_SECONDS * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
}

// Get what's new, and send what the server doesn't have yet. Only one runs at a time.
async function syncNow() {
  if (!sync) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true;
  try {
    // "after" is for messages, which the server can still do. Nothing is newer than this, so it sends none.
    const state = await askServer('GET', `/state?after=999999999&v=${ticksVersion}`);
    if (state.status !== 200) throw new Error(problemText(state));
    if (sync.who === 'student') {
      await shareTicks(state.ticks);
      await updateReminders(state.reminders);        // reminders.js: they leave out what's ticked off
    } else {
      await showTicks(state.ticks);
    }
    syncWorkedAt = new Date();
    syncProblem = '';
  } catch (err) {
    // A failed fetch throws a TypeError with a different text in every browser.
    syncProblem = err instanceof TypeError ? 'Can’t reach the sync server. It tries again by itself.' : err.message;
  }
  syncBusy = false;
  renderSyncCard();
  renderRemindersCard();
  if (syncAgain) { syncAgain = false; syncNow(); }
}

// Returns the server's answer, with its status number: { status: 200, ... }
async function askServer(method, path, body) {
  const response = await fetch(sync.url + path, {
    method,
    cache: 'no-store',
    headers: { Authorization: `Bearer ${sync.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ...await response.json(), status: response.status };
}

function problemText(answer) {
  if (answer.status === 401) {
    return sync.who === 'student'
      ? 'The sync keys on this device are out of date. Close ADHDiploma and open it again. If that doesn’t help, run publish\\publish.bat on your PC.'
      : 'This page is out of date. Close it and open it again.';
  }
  return answer.message || 'The sync server had a problem. It tries again by itself.';
}

/* =====================================================================
   Scrambling (AES-256-GCM)
   ===================================================================== */

// `label` isn't secret, but it's sealed in with the rest. That way the server can't pass
// something else off as your ticks.
async function scramble(key, value, label) {
  const iv = crypto.getRandomValues(new Uint8Array(12));       // a new random start every time
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(label) },
    await gcmKey(key, 'encrypt'),
    new TextEncoder().encode(JSON.stringify(value)));
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(sealed))}`;
}

// Throws if the key or the label is wrong, or if anything was changed on the way.
async function unscramble(key, text, label) {
  const [iv, sealed] = text.split('.').map(base64ToBytes);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(label) },
    await gcmKey(key, 'decrypt'), sealed);
  return JSON.parse(new TextDecoder().decode(plain));
}

function gcmKey(key, use) { return crypto.subtle.importKey('raw', base64ToBytes(key), 'AES-GCM', false, [use]); }

/* =====================================================================
   Done ticks
   ---------------------------------------------------------------------
   Every tick is kept with the time you changed it. When two devices
   disagree about one, the newest change wins.
   ===================================================================== */

function loadTicks() {
  try { ticks = JSON.parse(storageGet(TICKS_KEY) || '{}'); } catch (e) { ticks = {}; }
  // Ticks from before syncing existed have no time. 0 means "older than anything".
  for (const id of doneSet) if (!ticks[id]) ticks[id] = [1, 0];
}

function saveTicks() { storageSet(TICKS_KEY, JSON.stringify(ticks)); }

// app.js calls this when you tick or untick something.
function tickChanged(id, ticked) {
  const before = ticks[id] ? ticks[id][1] : 0;
  ticks[id] = [ticked ? 1 : 0, Math.max(Date.now(), before + 1)];   // newer than before, even if a clock is off
  saveTicks();
  clearTimeout(tickTimer);
  tickTimer = setTimeout(syncNow, 1000);     // wait a second, in case you're ticking several
}

// Two sets of ticks into one: for each item, the newest change wins.
function combineTicks(a, b) {
  const both = { ...a };
  for (const [id, tick] of Object.entries(b)) {
    if (!both[id] || tick[1] > both[id][1] || (tick[1] === both[id][1] && tick[0] > both[id][0])) both[id] = tick;
  }
  return both;
}

function sameTicks(a, b) {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length
    && ids.every(id => b[id] && a[id][0] === b[id][0] && a[id][1] === b[id][1]);
}

function doneIds(someTicks) { return Object.keys(someTicks).filter(id => someTicks[id][0]); }

// Yours: combine the server's ticks with this device's, and send the result back if it's new.
// `saved` is the server's copy, { v, body }. There's no body if this page already has version v,
// and saved is null if nothing was ever sent.
let serverTicks = {};
async function shareTicks(saved) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (saved && saved.body) {
      try { serverTicks = await unscramble(sync.keys.ticks, saved.body, 'ticks'); }
      catch (e) { serverTicks = {}; }        // locked with older keys that are gone, so this device's ticks replace it
    }
    ticksVersion = saved ? saved.v : 0;

    const both = combineTicks(ticks, serverTicks);
    if (!sameTicks(both, ticks)) {           // another device ticked something
      ticks = both;
      saveTicks();
      const done = new Set(doneIds(ticks));
      storageSet('dash.done', JSON.stringify([...done]));
      useDoneSet(done);                      // parent.js
      renderTimeSensitive();
    }
    if (sameTicks(both, serverTicks)) return;

    const answer = await askServer('PUT', '/ticks', { v: ticksVersion, body: await scramble(sync.keys.ticks, both, 'ticks') });
    if (answer.status === 200) {
      serverTicks = { ...both };             // a copy, because `both` can be the same object as `ticks`, and that one changes
      ticksVersion = answer.v;
      return;
    }
    if (answer.status !== 409) throw new Error(problemText(answer));
    saved = answer.ticks;                    // another device got there first, so combine with its copy
    serverTicks = {};
  }
}

// A parent's: show what's ticked. Nothing is saved on their device.
async function showTicks(saved) {
  if (!saved || !saved.body || !sync.keys.ticks) return;
  let theirs;
  try { theirs = await unscramble(sync.keys.ticks, saved.body, 'ticks'); }
  catch (e) { return; }                      // still locked with older keys. The page keeps saying "may be done"
  ticksVersion = saved.v;
  viewer.hasTicks = true;                    // the page can now say "not marked done"
  useDoneSet(new Set(doneIds(theirs)));
  renderTimeSensitive();
}

/* =====================================================================
   Settings: the "Sync" card (only you get it)
   ---------------------------------------------------------------------
   Online, the sync keys come out of your unlocked copy. The copy on your PC
   isn't locked, so publish.bat leaves the keys next to it in data/sync.js,
   locked with your site password. Type it once and this browser remembers
   the sync keys. It never remembers the password.
   ===================================================================== */

// The keys this browser saved, unless publish.bat has made newer ones since
function savedSync() {
  try {
    const saved = JSON.parse(storageGet(SYNC_KEY) || 'null');
    const file = window.DASHBOARD_SYNC;
    return saved && file && saved.updatedAt === file.updatedAt ? saved : null;
  } catch (e) {
    return null;
  }
}

function renderSyncCard() {
  if (DATA.parentLogin) return;
  const card = document.getElementById('sync-card');
  const onPc = !window.DASHBOARD_ENCRYPTED;
  const locked = onPc && !sync && window.DASHBOARD_SYNC;
  card.hidden = false;

  // The password box is on screen: leave it alone while you type.
  if (locked && card.querySelector('form')) return;

  let body;
  if (locked) {
    body = `
      <p class="muted">Type your site password once, so this browser can share your ticks with your
        other devices. The password isn’t saved.</p>
      <form class="sync-form">
        <label class="field"><span>Site password</span>
          <input type="password" autocomplete="current-password" required></label>
        <button class="button" type="submit">Turn on sync</button>
      </form>
      <p class="lock-error" role="alert"></p>`;
  } else if (!sync) {
    body = `
      <p class="muted">Off. Your done ticks stay on each device. To turn it on, run <code>sync\\setup-sync.bat</code> on your PC once, then
        <code>publish\\publish.bat</code>.</p>`;
  } else {
    const when = syncWorkedAt ? `Last synced: ${friendlyWhen(syncWorkedAt, new Date())}` : 'Connecting…';
    body = `
      <p class="muted">Your done ticks are shared between your devices. The server in the middle can’t read them.</p>
      <p>${syncProblem ? esc(syncProblem) : when}</p>
      ${onPc ? '<button type="button" class="link-button" data-stop-sync>Stop syncing in this browser</button>' : ''}`;
  }
  card.innerHTML = `<h3>Sync</h3>${body}`;

  card.querySelector('form')?.addEventListener('submit', unlockSync);
  card.querySelector('[data-stop-sync]')?.addEventListener('click', () => { storageRemove(SYNC_KEY); location.reload(); });
}

async function unlockSync(event) {
  event.preventDefault();
  const file = window.DASHBOARD_SYNC;
  const card = document.getElementById('sync-card');
  const button = card.querySelector('button');
  button.disabled = true;
  button.textContent = 'Unlocking…';
  try {
    const keys = await decryptData(file, await deriveKey(card.querySelector('input').value, file));   // app.js
    sync = { ...keys, updatedAt: file.updatedAt };
    storageSet(SYNC_KEY, JSON.stringify(sync));
    renderSyncCard();
    renderRemindersCard();
    syncNow();
  } catch (e) {
    button.disabled = false;
    button.textContent = 'Turn on sync';
    card.querySelector('.lock-error').textContent = 'That password didn’t work. Check it and try again.';
    card.querySelector('input').select();
  }
}
