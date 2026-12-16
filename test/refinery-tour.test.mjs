// The Refinery walkthrough in jsdom (the page under test is DOM): every step opened directly, the walk there and back,
// looking around, what is refused, the keys, the place over a reload, and that nothing outside is touched.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { mountRefineryTour, TOUR_REFUSAL } from '../ui/public/refinery/tour.mjs';
import { TOUR_DATA } from '../ui/public/refinery/tour-data.mjs';
import { CHAPTERS, STEPS, THREADS } from '../ui/public/refinery/tour-script.mjs';

const script = { THREADS, CHAPTERS, STEPS };
const KEY = 'worca.refinery.tourStep';
const ticks = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const touched = [];
const windows = [];
afterEach(() => { for (const w of windows.splice(0)) w.close(); });
const forbidden = (what) => () => { touched.push(what); throw new Error(`${what} was touched`); };
globalThis.fetch = forbidden('fetch');

function mount({ at = null, html = '', session = new Map(), events = [] } = {}) {
  const { window } = new JSDOM(`<!doctype html><body><main id="app"><button class="rf-tour-open">Walkthrough</button></main>${html}</body>`, { url: 'http://localhost/#refinery/tour' });
  const doc = window.document;
  windows.push(window);
  window.fetch = forbidden('window.fetch');
  Object.defineProperty(window, 'localStorage', { get: forbidden('localStorage') });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: forbidden('localStorage') });
  globalThis.FormData = window.FormData;
  const Target = window.EventTarget;
  window.EventTarget = class extends Target { constructor() { super(); events.push(this); } };
  if (at !== null) session.set(KEY, String(at));
  const store = { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) };
  let left = 0;
  const tour = mountRefineryTour({ doc, data: TOUR_DATA, script, session: store, onLeave: () => { left++; } });
  tour.open();
  const q = (sel) => doc.querySelector(sel);
  const qa = (sel) => [...doc.querySelectorAll(sel)];
  const button = (text, scope = '.rf-tour') => qa(`${scope} button`).find((b) => b.textContent.trim() === text);
  // What is on screen: the markup, plus what is typed (a field's value is not in its markup).
  const shot = () => ['.rf-tour-stage', '.rf-tour-chat', '.rf-tour-bar'].map((sel) => q(sel).outerHTML).join('\n').replace(/chat-q-[\w-]+/g, 'chat-q')
    + qa('.rf-tour-stage textarea, .rf-tour-stage input').map((el) => `\n${el.name}=${el.value}`).join('');
  const key = (k, { target = q('.rf-tour-next'), ...mods } = {}) => {
    const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods });
    target.dispatchEvent(e);
    return e;
  };
  return { window, doc, tour, session, events, q, qa, button, shot, key, left: () => left, next: () => q('.rf-tour-next').click(), back: () => q('.rf-tour-back').click() };
}

const direct = [];
function directShot(i) {
  if (!direct[i]) { const p = mount({ at: i }); direct[i] = p.shot(); p.tour.close(); }
  return direct[i];
}

test('script shape', () => {
  assert.equal(STEPS.length, 31);
  assert.deepEqual(CHAPTERS, ['Need', 'Requirements', 'Software', 'Plan and build', 'Verify', 'Validate', 'Done']);
  const p = mount();
  assert.equal(p.q('.rf-tour-back').disabled, true);
  assert.equal(p.q('.rf-tour-next').textContent, 'Next');
  p.tour.go(30);
  assert.equal(p.q('.rf-tour-next').textContent, 'Start again');
  p.next();
  assert.equal(p.tour.index, 0);
  p.tour.close();
});

