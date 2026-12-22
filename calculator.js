/* =====================================================================
   ADHDiploma: calculator.js ("What do I need?")
   ---------------------------------------------------------------------
   The small calculator inside every course on the Course info tab: type the
   final grade you want, and it says what you need on everything that isn't
   marked yet. "Try a score" shows what one good or bad mark would do.

   The maths, with an example:
     so far 80%, and 40% of the final grade is marked
       -> you've earned 80% of 40 = 32 points out of 100
     you want 75, and 60 points are still open
       -> you need (75 - 32) / 60 = 72% on the rest

   Only you get it. Your parents' pages don't have it. The numbers you type stay
   on the page and are gone after a reload, except the grade you want: this
   device remembers that one.

   This file only defines functions. app.js draws the calculators and calls
   setupCalculators() at the start.
   ===================================================================== */
'use strict';

const GOALS_KEY = 'dash.goals';     // course id -> the final grade you want
const FIRST_GOAL = 80;              // what the box says until you type something else

function savedGoals() {
  try { return JSON.parse(storageGet(GOALS_KEY)) || {}; } catch (e) { return {}; }
}

/* ---------- What we already know from your marks ---------- */

// { soFar, marked, note }. A number is null when your marks don't say it. It's never guessed.
function knownMarks(course) {
  const g = DATA.grades.courses.find(entry => courseOfGrade(entry) === course);
  const current = g ? gradePercent(g) : null;
  if (!current) {
    return { soFar: null, marked: null, note: 'No marks for this course yet. Type them in above once you have some.' };
  }

  const marks = weightedMarks(g);
  const marked = marks.reduce((sum, it) => sum + it.weight, 0);
  if (!marked) {
    return { soFar: current.value, marked: null, note: 'Your marks don’t say how much they count, so type in how much is marked already.' };
  }

  // D2L can know about marks that aren't in the list. Then the list doesn't add up to its percentage.
  const fromList = marks.reduce((sum, it) => sum + (it.score / it.outOf) * it.weight, 0) / marked * 100;
  const fits = Math.abs(fromList - current.value) <= 2;
  return {
    soFar: current.value,
    marked,
    note: fits
      ? 'The first two come from your marks. You can change them to try something out.'
      : `Check “Already marked”. The marks listed for this course average ${round1(fromList)}%, so some may be missing.`,
  };
}

/* ---------- The maths ---------- */

function floor1(x) { return Math.floor(x * 10 + 1e-9) / 10; }      // 91.98 -> 91.9, so it never promises too much

// What it takes to finish with `goal`. All three are percentages.
// Gives back two pieces of text: the answer, and a line that explains it.
function whatYouNeed(soFar, marked, goal) {
  const earned = soFar * marked / 100;          // points out of 100 you already have
  const left = 100 - marked;                    // points that are still open
  if (left <= 0) return [`Your final grade is ${round1(earned)}%.`, 'Everything is marked.'];

  const need = (goal - earned) / left * 100;
  if (need <= 0) return [`You’ve already reached ${round1(goal)}%.`, `Even with 0% on the rest you’d finish with ${floor1(earned)}%.`];
  if (need > 100 + 1e-9) {
    return [`${round1(goal)}% isn’t possible any more.`, `With 100% on everything that’s left, you’d finish with ${floor1(earned + left)}%.`];
  }
  return [
    `You need about ${Math.ceil(need - 1e-9)}% on the rest.`,
    marked > 0
      ? `The rest is worth ${round1(left)}% of your final grade.`
      : 'That’s with nothing marked so far, so it’s your average over the whole course.',
  ];
}

/* ---------- Drawing it ---------- */

function percentBoxHTML(label, name, value) {
  return `
    <label class="calc-field"><span>${label}</span>
      <span class="calc-box"><input type="number" name="${name}" inputmode="decimal" min="0" max="100" step="any"
        value="${value === null ? '' : round1(value)}">%</span></label>`;
}

