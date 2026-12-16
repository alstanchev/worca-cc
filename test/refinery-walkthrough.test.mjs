// The Refinery walkthrough in jsdom, on the real Refinery page and the real Chat card builders: the whole path by
// pressing the lit button, what else is shut while it runs, and that nothing reaches the server or the person's choices.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { mountRefineryWalkthrough } from '../ui/public/refinery/walkthrough.mjs';
import { WALKTHROUGH_DATA } from '../ui/public/refinery/walkthrough-data.mjs';

// The path: what is lit, and what the balloon says.
const PATH = [
  ['New need', 'Start here. This is a practice board: nothing is saved.'],
  ['Add and interview', 'It is filled in for you. Chat asks the rest.'],
  ['Answer', 'The need is added. Chat asks and suggests an answer.'],
  ['Discuss or change', 'One business and one stakeholder requirement. Not quite right? Talk it over.'],
  ['Send', 'Say what should be different. This is typed for you.'],
  ['Apply', 'Chat suggests it again, with your change. Talk on, or apply it.'],
  ['BR-1-1', 'Both are added to the tree. Open the first.'],
  ['STR-1-1', 'The business requirement: why. Now open the second.'],
  ['Agree stakeholder requirements', 'The stakeholder requirement: what people need. Every check passes, so the PO can agree.'],
  ['Developer', 'Agreed. Now the developer takes over.'],
  ['Pick up', 'This is the developer\'s view. Pick up the feature.'],
  ['Derive in Chat', 'Picked up. Let Chat derive what has to be built.'],
  ['Apply', 'One system and one software requirement.'],
  ['SYR-1-1', 'Both are added below the stakeholder requirement. Open the first.'],
  ['SWR-1-1', 'The system requirement. Now open the second.'],
  ['Agree software requirements', 'The software requirement. Each one traces back to the business requirement.'],
  ['Save', 'Agreed. Choose where it is built.'],
  ['Draft in Chat', 'Saved. Let Chat plan the work.'],
  ['Apply', 'One task covers it.'],
  ['T-1-1', 'The task is added. Open it.'],
  ['Create tasks', 'This is the task. The plan is complete.'],
  ['Go to T-1-1', 'Ready to build. Open the task.'],
  ['Start work', 'Hand it to Worca.'],
  ['Start', 'Worca gets the requirement with the task.'],
  ['Work is done', 'Worca built the task.'],
  ['Go to SYR-1-1', 'Now check what was built.'],
  ['Passed', 'Write down what you saw.'],
  ['Go to SWR-1-1', 'Recorded. And the next one.'],
  ['Passed', 'This one works too.'],
  ['Verification done', 'Both are verified.'],
  ['PO', 'Back to the PO.'],
  ['Go to STR-1-1', 'Is it what you asked for?'],
  ['Accept', 'Yes, it is.'],
  ['Accept feature', 'Accepted. Now the whole feature.'],
];
const CHAT_STEPS = [3, 4, 5, 6, 7, 13, 14, 19, 20];
/** The steps after an Apply: what was added is shown, and pressing it opens it. */
const LOOKS = { 7: ['BR-1-1', 'STR-1-1'], 14: ['SYR-1-1', 'SWR-1-1'], 20: ['T-1-1'] };
/** What is filled in before the press, by step number: [selector, value]. */
const FILLED = {
  2: [['.rf-newneed [name=title]', 'Reset a forgotten password'], ['.rf-newneed [name=need]', 'People who forget their password call support and wait up to a day.']],
  3: [['.rf-wt-chat .chat-q-input', 'With a link sent to their email address.']],
  5: [['.rf-wt-composer textarea', 'About BR-1-1 and STR-1-1: the email has to arrive within one minute.']],
  17: [['form.rf-project select', 'web-shop'], ['form.rf-project [name=startBranch]', 'main']],
  27: [['.rf-item [name=evidence]', 'One email with one link arrived after 20 seconds.']],
  29: [['.rf-item [name=evidence]', 'The link was refused after 31 minutes.']],
  33: [['.rf-item [name=evidence]', 'Tried it with my own account.']],
};

