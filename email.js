/* =====================================================================
   ADHDiploma: email.js (the Email tab, and "Important email" on Home)
   ---------------------------------------------------------------------
   Shows what refresh/check-email.js found in your Outlook: a short summary of
   each email, with the important ones first. That program only reads your
   mail. Nothing here can answer, move or delete an email.

   Where the emails come from:
     on your PC   data/emails.js, which refresh/check-email.js writes
     online       your own locked copy (publish.ps1 puts them in there)
   Made-up emails come from data/mock-data.js.

   Only you get this. publish.ps1 never puts emails in Mom's or Dad's copy,
   and they don't have the tab.

   This file only defines functions. app.js calls renderEmail().
   ===================================================================== */
'use strict';

const EMAILS_ON_HOME = 3;        // Home shows at most this many important ones

// The emails and when they were checked, or null if Outlook was never connected.
//   checkedAt   when it last worked
//   error       what went wrong if the newest try didn't work
//   days        how many days back it looked
//   overview    a sentence or two about all of them
//   leftOut     how many ads and newsletters aren't in the list
//   list        the emails: { id, from, subject, receivedAt, important, summary, todo, url }
function emailData() {
  const email = DATA.email;
  return viewer.canEdit && email && Array.isArray(email.list) ? email : null;
}

// Newest first
function emailsWhere(test) {
  return (emailData()?.list || []).filter(test).sort((a, b) => (toDate(b.receivedAt) || 0) - (toDate(a.receivedAt) || 0));
}

function emailSubjectHTML(mail) {
  const url = safeUrl(mail.url);
  const subject = mail.subject || 'No subject';
  return url ? outsideLink(url, subject) : esc(subject);      // outsideLink is in instructions.js
}

function emailHTML(mail, now) {
  const at = toDate(mail.receivedAt);
  return `
    <li class="mail">
      <p class="mail-head"><span>${esc(mail.from || 'Sender not available')}</span><span>${at ? friendlyWhen(at, now) : 'Time not available'}</span></p>
      <h3>${emailSubjectHTML(mail)}</h3>
      ${mail.summary ? `<p>${esc(mail.summary)}</p>` : ''}
      ${mail.todo ? `<p class="mail-todo"><strong>To do:</strong> ${esc(mail.todo)}</p>` : ''}
    </li>`;
}

function renderEmail() {
  const now = new Date();
  const email = emailData();
  const checked = toDate(email?.checkedAt);

  document.getElementById('panel-email').innerHTML = `
    <header class="page-head">
      <h1>Email</h1>
      ${checked ? `<p class="page-sub"><span>Last ${plural(email.days || 1, 'day')}</span><span>Checked ${shortWhen(checked, now)}</span></p>` : ''}
    </header>
    ${email ? emailListsHTML(email, now) : emailSetupHTML()}`;
}

function emailListsHTML(email, now) {
  const important = emailsWhere(mail => mail.important);
  const rest = emailsWhere(mail => !mail.important);
  const old = (now - (toDate(email.checkedAt) || 0)) / 3600000 > STALE_AFTER_HOURS;

  const list = (mails, nothing) => mails.length
    ? `<ul class="mail-list">${mails.map(mail => emailHTML(mail, now)).join('')}</ul>`
    : `<p class="empty">${nothing}</p>`;

  return `
    ${email.error ? `<div class="banner banner-stale" role="alert"><strong>The newest check didn’t work.</strong> <span>${esc(email.error)}</span></div>` : ''}
    ${!email.error && old ? '<div class="banner banner-stale" role="status"><strong>These emails are from a while ago.</strong> <span>Newer ones may be missing.</span></div>' : ''}
    ${email.overview ? `<p class="mail-overview">${esc(email.overview)}</p>` : ''}
    <div class="mail-columns">
      <section class="card" aria-labelledby="mail-important-h">
        <h2 id="mail-important-h">Important</h2>
        ${list(important, 'Nothing important right now.')}
      </section>
      <section class="card" aria-labelledby="mail-rest-h">
        <h2 id="mail-rest-h">Everything else</h2>
        ${list(rest, 'No other email.')}
        ${email.leftOut > 0 ? `<p class="mail-left-out">${email.leftOut === 1 ? '1 ad or newsletter' : `${email.leftOut} ads and newsletters`} left out.</p>` : ''}
      </section>
    </div>
    <p class="mail-note">Claude wrote these summaries and picked what looks important, so it can miss something. Check the email itself before you act on it.</p>`;
}

function emailSetupHTML() {
  return `
    <section class="card empty-state">
      <h2>Outlook isn’t connected yet</h2>
      <p>Once it is, this tab shows a short summary of your new emails, with the important ones first.</p>
      <ol>
        <li>In the Claude app on your PC, open Settings, then Connectors. Pick Microsoft 365 and sign in.</li>
        <li>Double-click <code>refresh\\check-email.bat</code> on your PC.</li>
      </ol>
      <p>After that, the morning refresh checks your email too.</p>
    </section>`;
}

// The small card on Home. Nothing important means no card.
function importantEmailHTML(now) {
  const mails = emailsWhere(mail => mail.important);
  if (!mails.length) return '';
  const more = mails.length - EMAILS_ON_HOME;

  return `
    <section class="card" aria-labelledby="mail-home-h">
      <div class="card-head">
        <h2 id="mail-home-h">Important email</h2>
        <a class="card-link" href="#email">${more > 0 ? `+${more} more` : 'All email'}</a>
      </div>
      <ul class="mini-list">${mails.slice(0, EMAILS_ON_HOME).map(mail => {
        const at = toDate(mail.receivedAt);
        return `
          <li class="mini-row mini-mail">
            <span class="mini-title">${esc(mail.todo || mail.summary || mail.subject || 'No subject')}</span>
            <span class="mini-meta"><span>${esc(mail.from || 'Sender not available')}</span>${at ? `<span>${friendlyWhen(at, now)}</span>` : ''}</span>
          </li>`;
      }).join('')}</ul>
    </section>`;
}
