// The Refinery page in jsdom: what it tells Chat, its doors into Chat, and the note on typing over a changed value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountRefineryView } from '../ui/public/refinery/view.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { DOORS, DRAFT_TEXT } from '../src/shared/refinery/chat-texts.mjs';

async function mount(n, { door = true, mode = 'po', features = seedFeatures(), fetchImpl = null, route = () => {} } = {}) {
  const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
  const doc = window.document;
  const map = new Map([['worca.refinery.mode', mode]]);
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  const board = { features };
  const opened = [];
  globalThis.FormData = window.FormData;
  const answerBoard = async () => ({ ok: true, json: async () => structuredClone(board) });
  const view = mountRefineryView({ doc, host: doc.getElementById('h'), storage, route,
    fetchImpl: fetchImpl ? (url, opts) => fetchImpl(url, opts, board) ?? answerBoard() : answerBoard, ...(door ? { openChat: (o) => opened.push(o) } : {}) });
  await view.show(String(n));
  const buttons = () => [...doc.querySelectorAll('button')];
  const button = (text) => buttons().find((b) => b.textContent === text && !b.hidden);
  const click = (text) => button(text).click();
  const openRow = (id) => buttons().find((b) => b.classList.contains('rf-row-head') && b.textContent.startsWith(id)).click();
  const type = (name, value) => { const el = doc.querySelector(`.rf-row-open [name="${name}"], .rf-panel-body [name="${name}"]`); el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const count = (text) => buttons().filter((b) => b.textContent === text).length;
  return { doc, view, board, opened, button, click, openRow, type, count };
}

test('context() follows the tab, the open row and the mode', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'stakeholder', rfRow: 'STR-12-1', rfMode: 'po' });
  p.click('Plan');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'plan', rfRow: null, rfMode: 'po' });
  p.click('Developer');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'software', rfRow: null, rfMode: 'dev' });
});

test('the doors fill Chat: the head, a failing row with its quote, the gate', async () => {
  const p = await mount(12);
  p.click('Ask Chat');
  p.openRow('STR-12-3');
  p.type('statement', 'It shall be quick.');
  p.click('Ask Chat to fix this');
  p.click('Ask Chat what is missing');
  assert.deepEqual(p.opened[0], {});
  assert.equal(p.opened[1].text, DOORS.fix);
  assert.equal(p.opened[1].quote.src, 'Refinery STR-12-3');
  assert.match(p.opened[1].quote.text, /^STR-12-3: It shall be quick\.\n\nFailing checks:\n- Unambiguous: /);
  assert.deepEqual(p.opened[2], { text: DOORS.missing });
});

test('Draft with Chat appears once per tab, on the empty stakeholder, software and plan levels', async () => {
  const need = await mount(15);
  assert.equal(need.count('Draft with Chat'), 1);
  need.click('Draft with Chat');
  assert.deepEqual(need.opened[0], { text: DRAFT_TEXT.stakeholder });
  const features = seedFeatures();
  const f = features.find((x) => x.n === 9);
  Object.assign(f, { stage: 'software', requirements: f.requirements.filter((r) => r.level !== 'software'), tasks: [] });
  const dev = await mount(9, { mode: 'dev', features });
  assert.equal(dev.count('Draft with Chat'), 1);
  dev.click('Draft with Chat');
  assert.deepEqual(dev.opened[0], { text: DRAFT_TEXT.software });
  f.stage = 'plan';
  const plan = await mount(9, { mode: 'dev', features });
  plan.click('Plan');
  plan.click('Draft with Chat');
  assert.deepEqual(plan.opened[0], { text: DOORS.draftTasks });
});

test('without openChat there is no door', async () => {
  const p = await mount(15, { door: false });
  for (const text of ['Ask Chat', 'Draft with Chat', 'Ask Chat what is missing', 'Interview me']) assert.equal(p.count(text), 0, text);
});