const windows = [];
after(() => { for (const w of windows) { try { w.close(); } catch { /* closed */ } } });

function setup({ runMs = 40, data = WALKTHROUGH_DATA } = {}) {
  const { window } = new JSDOM(`<!doctype html><body><nav><button id="nav">Runs</button></nav>
    <section class="view" data-view="refinery"><div id="refinery-host"></div></section></body>`, { url: 'http://localhost/', pretendToBeVisual: true });
  windows.push(window);
  const doc = window.document;
  window.Element.prototype.getBoundingClientRect = () => ({ left: 300, top: 300, right: 420, bottom: 340, width: 120, height: 40 });
  globalThis.FormData = window.FormData;
  const touched = [];
  const trip = (target, name) => Object.defineProperty(target, name, { configurable: true, get() { touched.push(name); throw new Error(`${name} was touched`); } });
  trip(window, 'localStorage');
  trip(window, 'fetch');
  const left = [];
  const wt = mountRefineryWalkthrough({ doc, win: window, section: doc.querySelector('section'), data, runMs, onLeave: () => left.push(1) });
  const balloon = () => doc.querySelector('.guide-layer .guide-balloon .guide-text')?.textContent;
  const lit = () => doc.activeElement;
  const named = (el) => el?.dataset.row || el?.textContent.trim();   // a row of the tree goes by its id
  const marked = () => [...doc.querySelectorAll('.rf-wt-new')];
  const back = () => doc.querySelector('.guide-back');
  const until = async (ok, what) => {
    for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 5)); }
    assert.fail(`never: ${what} (step ${wt.step()}, line ${JSON.stringify(balloon())}, focus ${doc.activeElement?.outerHTML?.slice(0, 200)})`);
  };
  const at = (i) => until(() => wt.step() === i && balloon() === PATH[i][1] && named(lit()) === PATH[i][0], `step ${i + 1} lit`);
  /** Press the lit button `n` times, from step 1. */
  const press = async (n) => { for (let i = 0; i < n; i++) { await at(i); lit().click(); } };
  return { window, doc, wt, touched, left, balloon, lit, marked, back, until, at, press, fetcher: () => wt.fetchImpl };
}
/** Run `fn` with a global fetch and localStorage that record any touch. */
async function guarded(fn) {
  const seen = [];
  const own = Object.fromEntries(['fetch', 'localStorage'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const k of Object.keys(own)) Object.defineProperty(globalThis, k, { configurable: true, get() { seen.push(k); throw new Error(`${k} was touched`); } });
  try { await fn(); } finally {
    for (const [k, d] of Object.entries(own)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
  return seen;
}

test('the whole path: 34 presses of the lit button, from an empty board to an accepted feature', async () => {
  const p = setup();
  p.wt.open();
  for (let i = 0; i < PATH.length; i++) {
    await p.at(i);
    const b = p.lit();
    assert.equal(b.tagName, 'BUTTON', `step ${i + 1}`);
    assert.equal(b.disabled, false, `step ${i + 1} is enabled`);
    assert.equal(p.doc.querySelectorAll('.guide-ring:not([hidden])').length, 1, `step ${i + 1}: one ring`);
    assert.equal(p.doc.querySelectorAll('.guide-next').length, 0);
    assert.deepEqual([...p.doc.querySelectorAll('.guide-actions button:not([hidden])')].map((x) => x.textContent), i ? ['Back', 'Leave'] : ['Leave'], `step ${i + 1}`);
    assert.equal(p.marked().length > 0, i > 0, `step ${i + 1}: what the last press did is marked`);
    for (const id of LOOKS[i + 1] || []) assert.ok(p.marked().some((x) => x.dataset.row === id), `step ${i + 1}: ${id} is marked in the tree`);
    if (LOOKS[i]) assert.ok(p.marked().some((x) => x.dataset.item === LOOKS[i][0]), `step ${i + 1}: ${LOOKS[i][0]} is open and marked`);
    assert.equal(p.doc.querySelector('.rf-wt-chat').hidden, !CHAT_STEPS.includes(i + 1), `step ${i + 1}: chat column`);
    for (const [sel, value] of FILLED[i + 1] || []) assert.equal(p.doc.querySelector(sel)?.value, value, `step ${i + 1}: ${sel}`);
    assert.equal(p.doc.querySelector('.rf-wt-stage .rf-msg')?.textContent || '', '', `step ${i + 1}: no error line`);
    if (i === 0) assert.equal(p.doc.querySelectorAll('.rf-wt-stage .rf-bcard, .rf-wt-stage .rf-lrow').length, 0, 'the board is empty');
    b.click();
  }
  await p.until(() => p.wt.step() === -1 && p.lit()?.textContent === 'Open my board', 'the end card');
  assert.match(p.doc.querySelector('.rf-wt-end').textContent, /Done\. One need, built and accepted\./);
  assert.equal(p.balloon(), 'Your own board is as you left it.');
  assert.ok(p.marked().length > 0);
  const res = await p.fetcher()('/api/refinery', { method: 'GET' });
  const { features } = await res.json();
  assert.deepEqual(features.map((f) => [f.n, f.stage]), [[1, 'done']]);
  p.lit().click();
  assert.equal(p.left.length, 1);
  assert.equal(p.doc.querySelector('#refinery-walkthrough'), null);
});

test('at every step, a press elsewhere, Tab, typing and a shortcut change nothing', async () => {
  const p = setup();
  p.wt.open();
  const root = () => p.doc.querySelector('#refinery-walkthrough');
  const picture = () => JSON.stringify([root().innerHTML, [...root().querySelectorAll('input,textarea,select')].map((x) => x.value), p.wt.step()]);
  const reached = [];
  p.doc.addEventListener('keydown', (e) => reached.push(e.key));
  p.doc.getElementById('nav').addEventListener('click', () => reached.push('nav'));
  for (let i = 0; i < PATH.length; i++) {
    await p.at(i);
    const b = p.lit();
    const before = picture();
    const others = [...root().querySelectorAll('button, a, input, textarea, select')].filter((x) => x !== b);
    for (const el of [...others, p.doc.getElementById('nav')]) {
      for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
        const e = new p.window.MouseEvent(type, { bubbles: true, cancelable: true });
        el.dispatchEvent(e);
        assert.equal(e.defaultPrevented, true, `step ${i + 1}: ${type} on ${el.outerHTML.slice(0, 120)}`);
      }
    }
    const key = (k, init = {}) => { const e = new p.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); p.doc.activeElement.dispatchEvent(e); return e; };
    for (let k = 0; k < 3; k++) {
      assert.equal(key('Tab').defaultPrevented, true);
      assert.ok(p.doc.activeElement === b || p.doc.activeElement.matches('.guide-skip, .guide-back'), `step ${i + 1}: Tab stays on the button, Back and Leave`);
    }
    b.focus();
    assert.equal(key('x').defaultPrevented, true);
    assert.equal(key('k', { ctrlKey: true }).defaultPrevented, false, 'the browser keeps its keys; `reached` below: Worca hears none');
    assert.equal(picture(), before, `step ${i + 1}: nothing changed`);
    assert.equal(p.doc.activeElement, b, `step ${i + 1}: the lit button keeps the focus`);
    b.click();
  }
  assert.deepEqual(reached, []);
  p.wt.close();
});

test('a request the step does not expect is refused and moves nothing; the expected one still works', async () => {
  const p = setup();
  p.wt.open();
  await p.at(0);
  const call = async (method, path, body) => {
    const res = await p.fetcher()(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    return [res.status, await res.json()];
  };
  assert.deepEqual(await call('PATCH', '/api/refinery/features'), [409, { error: 'Not part of the walkthrough.' }]);
  assert.deepEqual(await call('POST', '/api/refinery/features/1/gates/agree-stakeholder'), [409, { error: 'Not part of the walkthrough.' }]);
  assert.deepEqual(await call('POST', '/api/refinery/sample'), [409, { error: 'Not part of the walkthrough.' }]);
  assert.deepEqual(await call('GET', '/api/refinery'), [200, { features: [] }]);
  await p.press(5);
  await p.at(5);
  const [, before] = await call('GET', '/api/refinery');
  assert.equal(before.features[0].requirements.length, 0, 'nothing is written before Apply');
  const dismiss = p.wt.postCard;
  await assert.rejects(dismiss('interview', { state: 'applied' }), /Not part of the walkthrough/, 'the suggestion that was talked over');
  await assert.rejects(dismiss('revised', { state: 'dismissed' }), (e) => /Not part of the walkthrough/.test(e.message) && !e.body);
  await assert.rejects(dismiss('derive', { state: 'applied' }), /Not part of the walkthrough/);
  assert.deepEqual((await call('GET', '/api/refinery'))[1], before);
  p.lit().click();
  await p.at(6);
  assert.deepEqual((await call('GET', '/api/refinery'))[1].features[0].requirements.map((r) => r.id), ['BR-1-1', 'STR-1-1']);
  p.wt.close();
});

test('a second press of the lit button, before the page has moved on, does nothing', async () => {
  const p = setup();
  p.wt.open();
  await p.press(6);
  await p.at(6);
  const b = p.lit();
  b.click();
  b.click();
  await p.at(7);
  assert.equal(p.doc.querySelector('.rf-wt-stage .rf-msg')?.textContent || '', '');
  p.wt.close();
});

test('no fetch and no localStorage is touched, and proposals do not cross between it and the real Chat', async () => {
  const p = setup();
  const heard = [];
  p.doc.addEventListener('refinery:proposal', (e) => heard.push(e.detail));
  const seen = await guarded(async () => {
    p.wt.open();
    await p.press(3);
    await p.at(3);
    assert.ok(p.doc.querySelector('.rf-wt-stage .rf-node.is-proposed'), 'its own card draws its proposed row');
    assert.deepEqual(heard, [], 'and says nothing on the document');
    for (let i = 3; i < 6; i++) { await p.at(i); assert.ok(p.doc.querySelector('.rf-wt-stage .rf-node.is-proposed'), `step ${i + 1}`); p.lit().click(); }
    await p.at(6);
    assert.equal(p.doc.querySelector('.rf-wt-stage .rf-node.is-proposed'), null);
    const card = WALKTHROUGH_DATA.cards.derive;
    p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: 1, cardId: 'real', state: 'waiting', summary: card.summary, changes: card.changes } }));
    for (let i = 6; i < 12; i++) { await p.at(i); p.lit().click(); }
    await p.at(12);
    assert.deepEqual([...p.doc.querySelectorAll('.rf-wt-stage .rf-node.is-proposed')].length > 0, true);
    for (let i = 12; i < PATH.length; i++) { await p.at(i); p.lit().click(); }
    await p.until(() => p.wt.step() === -1, 'the end');
  });
  assert.deepEqual(seen, []);
  assert.deepEqual(p.touched, []);
  assert.deepEqual(heard.map((d) => d.cardId), ['real']);
  p.wt.close();
});

