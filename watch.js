/* =====================================================================
   ADHDiploma: watch.js (plays the video behind a "watch" button)
   ---------------------------------------------------------------------
   The Discord bot's button opens  watch.html#v=<the video's link>&n=<its name>
   "Open in Safari" adds            &t=<second to start at>&s=1

   Your TorBox key is inside that link. The part after # never goes to the
   website, only this page on your own device sees it.

   The browser itself plays the video, so what works depends on the browser.
   This file only draws the buttons. In Settings you can switch to the
   browser's own ones.
   ===================================================================== */
'use strict';

const REMEMBER = 'watch.now';        // in sessionStorage (this tab only): the video and where you are, for when the page reloads
const PLAYER = 'watch.player';       // in localStorage: 'native' when you picked the browser's own player
const HIDE_AFTER = 3000;             // the buttons fade after 3 seconds
const SKIP = 10;                     // seconds

const byId = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);
const player = byId('player'), video = byId('video'), menu = byId('menu'), seek = byId('seek');

// iPads say they're a Mac, but a Mac has no touch screen
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isPhone = isApple || /Android/.test(navigator.userAgent);

let link = '', name = '', startAt = 0, inSafari = false;

/* ---------- Which video ---------- */

function start() {
  const asked = new URLSearchParams(location.hash.slice(1)), saved = new URLSearchParams(remembered());
  const parts = asked.has('v') ? asked : saved;
  link = parts.get('v') ?? '';
  name = parts.get('n') || 'Your video';
  inSafari = parts.has('s');          // the "Open in Safari" button brought you here
  // The page was reloaded? Then go on where you were.
  startAt = Number((saved.get('v') === link && saved.get('t')) || parts.get('t')) || 0;

  // On a computer the address bar shows the whole link, so take it out. A phone only shows the site's name, and there
  // it has to stay: Discord's own "open in Safari" button opens whatever the address is.
  if (location.hash && (!isPhone || inSafari)) history.replaceState(null, '', location.pathname);

  openMenu(false);
  if (!/^https?:\/\//i.test(link)) {
    link = '';
    return say('Nothing to play yet. Use /torbox in Discord, and press a watch button there.');
  }
  byId('name').textContent = document.title = name;
  for (const a of all('.download')) a.href = link;
  byId('safari').hidden = !isApple || inSafari;
  byId('note').hidden = true;
  player.classList.remove('stopped');
  player.classList.add('loading');
  // #t= tells the browser where to start. A tiny bit after 0 makes an iPhone show the first picture instead of black.
  video.src = `${link}#t=${startAt || 0.001}`;
  remember();
  byId('safari').href = safariAddress();
  video.play().catch(() => {});       // many browsers want you to press play yourself
  draw();
  wake();
}

function remembered() { try { return sessionStorage.getItem(REMEMBER) ?? ''; } catch { return ''; } }
const secondNow = () => (video.ended ? 0 : Math.floor(video.currentTime || startAt));
function remember() {
  try { sessionStorage.setItem(REMEMBER, new URLSearchParams({ v: link, n: name, t: secondNow(), ...(inSafari && { s: 1 }) })); } catch { /* blocked. Then a reload starts over */ }
}

/* ---------- Play, skip, sound, full screen ---------- */

function playOrPause() {
  if (video.paused) video.play().catch(() => {}); else video.pause();
  wake();
}

const lengthOf = () => (Number.isFinite(video.duration) ? video.duration : 0);      // 0 = not known yet
const within = (x, low, high) => Math.min(Math.max(x, low), high);

function skip(seconds) {
  video.currentTime = within(video.currentTime + seconds, 0, lengthOf() || Infinity);
  wake();
}

function mute() {
  video.muted = !video.muted;
  if (!video.muted && video.volume === 0) video.volume = 0.5;
  wake();
}

const fullNow = () => document.fullscreenElement ?? document.webkitFullscreenElement;