function calculatorHTML(course) {
  const { soFar, marked, note } = knownMarks(course);
  const goal = savedGoals()[course.id];

  // Work that still counts for something, to pick from under "Try a score"
  const ahead = DATA.assignments
    .filter(a => a.courseId === course.id && a.status !== 'graded' && isNum(a.weight) && a.weight > 0)
    .sort(compareByDue);
  const options = ahead.map(a => `<option value="${round1(a.weight)}">${esc(a.title)}</option>`).join('');

  return `
    <form class="calc" data-calculator="${esc(course.id)}">
      <h3>What do I need?</h3>
      <div class="calc-row">
        <div class="calc-fields">
          ${percentBoxHTML('Grade so far', 'soFar', soFar)}
          ${percentBoxHTML('Already marked, out of the final grade', 'marked', marked)}
          ${percentBoxHTML('Final grade I want', 'goal', isNum(goal) ? goal : FIRST_GOAL)}
        </div>
        <p class="calc-answer" data-answer="need" aria-live="polite"></p>
      </div>
      <p class="calc-note">${note}</p>

      <details class="module calc-try">
        <summary>Try a score</summary>
        <div class="calc-row">
          <div class="calc-fields">
            <label class="field">For
              <span class="select"><select name="work">${options}<option value="">Something else</option></select></span></label>
            ${percentBoxHTML('Worth, out of the final grade', 'worth', ahead.length ? ahead[0].weight : null)}
            ${percentBoxHTML('If I get', 'score', null)}
          </div>
          <p class="calc-answer" data-answer="try" aria-live="polite"></p>
        </div>
      </details>
    </form>`;
}

// Work out both answers again and put them on the page.
function updateCalculator(form) {
  // The number in a box, null if it's empty, or NaN if it isn't between 0 and 100
  const read = name => {
    const box = form.elements[name];
    if (box.value === '' && !box.validity.badInput) return null;
    const number = box.valueAsNumber;
    return number >= 0 && number <= 100 ? number : NaN;
  };
  const show = (name, [answer, why]) => {
    form.querySelector(`[data-answer="${name}"]`).innerHTML = `<strong>${answer}</strong>${why ? `<span>${why}</span>` : ''}`;
  };

  const goal = read('goal');
  const marked = read('marked') ?? 0;           // nothing marked yet counts as 0
  const soFar = marked === 0 ? 0 : read('soFar');
  const worth = read('worth');
  const score = read('score');

  let problem = null;
  if ([goal, marked, soFar, read('soFar')].some(Number.isNaN)) problem = ['Use numbers from 0 to 100.'];
  else if (goal === null) problem = ['Type the final grade you want.'];
  else if (soFar === null) problem = ['Type your grade so far.'];
  else if (marked === 0 && read('soFar') !== null) problem = ['Type how much of the final grade is already marked.'];

  show('need', problem || whatYouNeed(soFar, marked, goal));

  // Try a score: add it to what's marked, then ask the same question again.
  const after = marked + worth;
  if (problem) show('try', ['Fill in the boxes above first.']);
  else if ([worth, score].some(Number.isNaN)) show('try', ['Use numbers from 0 to 100.']);
  else if (!worth || score === null) show('try', ['Type a score to see what it does.']);
  else if (marked >= 100) show('try', ['Everything is marked, so there’s nothing left to try.']);
  else if (after > 100 + 1e-9) show('try', [`Only ${round1(100 - marked)}% of the final grade is left.`]);
  else {
    const newSoFar = (soFar * marked + score * worth) / after;
    const [answer, why] = whatYouNeed(newSoFar, after, goal);
    show('try', [answer, after < 100 ? `Your grade so far would be ${round1(newSoFar)}%. ${why}` : why]);
  }
}

/* ---------- Start-up ---------- */

function setupCalculators() {
  const panel = document.getElementById('panel-courses');

  panel.addEventListener('input', e => {
    const form = e.target.closest('[data-calculator]');
    if (!form) return;
    if (e.target.name === 'work') form.elements.worth.value = e.target.value;      // picking something fills in its weight
    updateCalculator(form);

    const goal = form.elements.goal.valueAsNumber;
    if (e.target.name === 'goal' && goal >= 0 && goal <= 100) {
      storageSet(GOALS_KEY, JSON.stringify({ ...savedGoals(), [form.dataset.calculator]: goal }));
    }
  });
  panel.addEventListener('submit', e => e.preventDefault());                       // Enter shouldn't reload the page

  // "What do I need?" on the Grades tab: go to that course's calculator.
  document.getElementById('panel-grades').addEventListener('click', e => {
    const button = e.target.closest('[data-open-calculator]');
    if (!button) return;
    openTab('courses');                                                            // parent.js
    const form = panel.querySelector(`[data-calculator="${CSS.escape(button.dataset.openCalculator)}"]`);
    form.closest('details').open = true;
    form.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
  });
}