for (const [i, step] of STEPS.entries()) {
  test(`step ${i + 1}, opened directly: ${step.title}`, async () => {
    const p = mount({ at: i });
    await ticks();
    const stage = p.q('.rf-tour-stage');
    const at = step.at;
    assert.equal(!!stage.querySelector('.rf-list'), !!at.board, 'board or feature page');
    if (at.board) assert.equal(!!stage.querySelector('.rf-newneed'), !!at.creating);
    else if (at.view === 'documents') {
      assert.equal(stage.querySelector('.rf-crumb[aria-current="page"]').textContent, 'Documents');
      assert.equal(stage.querySelector('.seg[aria-label="Specification"] [aria-pressed="true"]').textContent, at.kind);
    } else if (at.row) assert.equal(stage.querySelector('.rf-item').dataset.item, at.row);
    else assert.ok(stage.querySelector('.rf-item.rf-overview'), 'the Overview');
    if (!at.board) assert.equal(stage.querySelector('.rf-topline .seg [aria-pressed="true"]').textContent, step.mode === 'po' ? 'PO' : 'Developer');
    assert.equal(!!stage.querySelector('.rf-startform'), at.form?.kind === 'start');
    for (const key of at.details || []) assert.equal(stage.querySelector(`details[data-key="${key}"]`).open, true);
    for (const [key, values] of Object.entries(at.drafts || {})) {
      const form = [...stage.querySelectorAll('form[data-key]')].find((x) => x.dataset.key === key);
      assert.ok(form, key);
      for (const [name, value] of Object.entries(values)) assert.equal(form.elements.namedItem(name).value, value);
    }

    const lit = p.qa('.rf-tour-lit');
    assert.equal(lit.length, 1, 'one thing is lit');
    const found = step.lit.css ? [...stage.querySelectorAll(step.lit.css)]
      : step.lit.button ? [...stage.querySelectorAll('button')].filter((b) => b.textContent.trim() === step.lit.button)
        : p.qa(`[data-tour-block="${step.lit.chat}"]`);
    assert.deepEqual(found, lit, 'lit finds exactly that one element');
    if (step.lit.button) assert.equal(lit[0].disabled, false, 'a lit button is enabled');

    const chat = p.q('.rf-tour-chat');
    assert.equal(chat.hidden, !step.chat);
    if (step.chat) {
      const thread = THREADS[step.chat.thread];
      const blocks = thread.slice(0, thread.findIndex((b) => b.id === step.chat.upTo) + 1);
      assert.deepEqual(p.qa('.rf-tour-chat [data-tour-block]').map((b) => b.dataset.tourBlock), blocks.map((b) => b.id));
      for (const b of blocks) {
        const el = p.q(`[data-tour-block="${b.id}"]`);
        const state = step.chat.states[b.id] || 'waiting';
        if (b.who === 'question') {
          assert.equal(/^Answered: /.test(el.textContent), state === 'answered', `${b.id} is ${state}`);
          if (state === 'waiting') assert.match(el.textContent, new RegExp(b.question.question.slice(0, 20)));
        } else if (b.who === 'card') {
          assert.equal(!!el.querySelector('.ask-rfcard-apply'), state === 'waiting', `${b.id} is ${state}`);
          assert.equal(!!el.querySelector('.ask-rfcard.is-applied'), state === 'applied');
          if (state === 'waiting') {
            assert.ok(stage.querySelectorAll('.rf-node.is-proposed').length || stage.querySelector('.rf-item.is-proposed') || /Proposed/.test(stage.textContent), 'its proposed rows are on the page');
            for (const c of TOUR_DATA.cards[b.card].changes) assert.ok([...stage.querySelectorAll('.rf-tree [data-row]')].some((x) => x.dataset.row === c.id), `${c.id} is in the tree`);
          }
        } else assert.ok(el.textContent.includes(b.text));
      }
    }

    assert.equal([...stage.querySelectorAll('.rf-msg')].map((m) => m.textContent).join(''), '');
    for (const sel of ['.rf-tour-stage', '.rf-tour-chat', '.rf-tour-bar']) assert.doesNotMatch(p.q(sel).textContent, /\b(undefined|null)\b/, sel);
    const bar = p.q('.rf-tour-bar');
    assert.match(bar.textContent, /Example · nothing is saved/);
    assert.match(bar.textContent, new RegExp(`Step ${i + 1} of 31`));
    assert.equal(bar.querySelector('h2').textContent, step.title);
    assert.equal(bar.querySelector('.rf-tour-text').textContent, step.say);
    assert.equal(bar.querySelector('select').value, String(step.chapter));
    p.tour.close();
  });
}