test('without openChat the new-need panel only adds', async () => {
  const p = await mount('', { door: false });
  p.click('New need');
  assert.deepEqual([p.count('Add the need'), p.count('Add and interview')], [1, 0]);
});

const ticks = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
/** Opens the new-need panel, fills it, presses `button`; the first `refuse` adds fail. */
async function addNeed(button, { refuse = 0 } = {}) {
  const routed = [];
  let refusals = refuse;
  const fetchImpl = (url, opts, board) => {
    if (opts?.method !== 'POST' || !String(url).endsWith('/api/refinery/features')) return null;
    if (refusals-- > 0) return Promise.resolve({ ok: false, status: 400, json: async () => ({ error: 'no' }) });
    board.features.push({ ...structuredClone(board.features.find((f) => f.n === 15)), n: 99, title: 'Faster builds', need: 'Builds take too long.', stage: 'need', requirements: [], tasks: [] });
    return null;
  };
  const p = await mount('', { fetchImpl, route: (x) => routed.push(x) });
  p.click('New need');
  p.type('title', 'Faster builds');
  p.type('need', 'Builds take too long.');
  p.click(button);
  await ticks();
  return { ...p, routed };
}

test('Add and interview: the need is added and opened, then Chat\'s composer is filled; Add the need only adds', async () => {
  const interview = await addNeed('Add and interview');
  assert.equal(interview.routed.at(-1), '99');
  assert.deepEqual(interview.opened, [{ text: DOORS.interview }]);
  const plain = await addNeed('Add the need');
  assert.equal(plain.routed.at(-1), '99');
  assert.deepEqual(plain.opened, []);
});

test('Add and interview: a failed add opens nothing, and the next plain add does not inherit the interview', async () => {
  const p = await addNeed('Add and interview', { refuse: 1 });
  assert.deepEqual([p.opened, p.routed.filter(Boolean)], [[], []]);
  p.click('Add the need');
  await ticks();
  assert.deepEqual([p.opened, p.routed.at(-1)], [[], '99']);
});

test('Interview me: on Need and Stakeholder, for the PO, while there is no live stakeholder requirement', async () => {
  const p = await mount(15);
  assert.deepEqual([p.count('Interview me'), p.count('Draft with Chat')], [1, 1]);
  p.click('Need');
  assert.equal(p.count('Interview me'), 1);
  p.click('Interview me');
  assert.deepEqual(p.opened, [{ text: DOORS.interview }]);
  const dev = await mount(15, { mode: 'dev' });
  for (const tab of ['Stakeholder', 'Need']) { dev.click(tab); assert.equal(dev.count('Interview me'), 0, tab); }
  const features = seedFeatures();
  const requirement = { ...structuredClone(features.flatMap((f) => f.requirements).find((r) => r.level === 'stakeholder')), id: 'STR-15-1', status: 'draft', derivesFrom: [] };
  features.find((f) => f.n === 15).requirements = [requirement];
  for (const [status, shown] of [['draft', 0], ['dropped', 1]]) {
    requirement.status = status;
    const q = await mount(15, { features });
    assert.equal(q.count('Interview me'), shown, `Stakeholder, ${status}`);
    q.click('Need');
    assert.equal(q.count('Interview me'), shown, `Need, ${status}`);
  }
});

test('typing is kept when the saved value changes under it, with a note naming the fields', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  p.type('statement', 'My own words shall stay.');
  assert.equal(p.doc.querySelector('.rf-stale'), null);
  p.board.features.find((x) => x.n === 12).requirements.find((r) => r.id === 'STR-12-1').statement = 'Applied from Chat.';
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-stale').textContent, 'Changed on the card since you started typing: Statement. Your typing is kept; Discard changes shows the saved text.');
  assert.equal(p.doc.querySelector('[name="statement"]').value, 'My own words shall stay.');
  p.click('Discard changes');
  assert.equal(p.doc.querySelector('.rf-stale'), null);
  assert.equal(p.doc.querySelector('[name="statement"]').value, 'Applied from Chat.');
});
