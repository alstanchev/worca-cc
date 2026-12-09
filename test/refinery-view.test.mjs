// The Refinery page in jsdom: the list, the feature page, what it tells Chat, its doors into Chat, the rows and forms,
// the tasks, Documents and History, and the rows a waiting Chat proposal would add.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { mountRefineryView } from '../ui/public/refinery/view.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { DOORS, DRAFT_TEXT } from '../src/shared/refinery/chat-texts.mjs';
import { previewProposal, validateProposal } from '../src/shared/refinery/proposal.mjs';
import { renderDocument } from '../src/shared/refinery/documents.mjs';

async function mount(n, { door = true, mode = 'po', features = seedFeatures(), fetchImpl = null, route = () => {}, answer, map = new Map(), holdLoad = false, layout } = {}) {
  const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
  const doc = window.document;
  if (!map.has('worca.refinery.mode')) map.set('worca.refinery.mode', mode);
  if (layout && !map.has('worca.refinery.layout')) map.set('worca.refinery.layout', layout);
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  const board = { features };
  const opened = [];
  const calls = [];
  globalThis.FormData = window.FormData;
  const view = mountRefineryView({ doc, host: doc.getElementById('h'), storage, route,
    fetchImpl: async (path, init = {}) => {
      const call = { method: init.method, path, body: init.body ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const own = fetchImpl ? fetchImpl(path, init, board) : null;
      if (own) return own;
      const given = answer?.(call, board);
      const [status, data] = given || [200, path === '/api/refinery/projects' ? { projects: [{ key: 'app', name: 'App' }] }
        : path === '/api/workflows' ? { workflows: [{ id: 'wf_default', name: 'Default' }, { id: 'wf_memory_defrag', name: 'Defrag' }] }
          : path.includes('/run-text') ? { title: 't', prompt: `# prompt ${path.split('note=')[1]}`, sourceBranch: null, startsFrom: "the project's current branch", workflowId: 'wf_auto', earlier: [] } : board];
      return { ok: status < 300, status, json: async () => structuredClone(data) };
    }, ...(door ? { openChat: (o) => opened.push(o) } : {}) });
  const shown = view.show(String(n));
  if (!holdLoad) await shown;
  const buttons = () => [...doc.querySelectorAll('button')];
  const button = (text) => buttons().find((b) => b.textContent === text && !b.hidden);
  const click = (text) => button(text).click();
  const openRow = (id) => doc.querySelector(`[data-row="${id}"] .rf-row-head`).click();
  const type = (name, value) => { const el = doc.querySelector(`.rf-row-open [name="${name}"], .rf-needform [name="${name}"], .rf-newneed [name="${name}"]`); el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const count = (text) => buttons().filter((b) => b.textContent === text).length;
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const text = () => (doc.querySelector('.rf-page') || doc.querySelector('.rf-list'))?.textContent || '';
  const submit = (selector) => doc.querySelector(selector).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  const editRow = () => [...doc.querySelectorAll('.rf-row-open button')].find((b) => b.textContent === 'Edit').click();
  const openButtons = () => [...doc.querySelectorAll('.rf-row-open button')].map((b) => b.textContent);
  const chips = (id) => Object.fromEntries([...doc.querySelectorAll(`[data-row="${id}"] .rf-row-head .rf-chip`)].map((c) => [c.textContent, c.className.replace('rf-chip', '').trim()]));
  return { shown, window, doc, view, board, opened, calls, map, button, click, openRow, type, count, tick, text, submit, openButtons, chips, editRow };
}
const ticks = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const input = (p, el) => el.dispatchEvent(new p.window.Event('input', { bubbles: true }));

test('T-X1 context() follows the view, the open row and the mode', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'stakeholder', rfRow: 'STR-12-1', rfMode: 'po', rfStage: 'stakeholder' });
  p.click('Documents');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'documents', rfRow: null, rfMode: 'po', rfStage: 'stakeholder' });
  p.click('#12');
  p.click('Developer');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'software', rfRow: null, rfMode: 'dev', rfStage: 'stakeholder' });
});

test('the doors fill Chat: the page, a failing row with its quote, the gate', async () => {
  const p = await mount(12);
  p.click('Ask in Chat');
  p.click('Ask in Chat what is missing');
  p.openRow('STR-12-3');
  p.editRow();
  p.type('statement', 'It shall be quick.');
  p.click('Fix this in Chat');
  assert.deepEqual(p.opened[0], {});
  assert.deepEqual(p.opened[1], { text: DOORS.missing });
  assert.equal(p.opened[2].text, DOORS.fix);
  assert.equal(p.opened[2].quote.src, 'Refinery STR-12-3');
  assert.match(p.opened[2].quote.text, /^STR-12-3: It shall be quick\.\n\nFailing checks:\n- Unambiguous: /);
  const read = await mount(12);
  read.openRow('STR-12-3');
  read.click('Fix this in Chat');
  assert.match(read.opened[0].quote.text, /^STR-12-3: The notification shall be sent quickly/);
});

test('Draft in Chat appears once, on the empty stakeholder, software and task levels', async () => {
  const need = await mount(15);
  assert.equal(need.count('Draft in Chat'), 1);
  need.click('Draft in Chat');
  assert.deepEqual(need.opened[0], { text: DRAFT_TEXT.stakeholder });
  const features = seedFeatures();
  const f = features.find((x) => x.n === 9);
  Object.assign(f, { stage: 'software', requirements: f.requirements.filter((r) => r.level !== 'software'), tasks: [] });
  const dev = await mount(9, { mode: 'dev', features });
  assert.equal(dev.count('Draft in Chat'), 1);
  dev.click('Draft in Chat');
  assert.deepEqual(dev.opened[0], { text: DRAFT_TEXT.software });
  f.stage = 'plan';
  const plan = await mount(9, { mode: 'dev', features });
  plan.click('Draft in Chat');
  assert.deepEqual(plan.opened[0], { text: DOORS.draftTasks });
});

test('without openChat there is no door', async () => {
  const p = await mount(15, { door: false });
  for (const text of ['Ask in Chat', 'Draft in Chat', 'Ask in Chat what is missing', 'Interview me']) assert.equal(p.count(text), 0, text);
  assert.doesNotMatch(p.text(), /Ask Chat|Draft with Chat/);
});