test('the run of step 16 is told what the shared runText says', () => {
  const p = mount({ at: 15 });
  const prompt = p.q('.rf-startform [data-part="prompt"]').textContent;
  assert.match(prompt, /^# T-16-1: Send a single-use reset link/);
  assert.match(p.q('.rf-startform [data-part="starts"]').textContent, /^Starts from: branch main$/);
  p.tour.close();
});

test('1 to 31 with Next and back with Back: every step equals the one opened directly', () => {
  const p = mount();
  for (let i = 0; i < 31; i++) {
    assert.equal(p.tour.index, i);
    assert.equal(p.shot(), directShot(i), `step ${i + 1} going forward`);
    if (i < 30) p.next();
  }
  for (let i = 30; i >= 0; i--) {
    assert.equal(p.shot(), directShot(i), `step ${i + 1} going back`);
    if (i > 0) p.back();
  }
  p.tour.close();
});

test('the chapter list jumps to the chapter\'s first step', () => {
  const p = mount({ at: 2 });
  const select = p.q('.rf-tour-bar select');
  select.value = '4';
  select.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  assert.equal(p.tour.index, 19);
  assert.equal(p.shot(), directShot(19));
  p.tour.close();
});

test('looking around, then Next, gives the same as without', () => {
  const stage = '.rf-tour-stage';
  const cases = [
    [5, (p) => [...p.qa(`${stage} .rf-tree [data-row]`)].find((x) => x.dataset.row !== 'STR-16-1').click()],
    [12, (p) => p.button('PO', `${stage} .rf-topline`).click()],
    [12, (p) => p.q(`${stage} .rf-tree .rf-fold`).click()],
    [12, (p) => p.button('Needs you', stage).click()],
    [19, (p) => { const t = p.q(`${stage} textarea[name="evidence"]`); t.value = 'Something else'; t.dispatchEvent(new p.window.Event('input', { bubbles: true })); }],
    [19, (p) => p.button('History', `${stage} .rf-crumbs`).click()],
    [15, (p) => p.button('Cancel', stage).click()],
  ];
  for (const [i, look] of cases) {
    const p = mount({ at: i });
    look(p);
    assert.notEqual(p.shot(), directShot(i), `looking around at step ${i + 1} changes something`);
    p.next();
    assert.equal(p.shot(), directShot(i + 1), `after looking around at step ${i + 1}`);
    p.back();
    assert.equal(p.shot(), directShot(i), `back at step ${i + 1}`);
    p.tour.close();
  }
});

test('the lit mark comes back when the page repaints itself', async () => {
  const p = mount({ at: 6 });
  p.button('Documents', '.rf-tour-stage .rf-crumbs').click();
  p.button('#16', '.rf-tour-stage .rf-crumbs').click();
  await ticks();
  assert.equal(p.qa('.rf-tour-stage section.rf-item[data-item="STR-16-4"].rf-tour-lit').length, 1);
  p.tour.close();
});

test('the outline stays off a look-alike button on another row, and comes back with the step\'s own row', async () => {
  const p = mount({ at: 19 });
  const row = (id) => p.qa('.rf-tour-stage .rf-tree [data-row]').find((x) => x.dataset.row === id);
  row('SWR-16-2').click();
  await ticks();
  assert.ok(p.button('Passed', '.rf-tour-stage'), 'the other row has the same button');
  assert.equal(p.qa('.rf-tour-lit').length, 0);
  row('SWR-16-1').click();
  await ticks();
  assert.equal(p.q('.rf-tour-lit')?.textContent.trim(), 'Passed');
  p.tour.close();
});

test('a write, a door, a Chat card\'s button and a link change nothing and say so', async () => {
  const p = mount({ at: 8 });
  const said = () => p.q('.rf-tour-said').textContent;
  const before = JSON.stringify(TOUR_DATA);
  assert.equal(said(), '');
  p.button('Agree stakeholder requirements', '.rf-tour-stage').click();
  await ticks();
  assert.equal(said(), TOUR_REFUSAL);
  assert.equal(p.q('.rf-tour-stage .rf-msg').textContent, TOUR_REFUSAL);
  assert.ok(p.button('Agree stakeholder requirements', '.rf-tour-stage'), 'the feature did not move');

  p.tour.go(8);
  assert.equal(said(), '');
  p.button('Ask in Chat', '.rf-tour-stage').click();
  assert.equal(said(), TOUR_REFUSAL);

  p.tour.go(8);
  const a = p.doc.createElement('a');
  a.href = '#projects';
  a.textContent = 'Projects';
  p.q('.rf-tour-stage').append(a);
  const e = new p.window.MouseEvent('click', { bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
  assert.equal(said(), TOUR_REFUSAL);
  assert.equal(p.window.location.hash, '#refinery/tour');

  p.tour.go(4);
  const rows = () => p.qa('.rf-tour-stage .rf-tree .rf-node.is-proposed').length;
  const proposed = rows();
  assert.ok(proposed > 0);
  p.q('.rf-tour-chat .ask-rfcard-apply').click();
  await ticks();
  assert.equal(said(), TOUR_REFUSAL);
  assert.equal(p.q('.rf-tour-chat .ask-rfcard-apply').disabled, false);
  assert.equal(rows(), proposed, 'the waiting rows are still drawn');

  p.tour.go(3);
  const form = p.q('.rf-tour-chat form');
  if (form) {
    const submit = new p.window.Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(submit);
    assert.equal(submit.defaultPrevented, true);
    assert.equal(said(), TOUR_REFUSAL);
  }
  assert.equal(JSON.stringify(TOUR_DATA), before);
  p.tour.close();
});

test('the card\'s own postCard is refused without reasons, so its waiting rows stay', async () => {
  const p = mount({ at: 4 });
  const card = p.q('.rf-tour-chat .ask-rfcard');
  const rows = () => p.qa('.rf-tour-stage .rf-tree .rf-node.is-proposed').length;
  const proposed = rows();
  // Past the click rule: the handler itself runs, as if the first line of defence were gone.
  const apply = card.querySelector('.ask-rfcard-apply');
  const clone = card.parentElement;
  clone.remove();
  p.doc.body.append(clone);
  apply.click();
  await ticks();
  assert.equal(card.querySelector('.ask-card-err').textContent, TOUR_REFUSAL);
  assert.equal(card.querySelector('.ask-rfcard-refusal').textContent, '');
  assert.equal(rows(), proposed);
  clone.remove();
  p.tour.close();
});

test('the same fetch answers a read, so the refusal is the rule for writes', async () => {
  const p = mount({ at: 15 });
  const note = p.q('.rf-tour-stage .rf-startform textarea[name="note"]');
  note.value = 'Keep it small.';
  note.dispatchEvent(new p.window.Event('blur'));
  await ticks();
  assert.match(p.q('.rf-tour-stage .rf-startform [data-part="prompt"]').textContent, /## Note from Ivan\nKeep it small\./);
  assert.equal(p.q('.rf-tour-said').textContent, '');
  p.button('Start', '.rf-tour-stage .rf-startform').click();
  await ticks();
  assert.equal(p.q('.rf-tour-said').textContent, TOUR_REFUSAL);
  p.tour.close();
});

test('another card opens locally', async () => {
  const p = mount();
  p.q('.rf-tour-stage .rf-bcard').click();
  await ticks();
  assert.ok(p.q('.rf-tour-stage .rf-page'));
  assert.equal(p.window.location.hash, '#refinery/tour');
  assert.equal(p.q('.rf-tour-said').textContent, '');
  p.next();
  assert.equal(p.shot(), directShot(1));
  p.tour.close();
});

test('old cards are let go', async () => {
  const events = [];
  const p = mount({ at: 2, events });
  assert.equal(events.length, 1);
  for (let i = 3; i <= 13; i++) p.next();
  assert.equal(p.tour.index, 13);
  const answered = [];
  events[0].addEventListener('refinery:proposal-edit-result', (e) => answered.push(e.detail.cardId));
  for (const cardId of ['c-po', 'c-fix', 'c-dev', 'c-plan']) {
    events[0].dispatchEvent(new p.window.CustomEvent('refinery:proposal-edit', { detail: { cardId, index: 0, set: {}, taken: false } }));
  }
  await ticks();
  assert.deepEqual(answered, ['c-plan']);
  p.tour.close();
  events[0].dispatchEvent(new p.window.CustomEvent('refinery:proposal-edit', { detail: { cardId: 'c-plan', index: 0, set: {}, taken: false } }));
  await ticks();
  assert.deepEqual(answered, ['c-plan'], 'closing lets go of the last cards too');
});

test('keys: arrows and the Page keys move, and nothing else does', () => {
  const p = mount({ at: 5 });
  for (const [k, to] of [['ArrowRight', 6], ['PageDown', 7], ['ArrowLeft', 6], ['PageUp', 5]]) {
    const e = p.key(k);
    assert.equal(p.tour.index, to, k);
    assert.equal(e.defaultPrevented, true, k);
  }
  for (const mod of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey']) { p.key('ArrowRight', { [mod]: true }); assert.equal(p.tour.index, 5, mod); }
  p.key('ArrowRight', { target: p.q('.rf-tour-bar select') });
  assert.equal(p.tour.index, 5, 'in the chapter list');
  const stage = p.q('.rf-tour-stage');
  for (const make of [() => p.doc.createElement('textarea'), () => p.doc.createElement('input'), () => { const d = p.doc.createElement('div'); d.setAttribute('contenteditable', 'true'); return d; },
    () => { const d = p.doc.createElement('div'); d.className = 'runs-resize'; return d; }]) {
    const el = make();
    stage.append(el);
    const e = p.key('ArrowRight', { target: el });
    assert.equal(p.tour.index, 5, el.outerHTML);
    assert.equal(e.defaultPrevented, false, el.outerHTML);
    el.remove();
  }
  p.key('PageDown', { target: p.doc.body });
  assert.equal(p.tour.index, 6, 'with the focus lost to the body');
  p.tour.close();
  p.key('PageDown', { target: p.doc.body });
  assert.equal(p.session.get(KEY), '6', 'no listener is left behind');
});

test('keys: Worca\'s shortcuts hear nothing, Esc does nothing, and the screensaver is left alone', () => {
  const p = mount({ html: '<div class="ss"><button>Wake</button></div>' });
  const heard = [];
  const listen = (e) => heard.push(e.key);
  p.doc.addEventListener('keydown', listen);
  p.key('k');
  p.key('k', { metaKey: true });
  p.key('/', { target: p.doc.body });
  const esc = p.key('Escape');
  assert.equal(esc.defaultPrevented, true);
  assert.ok(p.q('.rf-tour[open]'));
  assert.deepEqual(heard, []);
  p.key('PageDown', { target: p.q('.ss button') });
  assert.equal(p.tour.index, 0);
  assert.deepEqual(heard, ['PageDown']);
  p.tour.close();
  p.key('k', { target: p.doc.body });
  assert.deepEqual(heard, ['PageDown', 'k']);
});

test('the place over a reload, and Leave forgets it', () => {
  const session = new Map();
  let p = mount({ session });
  p.tour.go(6);
  p.tour.close();
  p = mount({ session });
  assert.equal(p.tour.index, 6);
  p.tour.close();
  for (const junk of ['abc', '99', '-1', '2.5', '']) {
    session.set(KEY, junk);
    p = mount({ session });
    assert.equal(p.tour.index, 0, junk);
    p.tour.close();
  }
  session.set(KEY, '9');
  p = mount({ session });
  p.button('Leave').click();
  assert.equal(session.has(KEY), false);
  assert.equal(p.left(), 1);
  p.tour.close();
});

test('without a session it starts at step 1 and still moves', () => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  globalThis.FormData = window.FormData;
  const tour = mountRefineryTour({ doc: window.document, data: TOUR_DATA, script, session: null, onLeave: () => {} });
  tour.open();
  tour.go(3);
  assert.equal(tour.index, 3);
  tour.close();
});

test('focus on opening and leaving', () => {
  const p = mount();
  assert.equal(p.doc.activeElement, p.q('.rf-tour-next'));
  p.next();
  assert.equal(p.doc.activeElement, p.q('.rf-tour-next'));
  p.q('.rf-tour-back').focus();
  p.back();
  assert.equal(p.doc.activeElement, p.q('.rf-tour-next'), 'Back is disabled at step 1: the focus goes to Next');
  p.tour.close();
  assert.equal(p.doc.activeElement, p.q('.rf-tour-open'));
});

test('dialog and live region', () => {
  const p = mount();
  const dialog = p.q('dialog.rf-tour[open][aria-label="Refinery walkthrough"][aria-modal="true"]');
  assert.ok(dialog);
  for (const sel of ['h2', '.rf-tour-text', '.rf-tour-said']) assert.ok(dialog.querySelector(`.rf-tour-bar [aria-live="polite"] ${sel}`), sel);
  assert.equal(dialog.querySelector('.rf-tour-chat .rf-tour-chat-head').textContent, 'Chat (example)');
  p.tour.close();
  assert.equal(p.q('.rf-tour'), null);
  p.tour.close();
});

test('inert is set on the rest of the page and removed again', () => {
  const p = mount({ html: '<aside id="was" inert></aside><div class="ss"></div><div class="session-expired"></div>' });
  const inert = () => [...p.doc.body.children].filter((el) => el.hasAttribute('inert')).map((el) => el.id || el.className);
  assert.deepEqual(inert(), ['app', 'was']);
  p.tour.close();
  assert.deepEqual(inert(), ['was']);
});

test('the real board: no fetch, no localStorage, and no proposal event crosses over', () => {
  touched.length = 0;
  const p = mount();
  const heard = [];
  for (const type of ['refinery:proposal', 'refinery:proposal-edit', 'refinery:proposal-edit-result']) p.doc.addEventListener(type, (e) => heard.push(e.type));
  for (let i = 0; i < 30; i++) p.next();
  assert.deepEqual(heard, [], 'the tour\'s cards reach no listener on the document');
  p.tour.go(6);
  const before = p.shot();
  p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: 16, cardId: 'elsewhere', state: 'waiting', summary: TOUR_DATA.cards.fix.summary, changes: TOUR_DATA.cards.fix.changes } }));
  assert.equal(p.shot(), before, 'a proposal on the document draws nothing in the tour');
  assert.deepEqual(touched, []);
  p.tour.close();
});