test('a real proposal for #1 draws nothing in the practice page', async () => {
  const p = setup();
  p.wt.open();
  await p.press(11);
  await p.at(11);
  const card = WALKTHROUGH_DATA.cards.derive;
  p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: 1, cardId: 'real', state: 'waiting', summary: card.summary, changes: card.changes } }));
  assert.equal(p.doc.querySelector('.rf-wt-stage .rf-node.is-proposed'), null);
  p.wt.close();
});

test('the door shows the person\'s message as sent and the prepared answer at once', async () => {
  const p = setup();
  p.wt.open();
  await p.press(12);
  await p.at(12);
  assert.deepEqual([...p.doc.querySelectorAll('.rf-wt-chat .ask-user-bubble')].map((x) => x.textContent), ['Derive the software requirements with me: ask me what you need first, then go through the stakeholder requirements one at a time.']);
  assert.equal(p.doc.querySelectorAll('.rf-wt-chat .ask-rfcard.is-proposed').length, 1);
  p.wt.close();
});

test('a suggestion can be talked over: the wish is said, the first card steps back and the changed one is applied', async () => {
  const p = setup();
  p.wt.open();
  await p.press(5);
  await p.at(5);
  const chat = p.doc.querySelector('.rf-wt-chat');
  assert.equal([...chat.querySelectorAll('.ask-user-bubble')].at(-1).textContent, 'About BR-1-1 and STR-1-1: the email has to arrive within one minute.');
  assert.match(chat.textContent, /Replaced by a newer suggestion\./);
  assert.equal(chat.querySelectorAll('.ask-rfcard').length, 1);
  assert.match(chat.querySelector('.ask-rfcard.is-proposed').textContent, /by email within one minute\./);
  assert.equal(chat.querySelector('.rf-wt-composer'), null);
  assert.equal(p.doc.querySelectorAll('.rf-wt-stage .rf-node.is-proposed').length, 2, 'the tree shows the changed suggestion');
  p.wt.close();
});