test('without openChat the new-need card only adds', async () => {
  const p = await mount('', { door: false });
  p.click('New need');
  assert.deepEqual([p.count('Add the need'), p.count('Add and interview')], [1, 0]);
});

/** Opens the new-need card, fills it, presses `button`; the first `refuse` adds fail. */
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

test('Interview me: once, on the empty Stakeholder level, for the PO, while there is no live stakeholder requirement', async () => {
  const p = await mount(15);
  assert.deepEqual([p.count('Interview me'), p.count('Draft in Chat')], [1, 1]);
  p.click('Interview me');
  assert.deepEqual(p.opened, [{ text: DOORS.interview }]);
  const dev = await mount(15, { mode: 'dev' });
  assert.equal(dev.count('Interview me'), 0);
  const features = seedFeatures();
  const requirement = { ...structuredClone(features.flatMap((f) => f.requirements).find((r) => r.level === 'stakeholder')), id: 'STR-15-1', status: 'draft', derivesFrom: [] };
  features.find((f) => f.n === 15).requirements = [requirement];
  for (const [status, shown] of [['draft', 0], ['dropped', 1]]) {
    requirement.status = status;
    assert.equal((await mount(15, { features })).count('Interview me'), shown, status);
  }
});

test('T-L3 the list: rows are buttons with no current mark; no count chips; New need follows the mode; the card opens in place', async () => {
  const p = await mount('', { layout: 'list' });
  const rows = [...p.doc.querySelectorAll('.rf-lrow')];
  assert.ok(rows.length >= 9 && rows.every((r) => r.tagName === 'BUTTON' && !r.hasAttribute('aria-current')));
  assert.ok(rows.every((r) => !/Your turn|STR \d|SWR \d|Tasks \d/.test(r.textContent)));
  assert.match(rows[0].textContent, /^#\d+/);
  assert.deepEqual([...p.doc.querySelectorAll('.rf-group h2')].map((h) => h.textContent.replace(/\d+$/, '')), ['Your turn', 'With the developer', 'Done']);
  assert.equal(rows[0].querySelectorAll('.rf-track .rf-step').length, 9);
  p.click('New need');
  assert.ok(p.doc.querySelector('.rf-newneed'));
  p.click('Cancel');
  assert.equal(p.doc.querySelector('.rf-newneed'), null);
  const dev = await mount('', { mode: 'dev', layout: 'list' });
  assert.equal(dev.button('New need').disabled, true);
  assert.equal(dev.button('New need').title, 'Needs are added in PO mode');
  const build = await mount('', { mode: 'dev', layout: 'list', features: seedFeatures().map((f) => (f.n === 8 ? { ...f, tasks: [{ ...f.tasks[0], done: { how: 'hand', by: 'I', at: 'x' } }, { ...f.tasks[1], run: { runId: 'r', status: 'running' } }] } : f)) });
  const chipsOf = [...build.doc.querySelectorAll('.rf-lrow')].find((r) => r.textContent.startsWith('#8')).textContent;
  assert.match(chipsOf, /1 of 2 done/);
  assert.match(chipsOf, /Being built/);
  assert.match(chipsOf, /Build/);
});

test('T-P1 the page: back link, no Close, Documents marked, an unknown number routes back', async () => {
  const routed = [];
  const p = await mount(12, { route: (x) => routed.push(x) });
  assert.ok(p.doc.querySelector('.rf-page'));
  assert.equal(p.count('Close'), 0);
  assert.equal(p.doc.querySelector('[aria-current="step"]').textContent, 'Stakeholder');
  p.click('Requirements');
  assert.equal(routed.at(-1), '');
  assert.equal(p.doc.querySelector('.rf-crumb[aria-current="page"]').textContent, '#12');
  p.click('Documents');
  assert.equal(p.doc.querySelector('.rf-crumb[aria-current="page"]').textContent, 'Documents');
  const gone = [];
  await mount(999, { route: (x) => gone.push(x) });
  assert.deepEqual(gone, ['']);
});

test('T-H2 the gate: disabled with what is missing, enabled when clear, a refusal keeps the page, later stages', async () => {
  const p = await mount(12);
  assert.equal(p.button('Agree stakeholder requirements').disabled, true);
  const missing = p.doc.querySelector('details.rf-missing');
  assert.equal(missing.querySelector('summary').textContent, 'What is missing');
  assert.ok(missing.querySelectorAll('li').length >= 1);
  assert.doesNotMatch(missing.textContent, /[✓✗]/u);
  const features = seedFeatures();
  features.find((f) => f.n === 11).stage = 'stakeholder';
  const ready = await mount(11, { features, answer: (c) => (c.path.includes('/gates/') ? [409, { error: 'Not so fast.' }] : null) });
  const gate = ready.button('Agree stakeholder requirements');
  assert.ok(!gate.disabled && gate.classList.contains('btn-primary'));
  assert.equal(ready.doc.querySelector('details.rf-missing'), null);
  gate.click();
  await ready.tick();
  assert.deepEqual([ready.calls.at(-1).method, ready.calls.at(-1).path], ['POST', '/api/refinery/features/11/gates/agree-stakeholder']);
  assert.equal(ready.doc.querySelector('.rf-msg').textContent, 'Not so fast.');
  assert.ok(ready.doc.querySelector('.rf-page'));
  const build = await mount(8, { mode: 'dev' });
  assert.equal(build.button('Work is done').disabled, true, 'the finish-build gate');
  assert.match((await mount(7, { mode: 'dev' })).doc.querySelector('.rf-gate').textContent, /^Verification and acceptance are not part of Refinery yet\.$/);
  assert.match((await mount(5)).doc.querySelector('.rf-gate').textContent, /^AcceptedVerification and acceptance are not part of Refinery yet\.$/);
});

test('T-H3 the need: Edit beside the title for the PO, saved with today\'s PATCH; the reopened line', async () => {
  const features = seedFeatures();
  features.find((f) => f.n === 12).reopened = { who: 'Maria', from: 'ready', why: 'Rethink the owners' };
  const p = await mount(12, { features });
  assert.match(p.doc.querySelector('.rf-reopened').textContent, /^Reopened by Maria from Ready for development: Rethink the owners$/);
  p.click('Edit');
  p.type('title', 'New title');
  p.type('need', 'New need.');
  p.submit('.rf-needform');
  await p.tick();
  assert.deepEqual(p.calls.at(-1), { method: 'PATCH', path: '/api/refinery/features/12', body: { title: 'New title', need: 'New need.', mode: 'po' } });
  p.click('Edit');
  p.type('title', 'Typed');
  p.click('Cancel');
  assert.equal(p.map.get('worca.refinery.drafts'), '{}');
  assert.equal((await mount(12, { mode: 'dev' })).count('Edit'), 0);
});

test('T-R5 a row: id, statement, trace, hidden dots, chips; open: check chips with icons, Accepted when / Passes when', async () => {
  const p = await mount(12);
  const head = p.doc.querySelector('[data-row="STR-12-3"] .rf-row-head');
  assert.match(head.textContent, /^STR-12-3The notification shall be sent quickly/);
  assert.equal(head.querySelector('.rf-dots').getAttribute('aria-hidden'), 'true');
  assert.ok(head.querySelectorAll('.rf-dot.is-fail').length > 0);
  assert.equal(head.getAttribute('aria-expanded'), 'false');
  p.openRow('STR-12-3');
  const open = p.doc.querySelector('[data-row="STR-12-3"] .rf-row-open');
  assert.ok(open.querySelectorAll('.rf-check .ic').length > 0);
  assert.match(open.querySelector('.rf-check.is-no').textContent, /Unambiguous.*"quickly"/);
  assert.match(open.textContent, /Accepted when/);
  const dev = await mount(10, { mode: 'dev' });
  dev.openRow('SWR-10-1');
  assert.match(dev.doc.querySelector('[data-row="SWR-10-1"] .rf-row-open').textContent, /Passes when/);
});

test('T-R6 no check mark, cross or lone dot is drawn as text anywhere the seed reaches', async () => {
  const lone = (doc) => [...doc.querySelectorAll('*')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() === '·'));
  for (const mode of ['po', 'dev']) {
    for (const layout of ['columns', 'list']) {
      const list = await mount('', { mode, layout });
      assert.doesNotMatch(list.doc.body.textContent, /[✓✗]/u);
      assert.equal(lone(list.doc).length, 0);
    }
    for (const n of [5, 6, 7, 8, 9, 10, 11, 12, 14, 15]) {
      const p = await mount(n, { mode });
      for (const head of [...p.doc.querySelectorAll('.rf-row-head')]) { head.click(); }
      assert.doesNotMatch(p.doc.body.textContent, /[✓✗]/u, `#${n} ${mode}`);
      assert.equal(lone(p.doc).length, 0, `#${n} ${mode}`);
    }
  }
});