test('app.js routes to the walkthrough and loads it only then', () => {
  const app = readFileSync(new URL('../ui/public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /^import .*refinery\/tour/m);
  assert.match(app, /import\('\.\/refinery\/tour\.mjs'\), import\('\.\/refinery\/tour-data\.mjs'\), import\('\.\/refinery\/tour-script\.mjs'\)/);
  assert.match(app, /if \(name === 'refinery'\) \{ if \(param === 'tour'\) void openTour\(\); else \{ void refineryView\.show\(param\); closeTour\(\); \} \}/);
  assert.match(app, /else \{ refineryView\.leave\(\); closeTour\(\); \}/);
  assert.match(app, /onFlagChange\('refinery', \(on\) => \{ if \(!on\) \{ closeTour\(\);/);
  assert.match(app, /title: 'The walkthrough could not load'[^\n]*\n\s*location\.hash = '#refinery';/);
  assert.match(app, /onTour: \(\) => \{ try \{ sessionStorage\.removeItem\('worca\.refinery\.tourStep'\);/);
});

test('narrow: the stage makes room for the chat with a margin, which the heavier rules of refinery.css do not set', () => {
  const css = readFileSync(new URL('../ui/public/refinery/tour.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/\.has-chat>\.rf-tour-stage\{([^}]*)\}/g)].map((m) => m[1]);
  assert.deepEqual(rules, ['margin-right:min(380px,60%);', 'margin-right:0;']);
});
