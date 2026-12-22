/* =====================================================================
   ADHDiploma: instructions.js (what to do, and where to hand it in)
   ---------------------------------------------------------------------
   The "Instructions" button and the dropbox link under every assignment, on
   Home and on the Assignments tab. The button opens a small box with what the
   teacher wants and how much it counts.

   Where the texts come from (the morning refresh fills these in):
     descriptionSummary   1 or 2 sentences about it
     instructions         a list of short steps
     dropboxUrl           the page in DC Connect where you hand it in
   If something isn't there, it says "Not available". Nothing is guessed.

   Only you get this. Your parents' pages don't have it.

   This file only defines functions. app.js puts them in the rows and calls
   setupInstructions() at the start.
   ===================================================================== */
'use strict';

const HANDED_IN = ['assignment', 'lab', 'project'];   // these usually have a dropbox. A quiz or a test doesn't
const openInstructions = new Set();                   // the boxes you opened, so redrawing the page doesn't close them

// Where to hand something in: { url, text }, or null.
function dropboxOf(a) {
  const own = [a.dropboxUrl, /dropbox/i.test(a.d2lUrl || '') ? a.d2lUrl : null].map(safeUrl).find(Boolean);
  if (own) return { url: own, text: 'Dropbox' };

  // No link of its own? Every course has a page that lists all its dropboxes. Its address has the
  // same course number as the course page: .../d2l/home/12345 (checked on December 22, 2026).
  const course = /^(https:\/\/[^/]+)\/d2l\/home\/(\d+)/.exec(courseOf(a).d2lUrl || '');
  if (!course || !HANDED_IN.includes(a.type)) return null;
  return { url: `${course[1]}/d2l/lms/dropbox/user/folders_list.d2l?ou=${course[2]}`, text: 'Course dropboxes' };
}

function outsideLink(url, text, about) {
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"${about ? ` aria-label="${esc(about)}"` : ''}>${esc(text)}</a>`;
}

// What goes in a row: { bar, box }. The bar is the button and the dropbox link. The box is hidden
// until you press the button. `place` is 'home' or 'table': the same assignment can be on both tabs,
// and opening one shouldn't open the other.
function instructionsHTML(a, place) {
  if (!viewer.canEdit) return { bar: '', box: '' };
  const key = `${place}|${a.id}`;
  const isOpen = openInstructions.has(key);
  const dropbox = dropboxOf(a);
  const page = safeUrl(a.d2lUrl);

  const steps = (Array.isArray(a.instructions) ? a.instructions : []).filter(step => typeof step === 'string' && step.trim());
  const text = (a.descriptionSummary ? `<p>${esc(a.descriptionSummary)}</p>` : '')
    + (steps.length ? `<ol>${steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>` : '');

  return {
    bar: `
      <button type="button" class="how-button" data-how="${esc(key)}" aria-expanded="${isOpen}" aria-label="Instructions: ${esc(a.title)}">Instructions</button>
      ${dropbox ? outsideLink(dropbox.url, dropbox.text, `${dropbox.text}: ${a.title}`) : ''}`,
    box: `
      <div class="how-box" data-how-box="${esc(key)}"${isOpen ? '' : ' hidden'}>
        ${text || `<p>Not available.${page ? ` ${outsideLink(page, 'Look in DC Connect')}` : ''}</p>`}
        <p class="how-worth">${worthText(a)}${isNum(a.points) ? `, out of ${plural(a.points, 'point')}` : ''}</p>
      </div>`,
  };
}

function setupInstructions() {
  document.addEventListener('click', e => {
    const button = e.target.closest('.how-button');
    if (!button) return;
    const key = button.dataset.how;
    const open = !openInstructions.has(key);
    if (open) openInstructions.add(key);
    else openInstructions.delete(key);
    button.setAttribute('aria-expanded', String(open));
    document.querySelector(`[data-how-box="${CSS.escape(key)}"]`).hidden = !open;
  });
}