test('T-R7 the vague words of an open statement are marked, nowhere else', async () => {
  const p = await mount(12);
  p.openRow('STR-12-3');
  assert.deepEqual([...p.doc.querySelectorAll('mark')].map((m) => m.textContent), ['quickly', 'it', 'easy']);
  assert.ok([...p.doc.querySelectorAll('mark')].every((m) => m.closest('.rf-statement')));
  p.editRow();
  assert.equal(p.doc.querySelectorAll('mark').length, 0);
});

test('T-C a chain line opens that row; T-G2 the Gaps section lists the gaps and opens the row', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('STR-10-1');
  [...p.doc.querySelectorAll('.rf-chain button')].find((b) => b.textContent.startsWith('SWR-10-1')).click();
  assert.equal(p.doc.querySelector('[data-row="SWR-10-1"] .rf-row-head').getAttribute('aria-expanded'), 'true');
  assert.equal(p.doc.querySelector('[data-row="STR-10-1"] .rf-row-head').getAttribute('aria-expanded'), 'false');
  assert.match(p.doc.querySelector('[data-row="SWR-10-1"] .rf-chain').textContent, /BR-10-1.*STR-10-1.*This requirementSWR-10-1/s);
  const g = await mount(10, { mode: 'dev' });
  const gaps = [...g.doc.querySelectorAll('.rf-gaps .rf-gap')];
  assert.deepEqual(gaps.map((b) => [b.textContent.slice(0, 8), b.querySelector('.rf-chip').textContent]), [['STR-10-3', 'Nothing derives']]);
  gaps[0].click();
  assert.equal(g.doc.querySelector('[data-row="STR-10-3"] .rf-row-head').getAttribute('aria-expanded'), 'true');
  assert.equal((await mount(12)).doc.querySelector('.rf-gaps'), null);
});

test('T-F1 read view against form: Edit shows the form, Cancel returns and drops the draft; a draft opens in the form; another mode has no Edit', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  assert.deepEqual(p.openButtons().filter((t) => t === 'Edit'), ['Edit']);
  assert.equal(p.doc.querySelector('.rf-row-open form'), null);
  p.editRow();
  p.type('statement', 'Typed words shall stay.');
  assert.equal(p.doc.querySelector('[data-row="STR-12-1"] .rf-unsaved').hidden, false);
  const again = await mount(12, { map: p.map });
  again.openRow('STR-12-1');
  assert.equal(again.doc.querySelector('.rf-row-open [name="statement"]').value, 'Typed words shall stay.');
  again.click('Cancel');
  assert.equal(again.doc.querySelector('.rf-row-open form'), null);
  assert.equal(again.map.get('worca.refinery.drafts'), '{}');
  const dev = await mount(12, { mode: 'dev' });
  dev.openRow('STR-12-1');
  assert.ok(!dev.openButtons().includes('Edit'));
});

test('a stored draft never opens a form on a proposed-edit row or on a level that is no longer editable', async () => {
  const p = await proposing();
  p.map.set('worca.refinery.drafts', JSON.stringify({ 'req:10:SWR-10-1': { statement: 'Typed.' } }));
  const q = await mount(10, { mode: 'dev', map: p.map });
  q.openRow('SWR-10-1');
  assert.ok(q.doc.querySelector('.rf-row-open [name="statement"]'), 'the draft opens the form when nothing is proposed');
  q.doc.dispatchEvent(new q.window.CustomEvent('refinery:proposal', { detail: { feature: 10, cardId: 'c', state: 'waiting', summary: p.card.summary, changes: p.card.changes } }));
  assert.equal(q.doc.querySelector('.rf-row-open [name="statement"]'), null, 'proposed edit: the read view only');
  p.map.set('worca.refinery.mode', 'po');
  const po = await mount(10, { mode: 'po', map: p.map });
  po.openRow('SWR-10-1');
  assert.equal(po.doc.querySelector('.rf-row-open [name="statement"]'), null, 'not editable in this mode');
});