test('after Start nothing is lit and the balloon says the run works; then Work is done is lit', async () => {
  const p = setup({ runMs: 400 });
  p.wt.open();
  await p.press(24);
  await p.until(() => p.balloon() === 'Worca is building it.', 'the run line');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(p.balloon(), 'Worca is building it.');
  assert.equal(p.doc.querySelector('.guide-ring').hidden, true, 'nothing is lit');
  assert.match(p.doc.querySelector('.rf-wt-stage').textContent, /Being built/i);
  await p.at(24);
  p.wt.close();
});

test('Back, from every step and from the end: the step before, exactly as it was, and the path goes on from there', async () => {
  const p = setup();
  p.wt.open();
  const root = () => p.doc.querySelector('#refinery-walkthrough');
  const picture = () => JSON.stringify([root().querySelector('.rf-wt-stage').innerHTML, root().querySelector('.rf-wt-chat').hidden, root().querySelector('.rf-wt-chat').hidden ? '' : root().querySelector('.rf-wt-chat').innerHTML,
    [...root().querySelectorAll('.rf-wt-stage :is(input,textarea,select)')].map((x) => x.value)]).replaceAll(' class=\\"\\"', '');   // a mark that was taken off leaves an empty class
  const settle = () => new Promise((r) => setTimeout(r, 15));
  let before = null;
  for (let i = 0; i < PATH.length; i++) {
    await p.at(i);
    await settle();
    const here = picture();
    if (i) {
      p.back().click();
      await p.at(i - 1);
      await settle();
      assert.equal(picture(), before, `Back from step ${i + 1}`);
      p.lit().click();
      await p.at(i);
      await settle();
      assert.equal(picture(), here, `step ${i + 1} again`);
    }
    before = here;
    p.lit().click();
  }
  await p.until(() => p.wt.step() === -1, 'the end card');
  p.back().click();
  await p.at(PATH.length - 1);
  assert.equal(p.doc.querySelector('.rf-wt-end'), null);
  for (let i = PATH.length - 1; i > 0; i--) { await p.at(i); p.back().click(); }
  await p.at(0);
  assert.equal(p.back().hidden, true);
  assert.deepEqual(await (await p.fetcher()('/api/refinery')).json(), { features: [] });
  await p.press(PATH.length);
  await p.until(() => p.wt.step() === -1, 'the end card again');
  p.wt.close();
});