async function fullScreen() {
  if (fullNow()) return (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
  try {
    if (document.fullscreenEnabled ?? document.webkitFullscreenEnabled) return await (player.requestFullscreen ?? player.webkitRequestFullscreen).call(player);
  } catch { /* then try it the iPhone way */ }
  // An iPhone only lets the video itself go full screen, and shows Apple's buttons there.
  try { video.webkitEnterFullscreen(); } catch {
    const safari = byId('safari').hidden ? '' : ' Press Open in Safari at the top.';
    say(video.readyState ? `This browser can’t do full screen.${safari}` : 'Press play first, then full screen.', { below: true });
  }
}

byId('play').addEventListener('click', playOrPause);
byId('back').addEventListener('click', () => skip(-SKIP));
byId('forward').addEventListener('click', () => skip(SKIP));
byId('mute').addEventListener('click', mute);
byId('full').addEventListener('click', fullScreen);
byId('volume').addEventListener('input', () => { video.volume = byId('volume').value; video.muted = video.volume === 0; });

/* ---------- Showing what's going on ---------- */

function clock(seconds) {
  const s = Math.floor(seconds), two = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

function label(id, text, key) {
  byId(id).setAttribute('aria-label', text);
  byId(id).title = `${text} (${key})`;
}

function draw() {
  const total = lengthOf(), at = dragging ? dragTo : video.currentTime;
  const percent = x => `${total ? within(x / total, 0, 1) * 100 : 0}%`;
  let loaded = 0;
  for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= at) loaded = video.buffered.end(i);
  seek.style.setProperty('--at', percent(at));
  seek.style.setProperty('--loaded', percent(loaded));
  seek.setAttribute('aria-valuemax', Math.floor(total));
  seek.setAttribute('aria-valuenow', Math.floor(at));
  seek.setAttribute('aria-valuetext', total ? `${clock(at)} of ${clock(total)}` : clock(at));
  byId('now').textContent = clock(at);
  byId('length').textContent = total ? `/ ${clock(total)}` : '';

  const quiet = video.muted || video.volume === 0;
  player.classList.toggle('playing', !video.paused);
  player.classList.toggle('muted', quiet);
  player.classList.toggle('full', Boolean(fullNow()));
  label('play', video.paused ? 'Play' : 'Pause', 'space');
  label('mute', quiet ? 'Sound on' : 'Mute', 'M');
  label('full', fullNow() ? 'Leave full screen' : 'Full screen', 'F');
  byId('volume').value = quiet ? 0 : video.volume;
}
for (const event of ['play', 'pause', 'timeupdate', 'durationchange', 'progress', 'volumechange', 'seeked']) video.addEventListener(event, draw);
for (const event of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(event, draw);
for (const event of ['waiting', 'seeking']) video.addEventListener(event, () => player.classList.add('loading'));
// 'suspend' is an iPhone that waits for you to press play
for (const event of ['canplay', 'playing', 'seeked', 'suspend', 'error']) video.addEventListener(event, () => player.classList.remove('loading'));
video.addEventListener('play', wake);
video.addEventListener('pause', wake);

/* ---------- The buttons come and go ---------- */

let hideTimer;
function wake() {
  player.classList.remove('idle');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(rest, HIDE_AFTER);
}
function rest() {
  const busy = video.paused || dragging || !menu.hidden || isNative() || player.querySelector('.controls :focus-visible');
  if (!busy) player.classList.add('idle');
}

// A mouse: click = play or pause, double click = full screen. A finger: tap = show or hide the buttons,
// and two quick taps on the left or right side skip 10 seconds.
let pointer = 'mouse', lastTap = -Infinity;
player.addEventListener('pointerdown', event => { pointer = event.pointerType; }, true);
player.addEventListener('pointermove', event => { if (event.pointerType === 'mouse') wake(); });
video.addEventListener('click', event => {
  if (!menu.hidden) return openMenu(false);
  if (isNative()) return;
  if (pointer === 'mouse') return playOrPause();
  const quick = event.timeStamp - lastTap < 350, side = event.clientX / innerWidth;
  lastTap = event.timeStamp;
  if (quick && side < 0.35) return skip(-SKIP);
  if (quick && side > 0.65) return skip(SKIP);
  if (player.classList.contains('idle')) wake(); else rest();
});
video.addEventListener('dblclick', () => { if (pointer === 'mouse' && !isNative()) fullScreen(); });
// Clicking a button with the mouse shouldn't select it, or the space bar would press it again
player.addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault(); });

/* ---------- The bar ---------- */

let dragging = false, dragTo = 0;
function follow(event) {
  const { left, width } = seek.getBoundingClientRect();
  const part = within((event.clientX - left) / width, 0, 1);
  dragTo = part * lengthOf();
  byId('tip').textContent = clock(dragTo);
  seek.style.setProperty('--tip', `${part * 100}%`);
}
function drag(on) {
  dragging = on;
  seek.classList.toggle('dragging', on);
  draw();
  wake();
}
seek.addEventListener('pointerdown', event => {
  if (!lengthOf() || event.button) return;
  seek.setPointerCapture(event.pointerId);
  follow(event);
  drag(true);
});
seek.addEventListener('pointermove', event => { follow(event); if (dragging) draw(); });
// It only jumps when you let go. Otherwise it would load every spot on the way.
seek.addEventListener('pointerup', () => { if (dragging) { video.currentTime = dragTo; drag(false); } });
seek.addEventListener('pointercancel', () => drag(false));