test('tasks written before a reopen are still listed above the plan stage, in both modes', async () => {
  for (const mode of ['po', 'dev']) {
    const features = seedFeatures();
    features.find((f) => f.n === 8).stage = 'software';
    const p = await mount(8, { mode, features });
    const tasks = p.doc.querySelector('[data-level="tasks"]');
    assert.ok(tasks && tasks.querySelectorAll('.rf-row').length >= 1, mode);
    assert.equal(/Tasks are written once/.test(tasks.textContent), mode === 'dev', mode);
    assert.equal(tasks.querySelector('button:not(.rf-row-head)'), null, 'read only');
  }
});

test('T-F2 toggles submit the same derivesFrom list the checkboxes did; no checkbox in the page', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-2');
  p.doc.querySelector('.rf-row-open .rf-actions button').click();
  const press = (id) => p.doc.querySelector(`.rf-row-open .rf-picks button[value="${id}"]`);
  assert.equal(press('STR-10-1').getAttribute('aria-pressed'), 'true');
  press('STR-10-3').click();
  press('STR-10-1').click();
  p.submit('.rf-row-open form');
  await p.tick();
  const patch = p.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.path, '/api/refinery/features/10/requirements/SWR-10-2');
  assert.deepEqual(patch.body.derivesFrom, ['STR-10-3']);
  assert.equal(p.doc.querySelectorAll('.rf-page input[type="checkbox"]:not([role="switch"])').length, 0);
});

test('T-F3 a pressed toggle survives a repaint and a new mount, and the row says Unsaved', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-2');
  p.doc.querySelector('.rf-row-open .rf-actions button').click();
  p.doc.querySelector('.rf-row-open .rf-picks button[value="STR-10-3"]').click();
  p.board.features.find((f) => f.n === 10).title = 'Renamed';
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-row-open .rf-picks button[value="STR-10-3"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.doc.querySelector('[data-row="SWR-10-2"] .rf-unsaved').hidden, false);
  const again = await mount(10, { mode: 'dev', map: p.map });
  again.openRow('SWR-10-2');
  assert.equal(again.doc.querySelector('.rf-row-open .rf-picks button[value="STR-10-3"]').getAttribute('aria-pressed'), 'true');
});

test('T-F4 the live chips follow typing; typing is kept when the saved value changes under it, with a note naming the fields', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  p.editRow();
  assert.equal([...p.doc.querySelectorAll('.rf-row-open .rf-check.is-no b')].some((b) => b.textContent === 'Unambiguous'), false);
  p.type('statement', 'My own words shall stay, quickly.');
  assert.equal([...p.doc.querySelectorAll('.rf-row-open .rf-check.is-no b')].some((b) => b.textContent === 'Unambiguous'), true);
  assert.equal(p.doc.querySelector('.rf-stale'), null);
  p.board.features.find((x) => x.n === 12).requirements.find((r) => r.id === 'STR-12-1').statement = 'Applied from Chat.';
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-stale').textContent, 'Changed on the card since you started typing: Statement. Your typing is kept; Discard changes shows the saved text.');
  assert.equal(p.doc.querySelector('[name="statement"]').value, 'My own words shall stay, quickly.');
  p.click('Discard changes');
  assert.equal(p.doc.querySelector('.rf-stale'), null);
  assert.equal(p.doc.querySelector('[name="statement"]').value, 'Applied from Chat.');
});

test('T-F5 the add row creates the requirement and opens it in the form; the doors sit beside it on an empty level', async () => {
  const fetchImpl = (url, opts, board) => {
    if (opts?.method !== 'POST' || !String(url).endsWith('/requirements')) return null;
    const f = board.features.find((x) => x.n === 15);
    f.requirements.push({ ...structuredClone(seedFeatures()[2].requirements[1]), id: 'STR-15-1', statement: '', derivesFrom: [] });
    return null;
  };
  const p = await mount(15, { fetchImpl });
  assert.deepEqual([p.count('Add a stakeholder requirement'), p.count('Add a business requirement'), p.count('Draft in Chat'), p.count('Interview me')], [1, 1, 1, 1]);
  p.click('Add a stakeholder requirement');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.method === 'POST').body, { level: 'stakeholder', mode: 'po' });
  assert.ok(p.doc.querySelector('[data-row="STR-15-1"] .rf-row-open form'));
  assert.equal(p.count('Interview me'), 0);
});

// ---- the tasks ----
const RUN = (over = {}) => ({ runId: 'abcdef0123456789', status: 'running', workflowId: 'wf_auto', startedBy: 'Ivan', startedAt: '2026-12-04T10:00:00.000Z', ...over });
const done = { how: 'hand', by: 'Ivan', at: '2026-12-02T10:00:00.000Z', note: 'x' };
/** Feature #8 in Build with a project, changed by `fn`. */
async function building(fn, opts = {}) {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 8);
  f.project = { key: 'app', name: 'App' };
  fn?.(f);
  const p = await mount(8, { mode: 'dev', features, ...opts });
  await p.tick();
  return p;
}

test('T-T1 task rows: the state chip by state, Waiting for you, Suspect, the size', async () => {
  const p = await building((f) => {
    f.tasks[0].run = RUN({ branch: 'worca/one' });
    f.tasks[0].live = { waiting: true };
    f.tasks[0].suspect = true;
    f.tasks[1].done = done;
  });
  assert.deepEqual(p.chips('T-8-1'), { S: 'grey', 'Being built': 'peach', 'Waiting for you': 'warn', Suspect: 'warn' });
  assert.deepEqual(p.chips('T-8-2'), { M: 'grey', Done: 'ok' });
  for (const [status, label, tone] of [['error', 'Failed', 'red'], ['stopped', 'Stopped', 'red'], ['paused', 'Paused', 'warn']]) {
    const q = await building((f) => { f.tasks[0].run = RUN({ status }); });
    assert.equal(q.chips('T-8-1')[label], tone, status);
  }
  const todo = await building();
  assert.equal(todo.chips('T-8-1')['To do'], 'grey');
});