test('Back while the run plays stops it and lights Start again', async () => {
  const p = setup({ runMs: 60 });
  p.wt.open();
  await p.press(24);
  await p.until(() => p.balloon() === 'Worca is building it.', 'the run line');
  p.back().click();
  await p.at(23);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(p.wt.step(), 23, 'the run that was stopped moves nothing');
  p.lit().click();
  await p.at(24);
  p.wt.close();
});

test('leaving, at a page step and at a chat step, by Leave and by Esc, leaves nothing behind', async () => {
  for (const [step, how] of [[6, 'Leave'], [7, 'Esc'], [3, 'Leave'], [4, 'Esc']]) {
    const p = setup();
    p.wt.open();
    assert.equal(p.doc.getElementById('refinery-host').hidden, true);
    await p.press(step);
    await p.at(step);
    if (how === 'Leave') p.doc.querySelector('.guide-skip').click();
    else p.lit().dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(p.left.length, 1, `${how} at ${step + 1}`);
    assert.equal(p.doc.querySelector('.guide-layer'), null);
    assert.equal(p.doc.querySelector('#refinery-walkthrough'), null);
    assert.equal(p.doc.getElementById('refinery-host').hidden, false);
    p.wt.close();
    assert.equal(p.left.length, 1);
    let clicks = 0;
    p.doc.getElementById('nav').addEventListener('click', () => clicks++);
    p.doc.getElementById('nav').click();
    assert.equal(clicks, 1, 'the page takes presses again');
  }
});