/* ---------- Keyboard ---------- */

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !menu.hidden) { openMenu(false); return byId('settings').focus(); }
  if (!link || isNative() || event.ctrlKey || event.metaKey || event.altKey || player.classList.contains('stopped')) return;
  const onButton = event.target.closest('button, a'), onVolume = event.target === byId('volume');
  const louder = by => { video.volume = within(video.volume + by, 0, 1); video.muted = false; wake(); };
  const keys = {
    ' ': onButton ? null : playOrPause, k: playOrPause, m: mute, f: fullScreen,
    ArrowLeft: onVolume ? null : () => skip(-SKIP), ArrowRight: onVolume ? null : () => skip(SKIP),
    ArrowUp: onVolume ? null : () => louder(0.1), ArrowDown: onVolume ? null : () => louder(-0.1),
  };
  const work = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!work) return wake();           // Tab, for example: show the buttons
  event.preventDefault();
  work();
});

/* ---------- Settings ---------- */

function openMenu(open) {
  menu.hidden = !open;
  byId('settings').setAttribute('aria-expanded', open);
  wake();
}
byId('settings').addEventListener('click', () => openMenu(menu.hidden));

function setSpeed(speed) {
  video.defaultPlaybackRate = video.playbackRate = speed;
  for (const button of all('[data-speed]')) button.setAttribute('aria-pressed', Number(button.dataset.speed) === speed);
}
for (const button of all('[data-speed]')) button.addEventListener('click', () => setSpeed(Number(button.dataset.speed)));

function isNative() { return player.classList.contains('native'); }
function setPlayer(which) {
  player.classList.toggle('native', which === 'native');
  video.controls = which === 'native';
  for (const button of all('[data-player]')) button.setAttribute('aria-pressed', button.dataset.player === which);
}
for (const button of all('[data-player]')) button.addEventListener('click', () => {
  setPlayer(button.dataset.player);
  setSpeed(1);                        // the other player may not show that it's faster
  try { localStorage.setItem(PLAYER, button.dataset.player); } catch { /* blocked. Then it's only for now */ }
  openMenu(false);
});

/* ---------- Out of Discord, into Safari ---------- */

// "x-safari-" in front of an address opens it in Safari itself, from any app. Apple doesn't promise that it
// works, so when nothing happens there's another way.
const pageAddress = () => `${location.origin}${location.pathname}#${new URLSearchParams({ v: link, n: name, t: secondNow(), s: 1 })}`;
const safariAddress = () => `x-safari-${pageAddress()}`;
byId('safari').addEventListener('click', () => {
  video.pause();
  byId('safari').href = safariAddress();      // so Safari starts where you are now
  setTimeout(() => {
    if (!document.hidden) say('Didn’t open? Press the compass or the share button of this browser. Or copy this page, and paste it in Safari.', { below: true, page: true });
  }, 2500);
});

/* ---------- Texts ---------- */

// Shows a text: instead of the video, or as a strip below it when that's still there.
// page: with a button to copy this page's address, instead of the buttons for the video
function say(text, { below = false, page = false } = {}) {
  byId('text').textContent = text;
  byId('note').className = below ? 'hint' : 'message';
  byId('note').hidden = false;
  byId('actions').hidden = !link;
  byId('copy-page').hidden = !page;
  for (const button of all('#actions .download, #actions .copy')) button.hidden = page;
  if (below) return;
  player.classList.add('stopped');
  openMenu(false);
}
byId('close').addEventListener('click', () => { byId('note').hidden = true; });

async function copy(button, text, done) {
  const before = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = done; } catch { button.textContent = 'Couldn’t copy it'; }
  setTimeout(() => { button.textContent = before; }, 4000);
}
for (const button of all('.copy')) button.addEventListener('click', () => copy(button, link, 'Copied. In VLC: Open Network Stream'));
byId('copy-page').addEventListener('click', () => copy(byId('copy-page'), pageAddress(), 'Copied. Paste it in Safari'));

video.addEventListener('error', () => {
  if (link) say('This video doesn’t play here. Your browser may not know this kind of file, or the link is too old: they stop working after about 3 hours. Then use /torbox again.');
});

// Some files only play halfway: a browser that doesn't know the picture still plays the sound, and the other way round.
video.addEventListener('loadedmetadata', () => {
  if (!video.videoWidth) say('Your browser can play the sound of this one, but not the picture. It works in VLC.', { below: true });
});
video.addEventListener('ended', remember);
let soundChecked = '';
video.addEventListener('timeupdate', () => {
  if (secondNow() % 5 === 0) remember();
  let played = 0;
  for (let i = 0; i < video.played.length; i++) played += video.played.end(i) - video.played.start(i);
  if (played < 5 || soundChecked === link) return;
  soundChecked = link;                // look once for each video
  if (video.webkitAudioDecodedByteCount === 0) say('No sound? Your browser may not know this file’s kind of sound. It works in VLC.', { below: true });
});

/* ---------- Go ---------- */

if (isApple) byId('native-name').textContent = 'Apple’s own';
setSpeed(1);
let picked = null;
try { picked = localStorage.getItem(PLAYER); } catch { /* blocked */ }
setPlayer(picked === 'native' ? 'native' : 'mine');
window.addEventListener('hashchange', () => { if (location.hash) start(); });      // another video in the same tab
start();