test('T-T2 an open task: description, chain, facts, attempts with only the current one linked', async () => {
  const p = await building((f) => {
    f.tasks[0].description = 'Write the importer.';
    f.tasks[0].run = RUN({ branch: 'worca/one' });
    f.tasks[0].runs = [RUN({ runId: '1111111111111111', status: 'error' }), RUN({ runId: '2222222222222222', status: 'stopped' })];
    f.tasks[0].live = { waiting: true, costUsd: 0.5, href: '#running/abc', pr: { url: 'https://example.test/pull/12', number: 12, state: 'OPEN' } };
  });
  assert.match(p.doc.querySelector('[data-row="T-8-1"] .rf-sub').textContent, /^Run abcdef01 · Auto · \$0\.50 · branch worca\/one$/);
  p.openRow('T-8-1');
  const open = p.doc.querySelector('[data-row="T-8-1"] .rf-row-open');
  assert.match(open.textContent, /Write the importer\./);
  assert.match(open.querySelector('.rf-chain').textContent, /SWR-8-1.*This taskT-8-1/s);
  assert.equal(open.querySelector('dd.rf-mono').textContent, 'worca/one');
  const attempts = [...open.querySelectorAll('.rf-attempts .rf-run')];
  assert.equal(attempts.length, 3);
  assert.match(attempts[0].textContent, /Run 11111111.*error/);
  assert.equal(attempts[0].querySelector('a'), null);
  assert.deepEqual([...attempts[2].querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('rel')]), [['Open the run', '#running/abc', null], ['Pull request #12', 'https://example.test/pull/12', 'noopener']]);
  assert.equal(p.button('Start work'), undefined, 'the task is being built');
  p.openRow('T-8-2');
  assert.equal(p.button('Start work').disabled, true);
  assert.equal(p.button('Start work').title, 'T-8-1 is being built. One task at a time.');
  const failed = await building((f) => { f.tasks[0].run = RUN({ status: 'error' }); f.tasks[1].done = done; });
  failed.openRow('T-8-1');
  assert.equal(failed.button('Start again').disabled, false);
  failed.openRow('T-8-2');
  failed.click('Undo');
  await failed.tick();
  assert.deepEqual(failed.calls.at(-1).body, { undo: true, mode: 'dev' });
});

test('T-T3 the Start form: preview, a refusal in the form, Start anyway', async () => {
  let refusals = 0;
  const p = await building(null, { answer: (c) => {
    if (!c.path.endsWith('/start')) return null;
    refusals += 1;
    if (refusals === 1) return [403, { error: 'total cost limit reached', code: 'RUN_REFUSED' }];
    if (!c.body.confirmEarlier) return [409, { error: 'T-8-1 not done.', code: 'EARLIER_NOT_DONE', ids: ['T-8-1'] }];
    return null;
  } });
  p.openRow('T-8-2');
  p.click('Start work');
  await p.tick();
  assert.match(p.text(), /Starts from: the project's current branch/);
  assert.deepEqual([...p.doc.querySelectorAll('.rf-startform option')].map((o) => o.textContent), ['Auto', 'Default']);
  const note = p.doc.querySelector('.rf-startform [name="note"]');
  note.value = 'Careful';
  input(p, note);
  const form = p.doc.querySelector('.rf-startform');
  note.dispatchEvent(new p.window.Event('blur'));
  await p.tick();
  assert.equal(p.doc.querySelector('.rf-startform'), form, 'updated in place');
  assert.equal(p.doc.querySelector('[data-part="prompt"]').textContent, '# prompt Careful');
  p.submit('.rf-startform');
  await p.tick();
  assert.match(p.text(), /total cost limit reached/);
  p.submit('.rf-startform');
  await p.tick();
  assert.match(p.text(), /T-8-1 is not done\. This run will not have its work\. Start anyway\?/);
  p.click('Start anyway');
  await p.tick();
  assert.deepEqual(p.calls.at(-1).body, { workflowId: 'wf_auto', note: 'Careful', confirmEarlier: true, mode: 'dev' });
  assert.equal(p.doc.querySelector('.rf-startform'), null);
});

test('T-T4 task edit in Plan: Edit, the form, PATCH with title, description, size and satisfies; none in Build', async () => {
  const features = seedFeatures();
  const p = await mount(9, { mode: 'dev', features });
  p.openRow('T-9-1');
  p.doc.querySelector('[data-row="T-9-1"] .rf-actions button').click();
  p.type('title', 'Renamed task');
  p.doc.querySelector('.rf-row-open .rf-picks button[value="SWR-9-2"]').click();
  p.submit('.rf-row-open form');
  await p.tick();
  const patch = p.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.path, '/api/refinery/features/9/tasks/T-9-1');
  assert.deepEqual(patch.body, { title: 'Renamed task', description: '', size: features.find((f) => f.n === 9).tasks[0].size, satisfies: ['SWR-9-1', 'SWR-9-2'], mode: 'dev' });
  const build = await building();
  build.openRow('T-8-1');
  assert.ok(!build.openButtons().includes('Edit'));
  assert.equal(build.doc.querySelector('.rf-addtask'), null);
});

test('the project line: pick one, set, none registered, and the PO sentence', async () => {
  const pick = await building((f) => { delete f.project; f.stage = 'plan'; });
  assert.deepEqual([...pick.doc.querySelectorAll('[name="project"] option')].map((o) => o.textContent), ['App']);
  pick.submit('form.rf-project');
  await pick.tick();
  assert.deepEqual(pick.calls.find((c) => c.method === 'PUT').body, { project: 'app', startBranch: '', mode: 'dev' });
  const set = await building((f) => { f.startBranch = 'main'; });
  assert.match(set.text(), /Project: App · starts from main/);
  assert.equal(set.count('Change'), 1);
  assert.equal((await building((f) => { f.tasks[0].run = RUN(); })).count('Change'), 0);
  const none = await building((f) => { delete f.project; }, { answer: (c) => (c.path === '/api/refinery/projects' ? [200, {}] : null) });
  assert.match(none.text(), /Add a git project in Worca first/);
  assert.equal(none.doc.querySelector('.rf-project a').getAttribute('href'), '#projects');
  assert.match((await building((f) => { delete f.project; }, { mode: 'po' })).text(), /No project yet\./);
});

