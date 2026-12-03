// The Refinery page in jsdom: what it tells Chat, its doors into Chat, and the note on typing over a changed value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountRefineryView } from '../ui/public/refinery/view.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { DOORS, DRAFT_TEXT } from '../src/shared/refinery/chat-texts.mjs';

async function mount(n, { door = true, mode = 'po', features = seedFeatures() } = {}) {
  const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
  const doc = window.document;
  const map = new Map([['worca.refinery.mode', mode]]);
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  const board = { features };
  const opened = [];
  globalThis.FormData = window.FormData;
  const view = mountRefineryView({ doc, host: doc.getElementById('h'), storage, route: () => {},
    fetchImpl: async () => ({ ok: true, json: async () => structuredClone(board) }), ...(door ? { openChat: (o) => opened.push(o) } : {}) });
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
  for (const text of ['Ask Chat', 'Draft with Chat', 'Ask Chat what is missing']) assert.equal(p.count(text), 0, text);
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