test('leaving while the run plays stops its timer', async () => {
  const p = setup({ runMs: 100 });
  p.wt.open();
  await p.press(24);
  await p.until(() => p.balloon() === 'Worca is building it.', 'the run line');
  p.wt.close();
  const errors = [];
  p.window.addEventListener('error', (e) => errors.push(e.error));
  // A timer that survived close() would move the next walkthrough's board; on a closed one its effect is invisible.
  p.wt.open();
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(await (await p.fetcher()('/api/refinery')).json(), { features: [] });
  await p.at(0);
  p.wt.close();
  assert.deepEqual(errors, []);
  assert.equal(p.doc.querySelector('.guide-layer'), null);
  assert.equal(p.doc.querySelector('#refinery-walkthrough'), null);
});

test('walkthrough.css: every rule is under the walkthrough\'s id, the chat lies over the page at 1100px, and the part is listed', () => {
  const css = readFileSync(new URL('../ui/public/refinery/walkthrough.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...css.replace(/@media[^{]*\{/g, '').matchAll(/([^{}]+)\{[^}]*\}/g)].map((m) => m[1].trim()).filter(Boolean);
  assert.ok(selectors.length > 3);
  for (const list of selectors) for (const sel of list.split(',')) assert.ok(sel.trim().startsWith('#refinery-walkthrough'), sel);
  const narrow = css.slice(css.indexOf('@media (max-width:1100px)'));
  assert.match(narrow, /\.rf-wt-chat\{[^}]*position:absolute;/);
  const parts = JSON.parse(readFileSync(new URL('../ui/public/parts.json', import.meta.url), 'utf8')).css;
  assert.equal(parts[parts.indexOf('refinery/refinery.css') + 1], 'refinery/walkthrough.css');
});

test('app.js loads the walkthrough on demand, opens it on its route and closes it on every way out', () => {
  const app = readFileSync(new URL('../ui/public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /^import[^\n]*walkthrough(-data|-steps)?\.mjs/m);
  assert.match(app, /import\('\.\/refinery\/walkthrough\.mjs'\)/);
  assert.match(app, /onWalkthrough: \(\) => \{ location\.hash = '#refinery\/walkthrough'; \}/);
  assert.match(app, /if \(param === 'walkthrough'\) \{ refineryView\.leave\(\); void openWalkthrough\(\); \}\s*else void refineryView\.show\(param\);/);
  assert.match(app, /function showView\(name, param = ''\) \{(?:(?!\n\}|localStorage|load[A-Z])[\s\S])*if \(name !== 'refinery' \|\| param !== 'walkthrough'\) closeWalkthrough\(\);/);
  assert.match(app, /onFlagChange\('refinery', \(on\) => \{ if \(!on\) \{ closeWalkthrough\(\);/);
  assert.match(app, /const noColumn = [^\n]*\|\| !!walkthrough;/);
  assert.match(app, /title: 'The walkthrough could not load'/);
});