test('a repaint keeps the focused field, the opened details, a pressed toggle\'s focus and the scroll', async () => {
  const p = await building();
  let top = 0;
  Object.defineProperty(p.doc.getElementById('h'), 'scrollTop', { get: () => top, set: (v) => { top = v; } });
  p.openRow('T-8-2');
  p.click('Start work');
  await p.tick();
  p.doc.querySelector('details.rf-prompt').open = true;
  const note = p.doc.querySelector('.rf-startform [name="note"]');
  note.focus();
  note.value = 'abc';
  input(p, note);
  note.setSelectionRange(1, 2);
  top = 120;
  p.board.features.find((x) => x.n === 8).title = 'Renamed';
  await p.view.changed();
  const again = p.doc.querySelector('.rf-startform [name="note"]');
  assert.notEqual(again, note);
  assert.equal(p.doc.activeElement, again);
  assert.deepEqual([again.value, again.selectionStart, again.selectionEnd], ['abc', 1, 2]);
  assert.equal(p.doc.querySelector('details.rf-prompt').open, true);
  assert.equal(top, 120, 'same place: the scroll stays');
  p.click('Documents');
  assert.equal(top, 0, 'another place: the top');
  const q = await mount(10, { mode: 'dev' });
  q.openRow('SWR-10-2');
  q.doc.querySelector('.rf-row-open .rf-actions button').click();
  const toggle = q.doc.querySelector('.rf-row-open .rf-picks button[value="STR-10-3"]');
  toggle.focus();
  toggle.click();
  q.board.features.find((x) => x.n === 10).title = 'Renamed';
  await q.view.changed();
  const kept = q.doc.querySelector('.rf-row-open .rf-picks button[value="STR-10-3"]');
  assert.notEqual(kept, toggle);
  assert.equal(q.doc.activeElement, kept);
});

test('Done by hand asks for the note; the switch posts and says why it turned off', async () => {
  const p = await building((f) => { f.autoOff = { why: 'T-8-1 did not finish.', at: 'x' }; });
  assert.match(p.text(), /Turned off: T-8-1 did not finish\./);
  p.openRow('T-8-1');
  p.click('Done by hand');
  const note = p.doc.querySelector('.rf-task-acts [name="note"]');
  assert.equal(note.required, true);
  note.value = 'In the console';
  p.submit('.rf-task-acts form');
  await p.tick();
  assert.deepEqual(p.calls.at(-1).body, { note: 'In the console', mode: 'dev' });
  const box = p.doc.querySelector('.rf-auto input[role="switch"]');
  box.checked = true;
  box.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.tick();
  assert.deepEqual([p.calls.at(-1).path, p.calls.at(-1).body], ['/api/refinery/features/8/auto', { on: true, mode: 'dev' }]);
});

test('PO mode shows the states and no buttons or fields in Tasks', async () => {
  const p = await building((f) => { f.tasks[0].done = done; f.tasks[1].run = RUN({ status: 'error' }); }, { mode: 'po' });
  assert.match(p.text(), /Done by Ivan on 2026-12-02/);
  assert.match(p.text(), /Did not finish/);
  const tasks = p.doc.querySelector('[data-level="tasks"]');
  assert.equal(tasks.querySelector('button:not(.rf-row-head)'), null);
  assert.equal(tasks.querySelector('input'), null);
  assert.match(p.doc.querySelector('.rf-gate').textContent, /Waiting for the Developer: work is done\./);
});

test('Build again on a done task to confirm; Still holds; Remove only without a run', async () => {
  const plan = await building((f) => { f.stage = 'plan'; f.tasks[0].done = done; f.tasks[0].suspect = true; f.tasks[0].run = RUN({ status: 'done' }); });
  plan.openRow('T-8-1');
  assert.deepEqual(plan.openButtons().filter((t) => ['Still holds', 'Build again', 'Remove'].includes(t)), ['Still holds', 'Build again']);
  plan.click('Build again');
  await plan.tick();
  assert.deepEqual(plan.calls.at(-1).body, { rebuild: true, mode: 'dev' });
  plan.openRow('T-8-2');
  assert.ok(plan.openButtons().includes('Remove'));
});

// ---- Documents and History ----
test('T-D1 Documents: the kind switch, Copy as Markdown to a stubbed clipboard, a refusal in the message', async () => {
  const p = await mount(12);
  const written = [];
  Object.defineProperty(p.window.navigator, 'clipboard', { value: { writeText: async (t) => { written.push(t); } }, configurable: true });
  p.click('Documents');
  assert.equal(p.doc.querySelector('.rf-doc').textContent, renderDocument('StRS', seedFeatures().find((f) => f.n === 12)));
  p.click('Copy as Markdown');
  await p.tick();
  assert.deepEqual(written, [p.doc.querySelector('.rf-doc').textContent]);
  assert.ok(p.button('Copied'));
  p.click('SRS');
  assert.ok(p.button('Copy as Markdown'));
  assert.equal(p.doc.querySelector('.rf-section .seg [aria-pressed="true"]').textContent, 'SRS');
  Object.defineProperty(p.window.navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied'); } }, configurable: true });
  p.click('Copy as Markdown');
  await p.tick();
  assert.equal(p.doc.querySelector('.rf-msg').textContent, 'Could not copy: denied');
  assert.ok(p.button('Copy as Markdown'));
});

test('T-D2 History: day headings, rows, and the empty sentence', async () => {
  const p = await mount(12);
  p.click('History');
  assert.match(p.doc.querySelector('.rf-views h2').textContent, /^\d{1,2} [A-Z][a-z]{2}( \d{4})?$/);
  assert.match(p.doc.querySelector('.rf-event').textContent, /^\d\d:\d\dNeed addedMaria \(PO\)$/);
  const features = seedFeatures();
  features.find((f) => f.n === 12).events = [];
  const empty = await mount(12, { features });
  empty.click('History');
  assert.match(empty.text(), /Nothing has happened yet\./);
});

// ---- proposed rows ----
async function proposing() {
  const features = seedFeatures();
  const p = await mount(10, { mode: 'dev', features });
  const f = features.find((x) => x.n === 10);
  const raw = { feature: 10, summary: 'Cover the report', changes: [
    { op: 'edit_requirement', id: 'SWR-10-1', set: { statement: 'The report shall list every changed key.' } },
    { op: 'add_requirement', level: 'software', statement: 'The report shall name the two snapshots.', rationale: 'Needed to read it.', difficulty: 'Low', risk: 'Low', method: 'Test', criterion: 'Both names appear.', derivesFrom: ['STR-10-2'] }] };
  const card = previewProposal(f, validateProposal(f, raw));
  const send = (state, over = {}) => p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: 10, cardId: 'card_1', state, summary: card.summary, changes: card.changes, ...over } }));
  return { ...p, send, f, card };
}
const proposed = (p) => [...p.doc.querySelectorAll('[data-level="software"] .rf-row.is-proposed')];

test('T-Q1 a waiting proposal draws Proposed rows: added at the end of the level, changed with the saved text struck; nothing is written', async () => {
  const p = await proposing();
  const before = p.calls.length;
  p.send('waiting');
  assert.deepEqual(proposed(p).map((r) => r.dataset.row), ['SWR-10-1', 'SWR-10-3']);
  const rows = [...p.doc.querySelectorAll('[data-level="software"] .rf-row')].map((r) => r.dataset.row);
  assert.equal(rows.at(-1), 'SWR-10-3');
  const changed = p.doc.querySelector('[data-row="SWR-10-1"]');
  assert.match(changed.querySelector('.rf-stmt').firstChild.textContent, /list every changed key/);
  assert.match(changed.querySelector('del').textContent, /^The diff service/);
  assert.equal(changed.querySelector('.rf-chip.blue').textContent, 'Proposed');
  assert.equal(p.doc.querySelector('[data-row="SWR-10-3"] .rf-dots').children.length, 0);
  assert.equal(p.calls.length, before);
});

test('T-Q2 the rows go on applied, dismissed, refused and when the feature closes; another feature draws nothing; no Edit, no form', async () => {
  const p = await proposing();
  p.send('waiting', { feature: 12 });
  assert.equal(proposed(p).length, 0);
  p.send('waiting');
  p.send('waiting', { feature: 12, cardId: 'card_2' });
  p.send('dismissed', { feature: 12, cardId: 'card_2' });
  assert.equal(proposed(p).length, 2, 'another feature\'s events leave these rows alone');
  p.openRow('SWR-10-1');
  assert.ok(!p.openButtons().includes('Edit'));
  assert.equal(p.doc.querySelector('.rf-row-open form'), null);
  for (const state of ['applied', 'dismissed', 'refused']) {
    p.send('waiting');
    assert.equal(proposed(p).length, 2, state);
    p.send(state);
    assert.equal(proposed(p).length, 0, state);
  }
  p.send('waiting');
  p.send('applied', { cardId: 'other' });
  assert.equal(proposed(p).length, 2, 'another card\'s state changes nothing');
  await p.view.show('');
  assert.equal(p.doc.querySelector('.rf-row.is-proposed'), null, 'nothing is drawn on the list');
  await p.view.show('10');
  assert.equal(proposed(p).length, 2, 'the waiting card is still in the chat: its rows return');
});

test('T-Q6 a proposal that comes before the feature opens, or while the board loads, is drawn once it is known to apply', async () => {
  const p = await proposing();
  await p.view.show('');
  p.send('waiting');
  await p.view.show('10');
  assert.equal(proposed(p).length, 2, 'event before show');
  const features = seedFeatures();
  let release;
  const held = await mount(10, { mode: 'dev', features, holdLoad: true, fetchImpl: (path) => (path === '/api/refinery' ? new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => ({ features }) }); }) : null) });
  held.doc.dispatchEvent(new held.window.CustomEvent('refinery:proposal', { detail: { feature: 10, cardId: 'card_1', state: 'waiting', summary: p.card.summary, changes: p.card.changes } }));
  release();
  await held.shown;
  assert.equal(proposed(held).length, 2, 'event during the board load');
});

test('T-Q5 the rows go when the proposal stops applying, and stay for a change elsewhere', async () => {
  const p = await proposing();
  p.send('waiting');
  p.board.features.find((f) => f.n === 12).title = 'Elsewhere';
  await p.view.changed();
  assert.equal(proposed(p).length, 2);
  p.board.features.find((f) => f.n === 10).requirements.find((r) => r.id === 'SWR-10-1').statement = 'Moved under it.';
  await p.view.changed();
  assert.equal(proposed(p).length, 0);
  p.send('waiting');
  assert.equal(proposed(p).length, 0, 'dropped for good: the same card does not come back stale');
});

test('T-Y1 the stylesheet: tokens only, no .rf-mode, the narrow container rule', () => {
  const css = readFileSync(new URL('../ui/public/refinery/refinery.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /\.rf-mode|box-shadow/);
  assert.match(css, /@container rf \(max-width:720px\)/);
  // In the narrow rule the header is a column: the title's 360px flex-basis would become a 360px height.
  assert.match(css.slice(css.indexOf('@container rf')), /\.rf-title\{flex:0 0 auto;\}/);
  assert.match(css, /#refinery-host>\.rf-list\.is-columns\{max-width:none;\}/);
  assert.match(css, /\.rf-list\.is-columns>\.rf-newneed\{max-width:880px;\}/);
  const narrow = css.slice(css.indexOf('@container rf'));
  assert.match(narrow, /\.rf-board\{flex-direction:column/);
  assert.match(narrow, /\.rf-col\.is-empty\{display:none;\}/);
  assert.match(css, /\.rf-lrow:focus-visible,\.rf-bcard:focus-visible/);
  assert.match(css, /^\s*\/\* -+ Refinery \(proof of concept\): the requirements board\. Tokens only\. -+ \*\//m);
});

const stageList = ['need', 'stakeholder', 'ready', 'software', 'plan', 'build', 'verify', 'validate', 'done'];
const colStages = (doc, sel = '.rf-col') => [...doc.querySelectorAll(sel)].map((c) => c.dataset.stage);

test('T-B3 the page opens as columns: nine in stage order, no groups', async () => {
  const p = await mount('');
  assert.ok(p.doc.querySelector('.rf-board'));
  assert.deepEqual(colStages(p.doc), stageList);
  assert.equal(p.doc.querySelector('.rf-group'), null);
});

test('T-B4 the switch sits before the mode switch, stores the choice, and the choice survives a remount', async () => {
  const p = await mount('');
  const pressed = (t) => p.button(t).getAttribute('aria-pressed');
  assert.equal(pressed('Columns'), 'true');
  const head = [...p.doc.querySelectorAll('.rf-list-head [aria-label]')].map((e) => e.getAttribute('aria-label'));
  assert.ok(head.indexOf('View') >= 0 && head.indexOf('View') < head.indexOf('Mode'));
  const before = p.calls.length;
  p.click('List');
  assert.equal(p.calls.length, before);
  assert.ok(p.doc.querySelectorAll('.rf-group').length);
  assert.equal(p.doc.querySelector('.rf-board'), null);
  assert.equal(p.map.get('worca.refinery.layout'), 'list');
  assert.equal(p.map.get('worca.refinery.mode'), 'po');
  const again = await mount('', { map: p.map });
  assert.ok(again.doc.querySelectorAll('.rf-group').length);
  assert.equal(again.button('List').getAttribute('aria-pressed'), 'true');
  const odd = await mount('', { map: new Map([['worca.refinery.layout', 'bogus']]) });
  assert.ok(odd.doc.querySelector('.rf-board'));
});

test('T-B5 a card is a button that routes, with one chip by precedence, and nothing to drag', async () => {
  const routed = [];
  const p = await mount('', { route: (x) => routed.push(x) });
  const card = (n) => [...p.doc.querySelectorAll('.rf-bcard')].find((c) => c.textContent.startsWith(`#${n}`));
  assert.equal(card(12).tagName, 'BUTTON');
  card(12).click();
  assert.deepEqual(routed, ['12']);
  const chip = card(12).querySelector('.rf-chip');
  assert.match(chip.textContent, /^\d+ to fix$/);
  assert.ok(chip.classList.contains('warn'));
  const done = card(5).querySelector('.rf-chip');
  assert.equal(done.textContent, 'Accepted');
  assert.ok(done.classList.contains('ok'));
  assert.equal(card(15).querySelector('.rf-chip'), null);
  const board = p.doc.querySelector('.rf-board');
  assert.equal(board.querySelector('.rf-track'), null);
  assert.equal(board.querySelector('[draggable]'), null);
});

test('T-B6 "Your turn" follows the mode, and each head carries the full label as its title', async () => {
  const p = await mount('');
  assert.deepEqual(colStages(p.doc, '.rf-col.is-mine'), ['need', 'stakeholder', 'validate']);
  assert.ok([...p.doc.querySelectorAll('.rf-col.is-mine')].every((c) => c.querySelector('.rf-chip.blue')?.textContent === 'Your turn'));
  assert.equal(p.doc.querySelectorAll('.rf-col .rf-chip.blue').length, 3);
  p.click('Developer');
  assert.deepEqual(colStages(p.doc, '.rf-col.is-mine'), ['ready', 'software', 'plan', 'build', 'verify']);
  const ready = p.doc.querySelector('[data-stage="ready"]');
  assert.equal(ready.querySelector('.rf-col-name').textContent, 'Ready');
  assert.equal(ready.querySelector('.rf-col-name').title, 'Ready for development');
  assert.equal(ready.getAttribute('aria-label'), 'Ready for development');
});

test('T-B7 an empty column says so and counts 0', async () => {
  const seed = seedFeatures();
  const features = [{ ...seed.find((f) => f.n === 15) }, { ...seed.find((f) => f.n === 8) }];
  const p = await mount('', { features });
  const empty = [...p.doc.querySelectorAll('.rf-col.is-empty')];
  assert.equal(empty.length, 7);
  assert.ok(empty.every((c) => c.querySelector('.rf-col-empty').textContent === 'Nothing here' && c.querySelector('.n').textContent === '0'));
});

test('T-B8 with no feature there is no switch and no board; the intro and New need stay', async () => {
  const p = await mount('', { features: [] });
  assert.equal(p.doc.querySelector('[aria-label="View"]'), null);
  assert.equal(p.doc.querySelector('.rf-board'), null);
  assert.equal(p.doc.querySelector('.rf-col'), null);
  assert.ok(p.button('New need'));
  assert.match(p.text(), /Refine a feature from a need/);
  assert.ok(!p.doc.querySelector('.rf-list').classList.contains('is-columns'));
});

test('T-B9 is-columns is on the root only while the board is drawn', async () => {
  const p = await mount('');
  assert.ok(p.doc.querySelector('.rf-list').classList.contains('is-columns'));
  p.click('List');
  assert.ok(!p.doc.querySelector('.rf-list').classList.contains('is-columns'));
});

test('T-B10 New need opens above the columns', async () => {
  const p = await mount('');
  p.click('New need');
  const form = p.doc.querySelector('.rf-list > .rf-newneed');
  const board = p.doc.querySelector('.rf-board');
  assert.ok(form && board);
  assert.ok(form.compareDocumentPosition(board) & 4);   // board follows
});

test('T-B11 a repaint of the same place keeps the board scrolled sideways; a feature page or the list does not', async () => {
  const p = await mount('');
  const store = new WeakMap();
  const proto = p.window.HTMLElement.prototype;
  Object.defineProperty(proto, 'scrollLeft', { configurable: true, get() { return store.get(this) ?? 0; }, set(v) { store.set(this, v); } });
  try {
    const first = p.doc.querySelector('.rf-board');
    first.scrollLeft = 140;
    p.board.features = p.board.features.map((f) => (f.n === 15 ? { ...f, title: 'Changed title' } : f));
    await p.view.changed();
    const next = p.doc.querySelector('.rf-board');
    assert.notEqual(next, first);
    assert.equal(next.scrollLeft, 140);
    await p.view.show('12');
    await p.view.show('');
    assert.equal(p.doc.querySelector('.rf-board').scrollLeft, 0);
    p.doc.querySelector('.rf-board').scrollLeft = 90;
    p.click('List');
    p.click('Columns');
    assert.equal(p.doc.querySelector('.rf-board').scrollLeft, 0);
  } finally { delete proto.scrollLeft; }
});
