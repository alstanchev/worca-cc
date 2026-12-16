// The Refinery page in jsdom: the list, the feature page, what it tells Chat, its doors into Chat, the rows and forms,
// the tasks, Documents and History, and the rows a waiting Chat proposal would add.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { mountRefineryView } from '../ui/public/refinery/view.mjs';
import { markOf, proposalApplies, treeRows } from '../ui/public/refinery/derive.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { DOORS, DRAFT_TEXT } from '../src/shared/refinery/chat-texts.mjs';
import { editStoredChange, previewProposal, splitStored, validateProposal } from '../src/shared/refinery/proposal.mjs';
import { renderDocument } from '../src/shared/refinery/documents.mjs';

async function mount(n, { door = true, mode = 'po', features = seedFeatures(), fetchImpl = null, route = () => {}, answer, map = new Map(), holdLoad = false, layout, narrow = false } = {}) {
  const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
  if (narrow) window.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb([{ contentRect: { width: 600 } }]); } disconnect() {} };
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
  const openRow = (id) => [...doc.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === id).click();
  const type = (name, value) => { const el = doc.querySelector(`.rf-item [name="${name}"], .rf-needform [name="${name}"], .rf-newneed [name="${name}"]`); el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const count = (text) => buttons().filter((b) => b.textContent === text).length;
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const text = () => (doc.querySelector('.rf-page') || doc.querySelector('.rf-list'))?.textContent || '';
  const submit = (selector) => doc.querySelector(selector).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  const editRow = () => [...doc.querySelectorAll('.rf-item button')].find((b) => b.textContent === 'Edit').click();
  const openButtons = () => [...doc.querySelectorAll('.rf-item button')].map((b) => b.textContent);
  const chips = (id) => Object.fromEntries([...doc.querySelectorAll(`.rf-tree [data-row="${id}"] .rf-state`)].map((c) => [c.textContent, c.dataset.tone]));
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

test('Draft in Chat is only for the tasks: the empty Stakeholder level has the interview, the Software level Derive in Chat', async () => {
  const need = await mount(15);
  assert.deepEqual([need.count('Draft in Chat'), need.count('Interview me')], [0, 1]);
  const features = seedFeatures();
  const f = features.find((x) => x.n === 9);
  Object.assign(f, { stage: 'software', requirements: f.requirements.filter((r) => r.level !== 'software'), tasks: [] });
  const dev = await mount(9, { mode: 'dev', features });
  assert.equal(dev.count('Draft in Chat'), 0, 'the Software level says Derive in Chat');
  assert.equal(dev.count('Derive in Chat'), 1);
  dev.click('Derive in Chat');
  assert.deepEqual(dev.opened[0], { text: DRAFT_TEXT.software });
  f.stage = 'plan';
  const plan = await mount(9, { mode: 'dev', features });
  plan.click('Draft in Chat');
  assert.deepEqual(plan.opened[0], { text: DOORS.draftTasks });
});

test('Chat\'s door in the Add card is one row above the adds, and says what it is for', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 9);
  Object.assign(f, { stage: 'software', requirements: f.requirements.filter((r) => r.level !== 'software'), tasks: [] });
  const rows = (p) => { const row = p.doc.querySelector('.rf-add-chat'); return [row.textContent, row === row.parentElement.firstElementChild, [...row.parentElement.querySelectorAll('.rf-add-row')].map((b) => b.textContent)]; };
  assert.deepEqual(rows(await mount(15)), ['Interview meChat asks you, then suggests the business and stakeholder requirements.', true, ['Add a business requirement', 'Add a stakeholder requirement']]);
  assert.deepEqual(rows(await mount(9, { mode: 'dev', features })), ['Derive in ChatChat asks you, then suggests the system and software requirements.', true, ['Add a system requirement', 'Add a software requirement']]);
  f.stage = 'plan';
  assert.deepEqual(rows(await mount(9, { mode: 'dev', features })).slice(0, 2), ['Draft in ChatChat suggests the tasks.', true]);
});

test('Remove sample data asks for the sample only and keeps the typing on your own card', async () => {
  const own = { ...seedFeatures().find((f) => f.n === 15), n: 16, title: 'Mine' };
  const typed = { 'need:15': { title: 'a', need: 'b' }, 'need:16': { title: 'c', need: 'd' }, new: { title: 'e', need: '' } };
  const map = new Map([['worca.refinery.drafts', JSON.stringify(typed)]]);
  const p = await mount('', { features: [...seedFeatures(), own], map, answer: ({ method, path }, board) => {
    if (path !== '/api/refinery/sample') return null;
    board.features = method === 'DELETE' ? [own] : [...seedFeatures(), own];
    return [200, board];
  } });
  assert.equal(p.count('Add sample data'), 0);
  p.click('Remove sample data');
  await p.tick();
  assert.deepEqual(p.calls.filter((c) => c.path === '/api/refinery/sample').map((c) => c.method), ['DELETE']);
  assert.deepEqual(Object.keys(JSON.parse(map.get('worca.refinery.drafts'))), ['need:16', 'new']);
  assert.equal(p.count('Remove sample data'), 0);
  p.click('Add sample data');
  await p.tick();
  assert.deepEqual(p.calls.filter((c) => c.path === '/api/refinery/sample').map((c) => c.method), ['DELETE', 'POST']);
  assert.equal(p.count('Remove sample data'), 1);
});

test('an empty board offers the sample', async () => {
  const p = await mount('', { features: [] });
  assert.deepEqual([p.count('Add sample data'), p.count('Remove sample data')], [1, 0]);
});

test('without openChat there is no door', async () => {
  const p = await mount(15, { door: false });
  for (const text of ['Ask in Chat', 'Draft in Chat', 'Ask in Chat what is missing', 'Interview me']) assert.equal(p.count(text), 0, text);
  assert.doesNotMatch(p.text(), /Ask Chat|Draft with Chat/);
  const verify = await mount(7, { door: false, mode: 'dev' });
  assert.equal(verify.count('Check with Chat'), 0);
  const accept = await mount(6, { door: false, mode: 'po' });
  assert.equal(accept.count('Go through them in Chat'), 0);
});

test('V-door-verify: the developer gets Check with Chat on a card in Verify; the PO does not', async () => {
  const p = await mount(7, { mode: 'dev' });
  p.click('Check with Chat');
  assert.deepEqual(p.opened, [{ text: DOORS.verify }]);
  assert.equal((await mount(7, { mode: 'po' })).count('Check with Chat'), 0);
  assert.equal((await mount(6, { mode: 'dev' })).count('Check with Chat'), 0, 'not in Validate');
});

test('V-door-accept: the PO gets Go through them in Chat on a card in Validate; the developer does not', async () => {
  const p = await mount(6, { mode: 'po' });
  p.click('Go through them in Chat');
  assert.deepEqual(p.opened, [{ text: DOORS.accept }]);
  assert.equal((await mount(6, { mode: 'dev' })).count('Go through them in Chat'), 0);
  assert.equal((await mount(7, { mode: 'po' })).count('Go through them in Chat'), 0, 'not in Verify');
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
  assert.deepEqual([p.count('Interview me'), p.count('Draft in Chat')], [1, 0]);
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

test('T-H2 the gate: disabled; the Overview says what is missing, enabled when clear, a refusal keeps the page, later stages', async () => {
  const p = await mount(12);
  assert.equal(p.button('Agree stakeholder requirements').disabled, true);
  assert.equal(p.doc.querySelector('details.rf-missing'), null);
  const card = [...p.doc.querySelectorAll('.rf-overview h2')].find((x) => x.textContent === 'What is missing before agree stakeholder requirements').nextSibling;
  assert.ok(card.querySelectorAll('.rf-missing-line').length >= 1);
  assert.match(card.querySelector('.rf-missing-line').textContent, /^STR-12-3 fails .*\.Open STR-12-3$/);
  assert.ok(card.textContent.includes('Ask in Chat what is missing'));
  assert.doesNotMatch(card.textContent, /[✓✗]/u);
  card.querySelector('.rf-missing-line button').click();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'STR-12-3');
  const features = seedFeatures();
  features.find((f) => f.n === 11).stage = 'stakeholder';
  const ready = await mount(11, { features, answer: (c) => (c.path.includes('/gates/') ? [409, { error: 'Not so fast.' }] : null) });
  const gate = ready.button('Agree stakeholder requirements');
  assert.ok(!gate.disabled && gate.classList.contains('btn-primary'));
  assert.ok(![...ready.doc.querySelectorAll('.rf-overview h2')].some((x) => x.textContent.startsWith('What is missing')));
  gate.click();
  await ready.tick();
  assert.deepEqual([ready.calls.at(-1).method, ready.calls.at(-1).path], ['POST', '/api/refinery/features/11/gates/agree-stakeholder']);
  assert.equal(ready.doc.querySelector('.rf-msg').textContent, 'Not so fast.');
  assert.ok(ready.doc.querySelector('.rf-page'));
  const build = await mount(8, { mode: 'dev' });
  assert.equal(build.button('Work is done').disabled, true, 'the finish-build gate');
  const verify = await mount(7, { mode: 'dev' });
  assert.match(verify.doc.querySelector('.rf-gate').textContent, /^0 of 1 verifiedVerification done$/);
  assert.equal(verify.button('Verification done').disabled, true);
  assert.equal((await mount(5)).doc.querySelector('.rf-gate').textContent, 'Accepted');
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

test('T-R5 a tree row: id, statement, chips, no dots or trace; selected: check chips with icons, Accepted when / Passes when', async () => {
  const p = await mount(12);
  const pick = p.doc.querySelector('.rf-tree [data-row="STR-12-3"]');
  assert.match(pick.textContent, /^STR-12-3The notification shall be sent quickly/);
  assert.equal(pick.title.startsWith('The notification'), true);
  assert.equal(pick.getAttribute('aria-current'), null);
  assert.equal(p.doc.querySelector('.rf-dots, .rf-trace'), null);
  p.openRow('STR-12-3');
  assert.equal(p.doc.querySelector('.rf-tree [data-row="STR-12-3"]').getAttribute('aria-current'), 'true');
  const open = p.doc.querySelector('.rf-item');
  assert.equal(open.querySelector('.rf-tag').textContent, 'Stakeholder requirement · STR-12-3');
  assert.ok(open.querySelectorAll('.rf-check .ic').length > 0);
  assert.match(open.querySelector('.rf-check.is-no').textContent, /Unambiguous.*"quickly"/);
  assert.match(open.textContent, /Accepted when/);
  const dev = await mount(10, { mode: 'dev' });
  dev.openRow('SWR-10-1');
  assert.match(dev.doc.querySelector('.rf-item').textContent, /Passes when/);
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
      for (const line of [...p.doc.querySelectorAll('.rf-poline')]) line.click();
      for (const row of [...p.doc.querySelectorAll('.rf-tree [data-row]')]) {
        const again = [...p.doc.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === row.dataset.row);
        again?.click();
        assert.doesNotMatch(p.doc.body.textContent, /[✓✗]/u, `#${n} ${mode} ${row.dataset.row}`);
        assert.equal(lone(p.doc).length, 0, `#${n} ${mode} ${row.dataset.row}`);
      }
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

test('T-G2 the Overview lists the gaps and opens the row; "Derives from" ids are buttons that select; no chain', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-1');
  [...p.doc.querySelectorAll('.rf-item .rf-idlink')].find((b) => b.textContent === 'STR-10-2').click();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'STR-10-2');
  assert.equal(p.doc.querySelector('.rf-chain'), null);
  const g = await mount(10, { mode: 'dev' });
  const gaps = [...g.doc.querySelectorAll('.rf-overview .rf-gap')];
  assert.deepEqual(gaps.map((b) => [b.textContent.slice(0, 8), b.querySelector('.rf-chip').textContent]), [['STR-10-3', 'Nothing derives']]);
  gaps[0].click();
  assert.equal(g.doc.querySelector('.rf-item').dataset.item, 'STR-10-3');
  assert.equal(g.doc.querySelector('.rf-gapline span').textContent, 'Nothing derives: no requirement below serves this one yet.');
  assert.equal((await mount(12)).doc.querySelector('.rf-gap'), null);
});

test('T-F1 read view against form: Edit shows the form, Cancel returns and drops the draft; a draft opens in the form; another mode has no Edit', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  assert.deepEqual(p.openButtons().filter((t) => t === 'Edit'), ['Edit']);
  assert.equal(p.doc.querySelector('.rf-item form'), null);
  p.editRow();
  p.type('statement', 'Typed words shall stay.');
  assert.equal(p.doc.querySelector('[data-row="STR-12-1"] .rf-unsaved').hidden, false);
  const again = await mount(12, { map: p.map });
  again.openRow('STR-12-1');
  assert.equal(again.doc.querySelector('.rf-item [name="statement"]').value, 'Typed words shall stay.');
  again.click('Cancel');
  assert.equal(again.doc.querySelector('.rf-item form'), null);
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
  assert.ok(q.doc.querySelector('.rf-item [name="statement"]'), 'the draft opens the form when nothing is proposed');
  q.doc.dispatchEvent(new q.window.CustomEvent('refinery:proposal', { detail: { feature: 10, cardId: 'c', state: 'waiting', summary: p.card.summary, changes: p.card.changes } }));
  assert.equal(q.doc.querySelector('.rf-item [name="statement"]'), null, 'proposed edit: the read view only');
  const features = seedFeatures();
  features.find((f) => f.n === 10).stage = 'plan';
  const later = await mount(10, { mode: 'dev', map: p.map, features });
  later.openRow('SWR-10-1');
  assert.equal(later.doc.querySelector('.rf-item [name="statement"]'), null, 'not editable at this stage');
});

test('tasks written before a reopen are still in the tree above the plan stage, read only, in both modes', async () => {
  for (const mode of ['po', 'dev']) {
    const features = seedFeatures();
    features.find((f) => f.n === 8).stage = 'software';
    const p = await mount(8, { mode, features });
    for (const line of [...p.doc.querySelectorAll('.rf-poline')]) line.click();
    assert.ok(p.doc.querySelector('.rf-tree [data-row="T-8-1"]'), mode);
    assert.equal(p.chips('T-8-1')['To do'], undefined, 'no state chip before Plan');
    p.openRow('T-8-1');
    assert.equal(/Tasks are written once/.test(p.doc.querySelector('.rf-item').textContent), mode === 'dev', mode);
    assert.equal(p.doc.querySelector('.rf-item .rf-actions button'), null, 'read only');
    assert.ok(!p.openButtons().includes('Edit'));
  }
});

test('T-F2 toggles submit the same derivesFrom list the checkboxes did; no checkbox in the page', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-2');
  p.editRow();
  const press = (id) => p.doc.querySelector(`.rf-item .rf-picks button[value="${id}"]`);
  assert.equal(press('STR-10-1').getAttribute('aria-pressed'), 'true');
  press('STR-10-3').click();
  press('STR-10-1').click();
  p.submit('.rf-item form');
  await p.tick();
  const patch = p.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.path, '/api/refinery/features/10/requirements/SWR-10-2');
  assert.deepEqual(patch.body.derivesFrom, ['STR-10-3']);
  assert.equal(p.doc.querySelectorAll('.rf-page input[type="checkbox"]:not([role="switch"])').length, 0);
  assert.ok([...p.doc.querySelectorAll('.rf-tree .seg button')].every((b) => !b.hasAttribute('name')), 'the filter never enters form data');
});

test('T-F3 a pressed toggle survives a repaint and a new mount, and the tree row says Unsaved', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-2');
  p.editRow();
  p.doc.querySelector('.rf-item .rf-picks button[value="STR-10-3"]').click();
  p.board.features.find((f) => f.n === 10).title = 'Renamed';
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-item .rf-picks button[value="STR-10-3"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.doc.querySelector('.rf-tree [data-row="SWR-10-2"] .rf-unsaved').hidden, false);
  const again = await mount(10, { mode: 'dev', map: p.map });
  assert.equal(again.doc.querySelector('.rf-tree [data-row="SWR-10-2"] .rf-unsaved').hidden, false, 'Unsaved before it is selected');
  again.openRow('SWR-10-2');
  assert.equal(again.doc.querySelector('.rf-item .rf-picks button[value="STR-10-3"]').getAttribute('aria-pressed'), 'true');
});

test('V-unsaved-tree-chip: typing un-hides Unsaved on every tree place of the row; typing back hides it', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-1');
  p.editRow();
  const marks = () => [...p.doc.querySelectorAll('.rf-tree [data-row="SWR-10-1"] .rf-unsaved')].map((m) => m.hidden);
  assert.deepEqual(marks(), [true, true]);
  const was = p.doc.querySelector('.rf-item [name="statement"]').value;
  p.type('statement', 'Something else entirely shall happen.');
  assert.deepEqual(marks(), [false, false]);
  p.type('statement', was);
  assert.deepEqual(marks(), [true, true]);
});

test('T-F4 the live chips follow typing; typing is kept when the saved value changes under it, with a note naming the fields', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  p.editRow();
  assert.equal([...p.doc.querySelectorAll('.rf-item .rf-check.is-no b')].some((b) => b.textContent === 'Unambiguous'), false);
  p.type('statement', 'My own words shall stay, quickly.');
  assert.equal([...p.doc.querySelectorAll('.rf-item .rf-check.is-no b')].some((b) => b.textContent === 'Unambiguous'), true);
  assert.equal(p.doc.querySelector('.rf-stale'), null);
  p.board.features.find((x) => x.n === 12).requirements.find((r) => r.id === 'STR-12-1').statement = 'Applied from Chat.';
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-stale').textContent, 'Changed on the card since you started typing: Statement. Your typing is kept; Discard changes shows the saved text.');
  assert.equal(p.doc.querySelector('[name="statement"]').value, 'My own words shall stay, quickly.');
  p.click('Discard changes');
  assert.equal(p.doc.querySelector('.rf-stale'), null);
  assert.equal(p.doc.querySelector('[name="statement"]').value, 'Applied from Chat.');
});

test('T-F5 the Overview add button creates the requirement and opens it in the form; the doors sit beside it on an empty level', async () => {
  const fetchImpl = (url, opts, board) => {
    if (opts?.method !== 'POST' || !String(url).endsWith('/requirements')) return null;
    const f = board.features.find((x) => x.n === 15);
    f.requirements.push({ ...structuredClone(seedFeatures()[2].requirements[1]), id: 'STR-15-1', statement: '', derivesFrom: [] });
    return null;
  };
  const p = await mount(15, { fetchImpl });
  assert.deepEqual([p.count('Add a stakeholder requirement'), p.count('Add a business requirement'), p.count('Draft in Chat'), p.count('Interview me')], [1, 1, 0, 1]);
  p.click('Add a stakeholder requirement');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.method === 'POST').body, { level: 'stakeholder', mode: 'po' });
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'STR-15-1');
  assert.ok(p.doc.querySelector('.rf-item form'));
  assert.equal(p.count('Interview me'), 0);
});

test('V-add-below: Add a {level} below posts derivesFrom, selects the new row with its form; a refusal changes nothing', async () => {
  const features = seedFeatures();
  const fetchImpl = (url, opts, board) => {
    if (opts?.method !== 'POST' || !String(url).endsWith('/requirements')) return null;
    const f = board.features.find((x) => x.n === 10);
    f.requirements.push({ ...structuredClone(f.requirements.find((r) => r.id === 'SWR-10-1')), id: 'SWR-10-3', statement: '', derivesFrom: ['STR-10-1'] });
    return null;
  };
  const p = await mount(10, { mode: 'dev', features, fetchImpl });
  p.openRow('STR-10-1');
  assert.deepEqual([p.count('Add a system requirement below'), p.count('Add a software requirement below')], [1, 1]);
  p.click('Add a software requirement below');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.method === 'POST').body, { level: 'software', derivesFrom: ['STR-10-1'], mode: 'dev' });
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'SWR-10-3');
  assert.ok(p.doc.querySelector('.rf-item form'));
  const refused = await mount(10, { mode: 'dev', answer: (c) => (c.method === 'POST' ? [409, { error: 'No.' }] : null) });
  refused.openRow('STR-10-1');
  refused.click('Add a system requirement below');
  await refused.tick();
  assert.equal(refused.doc.querySelector('.rf-item').dataset.item, 'STR-10-1');
  assert.equal(refused.doc.querySelector('.rf-item form'), null);
  assert.equal(refused.doc.querySelector('.rf-msg').textContent, 'No.');
  const po = await mount(10, { mode: 'po' });
  po.openRow('STR-10-1');
  assert.equal(po.count('Add a software requirement below'), 0);
});

test('V-add-task-below: the form opens under the item with the requirement pressed, added to a kept draft; saving selects the task', async () => {
  const fetchImpl = (url, opts, board) => {
    if (opts?.method !== 'POST' || !String(url).endsWith('/tasks')) return null;
    board.features.find((x) => x.n === 9).tasks.push({ ...structuredClone(board.features.find((x) => x.n === 9).tasks[0]), id: 'T-9-2', ...JSON.parse(opts.body) });
    return null;
  };
  const map = new Map([['worca.refinery.drafts', JSON.stringify({ 'task:9': { title: 'Kept', size: 'M', satisfies: ['SWR-9-1'] } })]]);
  const p = await mount(9, { mode: 'dev', map, fetchImpl });
  p.openRow('SWR-9-2');
  p.click('Add a task below');
  const pressed = [...p.doc.querySelectorAll('.rf-item .rf-addtask .rf-picks button')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.value);
  assert.deepEqual(pressed, ['SWR-9-1', 'SWR-9-2']);
  p.submit('.rf-addtask');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.method === 'POST').body.satisfies, ['SWR-9-1', 'SWR-9-2']);
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'T-9-2');
  const none = await mount(9, { mode: 'dev' });
  none.openRow('SWR-9-2');
  assert.equal(none.count('Add a task below'), 1);
  const build = await mount(8, { mode: 'dev' });
  build.openRow('SWR-8-1');
  assert.equal(build.count('Add a task below'), 0, 'only while the tasks are written');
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

test('T-T1 task rows: the state chip by state, Suspect first, Waiting for you in the item; the size is a fact', async () => {
  const p = await building((f) => {
    f.tasks[0].run = RUN({ branch: 'worca/one' });
    f.tasks[0].live = { waiting: true };
    f.tasks[1].done = done;
  });
  assert.deepEqual(p.chips('T-8-1'), { 'Waiting for you': 'warn' });
  assert.deepEqual(p.chips('T-8-2'), { Done: 'ok' });
  p.openRow('T-8-1');
  assert.match(p.doc.querySelector('.rf-item .rf-facts').textContent, /SizeS/);
  const s = await building((f) => { f.stage = 'plan'; f.tasks[0].suspect = true; });
  assert.deepEqual(s.chips('T-8-1'), { Suspect: 'warn' });
  s.openRow('T-8-1');
  assert.equal(s.doc.querySelector('.rf-item .rf-chip[title]').title, 'A requirement it satisfies changed');
  for (const [status, label, tone] of [['error', 'Failed', 'red'], ['stopped', 'Stopped', 'red'], ['paused', 'Paused', 'warn'], ['running', 'Being built', 'peach']]) {
    const q = await building((f) => { f.tasks[0].run = RUN({ status }); });
    assert.equal(q.chips('T-8-1')[label], tone, status);
  }
  const todo = await building();
  assert.equal(todo.chips('T-8-1')['To do'], 'grey');
});

test('T-T2 a selected task: description, facts with id buttons, attempts with only the current one linked, no chain', async () => {
  const p = await building((f) => {
    f.tasks[0].description = 'Write the importer.';
    f.tasks[0].run = RUN({ branch: 'worca/one' });
    f.tasks[0].runs = [RUN({ runId: '1111111111111111', status: 'error' }), RUN({ runId: '2222222222222222', status: 'stopped' })];
    f.tasks[0].live = { waiting: true, costUsd: 0.5, href: '#running/abc', pr: { url: 'https://example.test/pull/12', number: 12, state: 'OPEN' } };
  });
  p.openRow('T-8-1');
  const open = p.doc.querySelector('.rf-item');
  assert.equal(open.querySelector('.rf-tag').textContent, 'Task · T-8-1');
  assert.match([...open.querySelectorAll('p.rf-note')].map((n) => n.textContent).join('|'), /Run abcdef01 · Auto · \$0\.50 · branch worca\/one/);
  assert.match(open.textContent, /Write the importer\./);
  assert.equal(open.querySelector('.rf-chain'), null);
  assert.equal(open.querySelector('.rf-idlink').textContent, 'SWR-8-1');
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
  p.editRow();
  p.type('title', 'Renamed task');
  p.doc.querySelector('.rf-item .rf-picks button[value="SWR-9-2"]').click();
  p.submit('.rf-item form');
  await p.tick();
  const patch = p.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.path, '/api/refinery/features/9/tasks/T-9-1');
  assert.deepEqual(patch.body, { title: 'Renamed task', description: '', size: features.find((f) => f.n === 9).tasks[0].size, satisfies: ['SWR-9-1', 'SWR-9-2'], mode: 'dev' });
  const build = await building((f) => { f.tasks[1].run = RUN(); });
  build.openRow('T-8-1');
  assert.ok(build.openButtons().includes('Edit'), 'a task with no run is edited in Build');
  build.openRow('T-8-2');
  assert.ok(!build.openButtons().includes('Edit'), 'a started task is not');
  assert.equal(build.doc.querySelector('.rf-addtask'), null);
  const done1 = await building((f) => { f.tasks[0].done = done; });
  done1.openRow('T-8-1');
  assert.ok(!done1.openButtons().includes('Edit'), 'a done task is not');
});

test('the project line: pick one, set, none registered, and the PO sentence', async () => {
  const pick = await building((f) => { delete f.project; f.stage = 'plan'; });
  assert.deepEqual([...pick.doc.querySelectorAll('[name="project"] option')].map((o) => o.textContent), ['Pick a project', 'App']);
  const choice = pick.doc.querySelector('[name="project"]');
  assert.equal(choice.value, '');
  assert.equal(choice.hasAttribute('required'), true);
  pick.submit('form.rf-project');
  await pick.tick();
  assert.equal(pick.calls.some((c) => c.method === 'PUT'), false, 'nothing is sent without a pick');
  choice.value = 'app';
  pick.submit('form.rf-project');
  await pick.tick();
  assert.deepEqual(pick.calls.find((c) => c.method === 'PUT').body, { project: 'app', startBranch: '', mode: 'dev' });
  const set = await building((f) => { f.startBranch = 'main'; });
  assert.match(set.text(), /Project: App · starts from main/);
  assert.equal(set.count('Change'), 1);
  assert.equal((await building((f) => { f.tasks[0].run = RUN(); })).count('Change'), 0);
  const givenUp = (f) => { f.tasks[0].run = RUN({ status: 'stopped' }); f.tasks[0].runs = [RUN({ status: 'error' })]; };
  const free = await building(givenUp);
  assert.equal(free.count('Change'), 1);
  free.click('Change');
  const change = free.doc.querySelector('[name="project"]');
  assert.deepEqual([...change.options].map((o) => o.value), ['app'], 'no empty option when changing');
  assert.equal(change.value, 'app');
  assert.equal(change.hasAttribute('required'), true);
  assert.equal((await building((f) => { givenUp(f); f.tasks[1].run = RUN({ status: 'done' }); })).count('Change'), 0);
  assert.equal((await building((f) => { givenUp(f); f.tasks[1].runs = [RUN({ status: 'done' })]; })).count('Change'), 0);
  const none = await building((f) => { delete f.project; }, { answer: (c) => (c.path === '/api/refinery/projects' ? [200, {}] : null) });
  assert.match(none.text(), /Add a git project in Worca first/);
  assert.equal(none.doc.querySelector('.rf-project a').getAttribute('href'), '#projects');
  assert.match((await building((f) => { delete f.project; }, { mode: 'po' })).text(), /No project yet\./);
});

test('a repaint keeps the focused field, the opened details, a pressed toggle\'s focus and the scroll', async () => {
  const p = await building();
  const store = new WeakMap();
  Object.defineProperty(p.window.HTMLElement.prototype, 'scrollTop', { configurable: true, get() { return store.get(this) ?? 0; }, set(v) { store.set(this, v); } });
  p.openRow('T-8-2');
  p.click('Start work');
  await p.tick();
  p.doc.querySelector('details.rf-prompt').open = true;
  const note = p.doc.querySelector('.rf-startform [name="note"]');
  note.focus();
  note.value = 'abc';
  input(p, note);
  note.setSelectionRange(1, 2);
  p.doc.querySelector('.rf-main').scrollTop = 120;
  p.board.features.find((x) => x.n === 8).title = 'Renamed';
  await p.view.changed();
  const again = p.doc.querySelector('.rf-startform [name="note"]');
  assert.notEqual(again, note);
  assert.equal(p.doc.activeElement, again);
  assert.deepEqual([again.value, again.selectionStart, again.selectionEnd], ['abc', 1, 2]);
  assert.equal(p.doc.querySelector('details.rf-prompt').open, true);
  assert.equal(p.doc.querySelector('.rf-main').scrollTop, 120, 'same place: the scroll stays');
  p.click('Documents');
  assert.equal(p.doc.getElementById('h').scrollTop, 0, 'another place: the top');
  const q = await mount(10, { mode: 'dev' });
  q.openRow('SWR-10-2');
  q.editRow();
  const toggle = q.doc.querySelector('.rf-item .rf-picks button[value="STR-10-3"]');
  toggle.focus();
  toggle.click();
  q.board.features.find((x) => x.n === 10).title = 'Renamed';
  await q.view.changed();
  const kept = q.doc.querySelector('.rf-item .rf-picks button[value="STR-10-3"]');
  assert.notEqual(kept, toggle);
  assert.equal(q.doc.activeElement, kept);
});

test('Done by hand asks for the note; the switch posts and says why it turned off', async () => {
  const p = await building((f) => { f.autoOff = { why: 'T-8-1 did not finish.', at: 'x' }; });
  assert.match(p.text(), /Turned off: T-8-1 did not finish\./);
  const box = p.doc.querySelector('.rf-auto input[role="switch"]');
  p.openRow('T-8-1');
  p.click('Done by hand');
  const note = p.doc.querySelector('.rf-task-acts [name="note"]');
  assert.equal(note.required, true);
  note.value = 'In the console';
  p.submit('.rf-task-acts form');
  await p.tick();
  assert.deepEqual(p.calls.at(-1).body, { note: 'In the console', mode: 'dev' });
  p.doc.querySelector('.rf-overview-row').click();
  const sw = p.doc.querySelector('.rf-auto input[role="switch"]');
  assert.notEqual(sw, box);
  const box2 = sw;
  box2.checked = true;
  box2.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.tick();
  assert.deepEqual([p.calls.at(-1).path, p.calls.at(-1).body], ['/api/refinery/features/8/auto', { on: true, mode: 'dev' }]);
});

test('PO mode shows the states and no buttons or fields on a task', async () => {
  const p = await building((f) => { f.tasks[0].done = done; f.tasks[1].run = RUN({ status: 'error' }); }, { mode: 'po' });
  p.doc.querySelector('.rf-poline').click();
  assert.deepEqual([p.chips('T-8-1'), p.chips('T-8-2')], [{ Done: 'ok' }, { 'Did not finish': 'red' }]);
  p.openRow('T-8-1');
  assert.match(p.doc.querySelector('.rf-item').textContent, /Done by Ivan on 2026-12-02/);
  assert.match(p.doc.querySelector('.rf-item .rf-note').textContent, /^read only: this belongs to the Developer/);
  assert.equal(p.doc.querySelector('.rf-item button:not(.rf-idlink)'), null);
  assert.equal(p.doc.querySelector('.rf-item input'), null);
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
const proposed = (p) => [...new Set([...p.doc.querySelectorAll('.rf-tree .rf-node.is-proposed [data-row]')].map((r) => r.dataset.row))];

test('T-Q1 a waiting proposal draws Proposed nodes under their parents: the changed one with the proposed text, selected with the saved text struck; nothing is written', async () => {
  const p = await proposing();
  const before = p.calls.length;
  p.send('waiting');
  assert.deepEqual(proposed(p), ['SWR-10-1', 'SWR-10-3']);
  const added = p.doc.querySelector('.rf-tree [data-row="SWR-10-3"]');
  assert.equal(added.closest('.rf-node').dataset.path, '/BR-10-1/STR-10-2/SWR-10-3');
  assert.equal(added.querySelector('.rf-state[data-tone=blue]').textContent, 'Proposed');
  const changed = p.doc.querySelector('.rf-tree [data-row="SWR-10-1"]');
  assert.match(changed.querySelector('.rf-stmt').textContent, /list every changed key/);
  assert.equal(changed.querySelector('.rf-state[data-tone=blue]').textContent, 'Proposed');
  assert.equal(p.doc.querySelector('.rf-tree .rf-dots'), null);
  p.openRow('SWR-10-1');
  const item = p.doc.querySelector('.rf-item');
  assert.match(item.querySelector('.rf-statement').firstChild.textContent, /list every changed key/);
  assert.match(item.querySelector('del').textContent, /^The diff service/);
  assert.equal(p.calls.length, before);
});

test('V-proposed-selected: a proposed addition is read only, says it is not saved, gives no row to Chat', async () => {
  const p = await proposing();
  p.send('waiting');
  p.openRow('SWR-10-3');
  const item = p.doc.querySelector('.rf-item.is-proposed');
  assert.equal(item.dataset.item, 'SWR-10-3');
  assert.match(item.textContent, /Not saved yet: it is written when you apply it in Chat\./);
  assert.match(item.textContent, /The report shall name the two snapshots\./);
  assert.deepEqual([...item.querySelectorAll('.rf-idlink')].map((b) => b.textContent), ['STR-10-2']);
  assert.equal(p.openButtons().filter((t) => /below$/.test(t)).length, 0);
  assert.equal(item.querySelector('form'), null);
  assert.ok(p.openButtons().includes('Edit'), 'the developer owns a software requirement: Edit opens the proposal form');
  assert.equal(p.view.context().rfRow, null);
  p.openRow('SWR-10-1');
  assert.equal(p.view.context().rfRow, 'SWR-10-1');
});

test('T-Q2 the rows go on applied, dismissed, refused and when the feature closes; another feature draws nothing; Edit, but no form until pressed', async () => {
  const p = await proposing();
  p.send('waiting', { feature: 12 });
  assert.equal(proposed(p).length, 0);
  p.send('waiting');
  p.send('waiting', { feature: 12, cardId: 'card_2' });
  p.send('dismissed', { feature: 12, cardId: 'card_2' });
  assert.equal(proposed(p).length, 2, 'another feature\'s events leave these rows alone');
  p.openRow('SWR-10-1');
  assert.ok(p.openButtons().includes('Edit'));
  assert.equal(p.doc.querySelector('.rf-item form'), null, 'closed until Edit is pressed');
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
  assert.equal(p.doc.querySelector('.is-proposed'), null, 'nothing is drawn on the list');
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

/** What the host's rules hang on: the page's host, and the walkthrough's second page. */
const HOST = ':is(#refinery-host,#refinery-walkthrough .rf-wt-stage)';
const narrowCss = (css) => css.slice(css.indexOf('@container rf'));
test('T-Y1 the stylesheet: tokens only, no .rf-mode, the narrow container rule', () => {
  const css = readFileSync(new URL('../ui/public/refinery/refinery.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /\.rf-mode|box-shadow/);
  assert.match(css, /@container rf \(max-width:720px\)/);
  // In the narrow rule the header is a column: the title's 360px flex-basis would become a 360px height.
  assert.match(css.slice(css.indexOf('@container rf')), /\.rf-title\{flex:0 0 auto;\}/);
  assert.ok(css.includes(`${HOST}>.rf-list.is-columns{max-width:none;}`));
  assert.match(css, /\.rf-list\.is-columns>\.rf-newneed\{max-width:880px;\}/);
  const narrow = css.slice(css.indexOf('@container rf'));
  assert.match(narrow, /\.rf-board\{flex-direction:column/);
  assert.match(narrow, /\.rf-col\.is-empty\{display:none;\}/);
  assert.match(css, /\.rf-lrow:focus-visible,\.rf-bcard:focus-visible/);
  assert.doesNotMatch(css, /1120px/);
  assert.match(css, /\.rf-page\.is-panes\{display:grid;grid-template-columns:var\(--rf-tree-w,clamp\(280px,340px,min\(50%,640px\)\)\) minmax\(0,1fr\);/);
  assert.match(css, /\.rf-page\.is-panes\.is-shut\{grid-template-columns:44px minmax\(0,1fr\);\}/);
  const rule = (sel) => css.match(new RegExp(`${sel.replace(/[.>*(),:]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] || '';
  const pane = rule('.rf-page.is-panes>.rf-tree');
  assert.match(pane, /border-right:1px solid var\(--line\)/);
  assert.match(pane, /background:var\(--panel\)/);
  assert.doesNotMatch(pane, /radius|overflow/);
  for (const sel of ['.rf-tree-body', '.rf-main']) assert.match(rule(sel), /overflow:auto;/), assert.match(rule(sel), /min-height:0;/);
  assert.match(rule(`${HOST}.rf-host-panes`), /overflow:hidden;/);
  assert.match(rule(`${HOST}.rf-host-panes`), /padding:0;/);
  assert.match(css, /\.rf-kids>\.rf-branch::before\{[^}]*border-left:1px solid var\(--ink-3\);border-bottom:1px solid var\(--ink-3\);border-bottom-left-radius:var\(--r-sm\);/);
  assert.match(css, /\.rf-kids>\.rf-branch:not\(:last-child\)::after\{[^}]*border-left:1px solid var\(--ink-3\);/);
  // The statement takes what is left, so the state keeps its words beside a long statement.
  assert.match(rule('.rf-state'), /flex:0 1 auto;/);
  assert.match(rule('.rf-pick .rf-stmt'), /flex:1 1 0;min-width:4ch;/);
  assert.match(css, /\.rf-kids \.rf-kids\{margin-left:24px;\}/);
  assert.match(css, /\.rf-node\.is-current\{background:var\(--row-list-selected\);\}/);
  assert.doesNotMatch(rule('.rf-node'), /border-top|var\(--d/);
  assert.doesNotMatch(rule('.rf-item'), /sticky/);
  assert.match(css, /\.rf-tree-toggle\[aria-expanded="false"\] \.rf-tree-toggle-fill\{display:inline;\}/);
  assert.match(narrowCss(css), /\.rf-split\{flex-direction:column;\}/);
  assert.doesNotMatch(css, /\.rf-(chain|dots|trace|row-head|missing)(?![-\w])/);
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

// ---- the tree and the selected item ----
const picks = (p) => [...p.doc.querySelectorAll('.rf-tree [data-row]')].map((b) => b.dataset.row);

test('V-tree-page: the tree page is wide only in the list view; one item, the Overview selected first', async () => {
  const p = await mount(10, { mode: 'dev' });
  assert.ok(p.doc.querySelector('.rf-page.is-tree'));
  assert.equal(p.doc.querySelectorAll('.rf-item').length, 1);
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, undefined);
  assert.equal(p.doc.querySelector('.rf-overview-row').getAttribute('aria-current'), 'true');
  assert.equal(p.doc.querySelector('.rf-next').getAttribute('aria-label'), 'Next step');
  p.click('Documents');
  assert.equal(p.doc.querySelector('.rf-page.is-tree'), null);
  p.click('History');
  assert.equal(p.doc.querySelector('.rf-page.is-tree'), null);
});

test('V-select: only the selected item is drawn, clicking it again keeps it, Overview returns; no chain, dots or trace', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('STR-10-1');
  assert.deepEqual([...p.doc.querySelectorAll('.rf-item')].map((e) => e.dataset.item), ['STR-10-1']);
  assert.equal(p.doc.querySelectorAll('.rf-item [data-row]').length, 0);
  p.openRow('STR-10-1');
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'STR-10-1');
  p.openRow('SWR-10-1');
  assert.equal(p.doc.querySelectorAll('.rf-tree .is-current').length, 2, 'both places of a row with two parents are marked');
  p.doc.querySelector('.rf-overview-row').click();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, undefined);
  for (const [n, mode] of [[10, 'dev'], [8, 'po'], [9, 'dev'], [12, 'po']]) {
    const q = await mount(n, { mode });
    for (const sel of ['.rf-chain', '.rf-dots', '.rf-trace', '.rf-row-head', 'details.rf-missing']) assert.equal(q.doc.querySelector(sel), null, `${sel} #${n}`);
  }
});

test('V-tree-row-shape: fold button names and flips, a leaf has a slot, the state chip is on the row', async () => {
  const p = await mount(10, { mode: 'dev' });
  const fold = () => p.doc.querySelector('.rf-node[data-path="/BR-10-1"] .rf-fold');
  assert.equal(fold().getAttribute('aria-label'), 'Fold BR-10-1');
  assert.equal(fold().getAttribute('aria-expanded'), 'true');
  fold().click();
  assert.equal(fold().getAttribute('aria-label'), 'Unfold BR-10-1');
  assert.equal(fold().getAttribute('aria-expanded'), 'false');
  assert.deepEqual(picks(p), ['BR-10-1']);
  assert.ok(p.doc.querySelector('.rf-node .rf-fold-slot') === null);
  fold().click();
  assert.ok(p.doc.querySelector('.rf-node[data-path="/BR-10-1/STR-10-3"] .rf-fold-slot'));
  assert.equal(p.chips('STR-10-3')['Nothing derives'], 'warn');
  assert.equal(p.chips('SWR-10-2')['1 to fix'], 'warn');
});

test('V-fold-keeps-selection: folding the parent of the selected row keeps it selected; goTo unfolds', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-2');
  p.doc.querySelector('.rf-node[data-path="/BR-10-1"] .rf-fold').click();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'SWR-10-2');
  p.doc.querySelector('.rf-overview-row').click();
  p.click('Open SWR-10-2');
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'SWR-10-2');
  assert.ok(picks(p).includes('SWR-10-2'), 'the path to it is unfolded');
});

test('V-needs-filter: Needs you keeps the needing rows and their ancestors; no names; empty sentence; goTo switches it off', async () => {
  const p = await mount(10, { mode: 'dev' });
  const buttons = [...p.doc.querySelectorAll('.rf-tree .seg button')];
  assert.deepEqual(buttons.map((b) => [b.textContent, b.hasAttribute('name')]), [['All', false], ['Needs you', false]]);
  p.click('Needs you');
  assert.deepEqual([...new Set(picks(p))], ['BR-10-1', 'STR-10-1', 'SWR-10-2', 'STR-10-3']);
  assert.equal(p.button('Needs you').getAttribute('aria-pressed'), 'true');
  p.click('All');
  assert.equal(p.button('Needs you').getAttribute('aria-pressed'), 'false');
  const clear = await mount(8, { mode: 'dev' });
  clear.click('Needs you');
  assert.deepEqual(picks(clear), []);
  assert.match(clear.doc.querySelector('.rf-tree').textContent, /Nothing needs you now\./);
  const f = await mount(8, { mode: 'po' });
  f.click('Needs you');
  assert.match(f.doc.querySelector('.rf-tree').textContent, /Nothing needs you now\./);
  const g = await mount(10, { mode: 'dev' });
  g.click('Needs you');
  g.doc.querySelector('.rf-overview .rf-gap').click();
  assert.equal(g.button('Needs you').getAttribute('aria-pressed'), 'true', 'a visible row keeps the filter');
});

test('V-poline-unfold: the PO sees no fold button on a stakeholder row; the line reads as one sentence and unfolds the developer rows', async () => {
  const p = await mount(8, { mode: 'po' });
  assert.equal(p.doc.querySelector('.rf-node[data-path="/BR-8-1/STR-8-1"] .rf-fold'), null);
  const line = p.doc.querySelector('.rf-poline');
  assert.equal(line.textContent, 'Developer: 2 software requirements · 0 of 2 tasks done');
  assert.ok(line.querySelector('.rf-bar'));
  assert.equal(line.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(picks(p), ['BR-8-1', 'STR-8-1']);
  line.click();
  assert.equal(p.doc.querySelector('.rf-poline').getAttribute('aria-expanded'), 'true');
  assert.deepEqual(picks(p), ['BR-8-1', 'STR-8-1', 'SWR-8-1', 'T-8-1', 'SWR-8-2', 'T-8-2']);
  assert.equal(p.chips('T-8-1')['To do'], 'grey');
  assert.match(p.doc.querySelector('.rf-tree h2').textContent, /^Requirements$/);
  assert.equal(p.doc.querySelector('.rf-node[data-path$="/developer/SWR-8-1"]').style.getPropertyValue('--d'), '3');
  assert.equal((await mount(12, { mode: 'po' })).doc.querySelector('.rf-poline'), null);
  assert.match((await mount(8, { mode: 'dev' })).doc.querySelector('.rf-tree h2').textContent, /^Requirements and tasks$/);
});

test('V-goto-poline: a Go to or id button to a developer row opens the PO line above it', async () => {
  const p = await mount(8, { mode: 'po' });
  p.doc.querySelector('.rf-poline').click();
  p.openRow('SWR-8-1');
  p.doc.querySelector('.rf-poline').click();
  assert.deepEqual(picks(p), ['BR-8-1', 'STR-8-1']);
  p.doc.querySelector('.rf-overview-row').click();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, undefined);
  p.view.context();
});

test('V-next-line: the tint, the kicker, the sentence and the Go to button', async () => {
  const p = await mount(10, { mode: 'dev' });
  const line = p.doc.querySelector('.rf-next');
  assert.ok(line.classList.contains('is-amber'));
  assert.equal(line.querySelector('.rf-next-kicker').textContent, 'Next step');
  assert.match(line.querySelector('.rf-next-text').textContent, /^1 requirement to fix and 1 gap to close/);
  p.click('Go to SWR-10-2');
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'SWR-10-2');
  const po = await mount(10, { mode: 'po' });
  assert.ok(po.doc.querySelector('.rf-next').classList.contains('is-blue'));
  assert.equal(po.doc.querySelector('.rf-next-kicker').textContent, 'With the developer');
  assert.equal(po.doc.querySelector('.rf-next button'), null);
  const failed = await building((f) => { f.tasks[0].run = RUN({ status: 'error' }); });
  assert.ok(failed.doc.querySelector('.rf-next').classList.contains('is-red'));
  failed.click('Go to T-8-1');
  assert.equal(failed.doc.querySelector('.rf-item').dataset.item, 'T-8-1');
  p.click('Documents');
  assert.ok(p.doc.querySelector('.rf-next'), 'drawn in every view of a feature');
});

test('V-reset-on-feature: folds, unfolds and the filter reset with another feature; the collapse stays', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.doc.querySelector('.rf-node[data-path="/BR-10-1"] .rf-fold').click();
  p.click('Needs you');
  await p.view.show('9');
  await p.view.show('10');
  assert.equal(p.button('Needs you').getAttribute('aria-pressed'), 'false');
  assert.ok(picks(p).includes('SWR-10-2'));
  p.doc.querySelector('.rf-tree-toggle').click();
  await p.view.show('9');
  assert.ok(p.doc.querySelector('.rf-tree.is-shut'));
});

test('V-collapse: the button, the rail, the stored choice, Go to with the tree collapsed', async () => {
  const p = await mount(10, { mode: 'dev' });
  const toggle = () => p.doc.querySelector('.rf-tree-toggle');
  assert.deepEqual([toggle().getAttribute('aria-label'), toggle().title, toggle().getAttribute('aria-expanded')], ['Collapse tree', 'Collapse tree', 'true']);
  assert.ok(toggle().querySelector('.rf-tree-toggle-line') && toggle().querySelector('.rf-tree-toggle-fill'));
  toggle().click();
  assert.deepEqual([toggle().getAttribute('aria-label'), toggle().getAttribute('aria-expanded')], ['Expand tree', 'false']);
  const tree = p.doc.querySelector('.rf-tree');
  assert.ok(tree.classList.contains('is-shut'));
  assert.equal(tree.querySelectorAll('[data-row], .seg, h2').length, 0);
  assert.ok(p.doc.querySelector('.rf-item'));
  assert.ok(p.doc.querySelector('.rf-page.is-panes.is-shut'));
  assert.equal(p.doc.querySelector('.runs-resize'), null, 'no handle on the rail');
  assert.equal(p.map.get('worca.refinery.tree'), 'shut');
  const again = await mount(9, { mode: 'dev', map: p.map });
  assert.ok(again.doc.querySelector('.rf-tree.is-shut'));
  again.click('Go to SWR-9-2');
  assert.equal(again.doc.querySelector('.rf-item').dataset.item, 'SWR-9-2');
  assert.ok(again.doc.querySelector('.rf-tree.is-shut'));
  again.doc.querySelector('.rf-tree-toggle').click();
  assert.ok(again.doc.querySelector('.rf-tree > .runs-resize'), 'the handle is back');
  assert.equal(again.map.get('worca.refinery.tree'), 'open');
  assert.equal(picks(again).includes('SWR-9-2'), true);
  assert.equal((await mount(10, { map: new Map([['worca.refinery.tree', 'bogus']]) })).doc.querySelector('.rf-tree.is-shut'), null);
});

test('V-narrow: no collapse button, the tree drawn even when stored shut, Back to the tree, the item scrolled into view', async () => {
  const seen = [];
  const p = await mount(10, { mode: 'dev', narrow: true, map: new Map([['worca.refinery.tree', 'shut']]) });
  p.window.Element.prototype.scrollIntoView = function scrollIntoView(o) { seen.push([this.className, this.dataset.item ?? this.dataset.row, o.block]); };
  assert.equal(p.doc.querySelector('.rf-tree-toggle'), null);
  assert.ok(picks(p).length > 0);
  assert.equal(p.doc.querySelector('.rf-split.is-shut'), null);
  assert.equal(p.doc.querySelector('.runs-resize'), null);
  assert.equal(p.doc.querySelector('.is-panes'), null);
  assert.ok(!p.doc.getElementById('h').classList.contains('rf-host-panes'));
  assert.ok(p.doc.querySelector('.rf-topline').compareDocumentPosition(p.doc.querySelector('.rf-split')) & 4, 'the header is above the tree');
  p.openRow('SWR-10-2');
  assert.deepEqual(seen.at(-1), ['rf-item', 'SWR-10-2', 'start']);
  assert.equal(p.doc.querySelector('.rf-item > .rf-totree').textContent, 'Back to the tree');
  assert.equal(p.doc.querySelectorAll('.rf-back').length, 1, 'the crumb only');
  p.click('Back to the tree');
  assert.equal(seen.at(-1)[1], 'SWR-10-2');
  const wide = await mount(10, { mode: 'dev' });
  assert.equal(wide.doc.querySelector('.rf-totree'), null);
});

test('V-keep-place: both panes keep their scroll, a new row clamps the main pane to the item, the focus stays on tree buttons', async () => {
  const p = await mount(10, { mode: 'dev' });
  const store = new WeakMap();
  Object.defineProperty(p.window.HTMLElement.prototype, 'scrollTop', { configurable: true, get() { return store.get(this) ?? 0; }, set(v) { store.set(this, v); } });
  let itemTop = 40;
  Object.defineProperty(p.window.HTMLElement.prototype, 'offsetTop', { configurable: true, get() { return this.classList.contains('rf-item') ? itemTop : 0; } });
  const q = (sel) => p.doc.querySelector(sel);
  p.openRow('SWR-10-2');
  q('.rf-tree-body').scrollTop = 90;
  q('.rf-main').scrollTop = 70;
  p.board.features.find((f) => f.n === 10).title = 'Renamed';
  await p.view.changed();
  assert.deepEqual([q('.rf-tree-body').scrollTop, q('.rf-main').scrollTop], [90, 70]);
  q('.rf-fold').click();
  assert.deepEqual([q('.rf-tree-body').scrollTop, q('.rf-main').scrollTop], [90, 70], 'a fold keeps both');
  q('.rf-fold').click();
  const pick = [...p.doc.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === 'STR-10-3');
  pick.focus();
  pick.click();
  assert.equal(q('.rf-tree-body').scrollTop, 90, 'the tree stays');
  assert.equal(q('.rf-main').scrollTop, 40, 'another item: never below its top');
  q('.rf-main').scrollTop = 70;
  itemTop = 300;
  p.openRow('SWR-10-2');
  assert.equal(q('.rf-main').scrollTop, 70, 'a lower item keeps the reading place');
  p.click('Documents');
  assert.equal(p.doc.getElementById('h').scrollTop, 0);
  p.click('#10');
  assert.ok(q('.rf-page.is-panes'));
  const again = [...p.doc.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === 'STR-10-3');
  again.focus();
  again.click();
  assert.equal(p.doc.activeElement.dataset.row, 'STR-10-3');
  p.button('Needs you').focus();
  p.click('Needs you');
  assert.equal(p.doc.activeElement.dataset.focus, 'needs');
  p.doc.querySelector('.rf-tree-toggle').focus();
  p.doc.querySelector('.rf-tree-toggle').click();
  assert.equal(p.doc.activeElement.dataset.focus, 'toggle');
  const po = await mount(8, { mode: 'po' });
  po.doc.querySelector('.rf-poline').focus();
  po.doc.querySelector('.rf-poline').click();
  assert.equal(po.doc.activeElement.dataset.focus, 'line:/BR-8-1/STR-8-1/developer');
});

test('V-idlink-not-drawn: an id the tree does not draw is plain text, one it draws is a button', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 8);
  const sw = f.requirements.find((r) => r.id === 'SWR-8-1');
  f.requirements.push({ ...structuredClone(sw), id: 'SYR-8-9', level: 'system', derivesFrom: ['BR-8-1'] });
  sw.derivesFrom = ['STR-8-1', 'SYR-8-9'];
  const p = await mount(8, { mode: 'po', features });
  p.doc.querySelector('.rf-poline').click();
  p.openRow('SWR-8-1');
  const dd = [...p.doc.querySelectorAll('.rf-item dt')].find((x) => x.textContent === 'Derives from').nextSibling;
  assert.deepEqual([...dd.querySelectorAll('button')].map((b) => b.textContent), ['STR-8-1']);
  assert.ok(dd.textContent.includes('SYR-8-9'));
});

test('V-fallback: a selected row that is deleted falls back to the Overview; a held load keeps a proposed selection', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('STR-10-3');
  p.board.features.find((f) => f.n === 10).requirements = p.board.features.find((f) => f.n === 10).requirements.filter((r) => r.id !== 'STR-10-3');
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, undefined);
  assert.equal(p.view.context().rfRow, null);
  const q = await proposing();
  q.send('waiting');
  q.openRow('SWR-10-3');
  q.send('applied');
  assert.equal(q.doc.querySelector('.rf-item').dataset.item, undefined, 'a proposed row that is gone falls back');
});

test('V-reopened-po: after a PO reopen the Gaps card, the open chip and Go to name only rows the tree draws', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 9);
  f.stage = 'stakeholder';
  f.reopened = { from: 'plan', who: 'po', why: 'More to say' };
  const sys = structuredClone(f.requirements.find((r) => r.id === 'SWR-9-1'));
  f.requirements.push({ ...sys, id: 'SYR-9-1', level: 'system', derivesFrom: ['STR-9-1'] }, { ...sys, id: 'SWR-9-3', derivesFrom: ['STR-9-9'] });
  const p = await mount(9, { mode: 'po', features });
  assert.ok(!picks(p).includes('SYR-9-1') && !picks(p).includes('SWR-9-3'));
  for (const id of ['SYR-9-1', 'SWR-9-3']) {
    assert.ok(![...p.doc.querySelectorAll('.rf-gap .rf-id')].some((x) => x.textContent === id), `no Gaps button for ${id}`);
    assert.equal(p.button(`Go to ${id}`), undefined, `no Go to ${id}`);
    assert.doesNotMatch(p.doc.querySelector('.rf-next-text').textContent, /gap/);
  }
  assert.doesNotMatch(p.doc.querySelector('.rf-overview-row').textContent, /open/);
});

test('V-add-race: Add selects the row this write made, not another tab\'s earlier new row', async () => {
  const features = seedFeatures();
  const fetchImpl = (url, opts, board) => {
    if (opts?.method !== 'POST') return null;
    const f = board.features.find((x) => x.n === 12);
    if (String(url).endsWith('/requirements')) {
      const base = f.requirements.find((r) => r.level === 'stakeholder');
      f.requirements.push({ ...structuredClone(base), id: 'STR-12-7', statement: 'Theirs' }, { ...structuredClone(base), id: 'STR-12-8', statement: '' });
    }
    return null;
  };
  const p = await mount(12, { mode: 'po', features, fetchImpl });
  p.click('Add a stakeholder requirement');
  await p.tick();
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, 'STR-12-8');
  const d = await mount(9, { mode: 'dev', features: seedFeatures(), fetchImpl: (url, opts, board) => {
    if (opts?.method !== 'POST' || !String(url).endsWith('/tasks')) return null;
    const t = board.features.find((x) => x.n === 9).tasks;
    t.push({ ...structuredClone(t[0]), id: 'T-9-7', title: 'Theirs' }, { ...structuredClone(t[0]), id: 'T-9-8', title: 'Mine', satisfies: ['SWR-9-1'] });
    return null;
  } });
  d.openRow('SWR-9-1');
  d.click('Add a task below');
  d.doc.querySelector('.rf-item .rf-addtask [name="title"]').value = 'Mine ';
  d.submit('.rf-item .rf-addtask');
  await d.tick();
  assert.equal(d.doc.querySelector('.rf-item').dataset.item, 'T-9-8');
});

test('V-fallback-stale: a fallen selection stays gone when the row comes back; a proposed one survives a held reload', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('STR-10-3');
  const f = p.board.features.find((x) => x.n === 10);
  const gone = f.requirements.find((r) => r.id === 'STR-10-3');
  f.requirements = f.requirements.filter((r) => r.id !== 'STR-10-3');
  await p.view.changed();
  assert.equal(p.view.context().rfRow, null);
  f.requirements.push(gone);
  await p.view.changed();
  assert.equal(p.view.context().rfRow, null, 'the old selection is not kept behind the fallback');
  assert.equal(p.doc.querySelector('.rf-item').dataset.item, undefined);
  const features = seedFeatures();
  let hold = false;
  let release;
  const q = await mount(10, { mode: 'dev', features, fetchImpl: (path) => (hold && path === '/api/refinery' ? new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => ({ features }) }); }) : null) });
  const raw = { feature: 10, summary: 'Cover', changes: [{ op: 'add_requirement', level: 'software', statement: 'The report shall name the two snapshots.', rationale: 'Needed.', difficulty: 'Low', risk: 'Low', method: 'Test', criterion: 'Both.', derivesFrom: ['STR-10-2'] }] };
  const card = previewProposal(features.find((x) => x.n === 10), validateProposal(features.find((x) => x.n === 10), raw));
  q.doc.dispatchEvent(new q.window.CustomEvent('refinery:proposal', { detail: { feature: 10, cardId: 'c', state: 'waiting', summary: card.summary, changes: card.changes } }));
  q.openRow('SWR-10-3');
  hold = true;
  const reload = q.view.changed();
  await q.tick();
  assert.equal(q.doc.querySelector('.rf-item').dataset.item, 'SWR-10-3', 'during the held load');
  release();
  await reload;
  assert.equal(q.doc.querySelector('.rf-item').dataset.item, 'SWR-10-3', 'after it');
});

test('V-goto-filter-poline: going to a row the filter hides switches it off; going to a developer row unfolds the PO line', async () => {
  const p = await mount(10, { mode: 'dev' });
  p.openRow('SWR-10-1');
  p.click('Needs you');
  assert.ok(!picks(p).includes('STR-10-2'));
  [...p.doc.querySelectorAll('.rf-item .rf-idlink')].find((b) => b.textContent === 'STR-10-2').click();
  assert.equal(p.button('Needs you').getAttribute('aria-pressed'), 'false');
  assert.ok(picks(p).includes('STR-10-2'));
  const q = await mount(8, { mode: 'po' });
  q.doc.querySelector('.rf-poline').click();
  q.openRow('T-8-1');
  q.doc.querySelector('.rf-poline').click();
  assert.deepEqual(picks(q), ['BR-8-1', 'STR-8-1']);
  [...q.doc.querySelectorAll('.rf-item .rf-idlink')].find((b) => b.textContent === 'SWR-8-1').click();
  assert.equal(q.doc.querySelector('.rf-poline').getAttribute('aria-expanded'), 'true');
  assert.ok(picks(q).includes('SWR-8-1'));
});

test('V-overview-cards: the open chip counts drawn gaps; Work and Nothing-to-do show by stage', async () => {
  const p = await mount(10, { mode: 'dev' });
  assert.match(p.doc.querySelector('.rf-overview-row').textContent, /2 open/);   // 1 gap and 1 open question
  const b = await mount(8, { mode: 'dev' });
  assert.ok([...b.doc.querySelectorAll('.rf-overview h2')].some((x) => x.textContent === 'Work'));
  assert.ok(b.doc.querySelector('.rf-overview .rf-chip'));
  const n = await mount(9, { mode: 'dev' });
  assert.ok(n.doc.querySelector('.rf-overview .rf-addtask'));
  const e = await mount(11, { mode: 'dev' });
  assert.match(e.doc.querySelector('.rf-overview').textContent, /Nothing to do here now\./);
});


// ---- the questions card (Overview) ----

const qCard = (p) => [...p.doc.querySelectorAll('.rf-overview > div')].find((d) => /^Questions/.test(d.querySelector('h2')?.textContent || ''));

test('Q-1 Developer mode on #10: the card follows Gaps, with Open and Answered chips and the about link', async () => {
  const p = await mount(10, { mode: 'dev' });
  const titles = [...p.doc.querySelectorAll('.rf-overview h2')].map((h) => h.textContent);
  assert.ok(titles.indexOf('Questions from the PO') === titles.indexOf('Gaps') + 1, titles.join('|'));
  const card = qCard(p);
  assert.equal(card.querySelector('.rf-qhead .rf-note').textContent, 'They do not block the gate. An answer goes back to the PO.');
  const rows = [...card.querySelectorAll('.rf-question')];
  assert.deepEqual(rows.map((r) => [r.dataset.question, r.querySelector('.rf-chip').textContent, r.querySelector('.rf-chip').classList.contains('warn') ? 'warn' : 'ok']), [['Q-10-1', 'Open', 'warn'], ['Q-10-2', 'Answered', 'ok']]);
  assert.match(rows[0].textContent, /Asked in the interview about STR-10-1 · passed on by Maria \(PO\) · 2026-12-02/);
  rows[0].querySelector('.rf-idlink').click();
  assert.equal(p.doc.querySelector('.rf-tree [aria-current="true"]').dataset.row, 'STR-10-1');
  assert.match(rows[1].textContent, /Ivan \(Developer\): Yes\. Larger ones are split by environment\./);
});

test('Q-2 answering posts { text, mode } and repaints from the returned board; Change opens the field prefilled and a mode switch closes it', async () => {
  const features = seedFeatures();
  const p = await mount(10, { mode: 'dev', features, answer: (call, board) => {
    if (!call.path.endsWith('/questions/Q-10-1/answer')) return null;
    board.features.find((f) => f.n === 10).questions[0].answer = { text: call.body.text, by: 'Ivan (Developer)', at: '2026-12-09T10:00:00.000Z' };
    return [200, { features: board.features }];
  } });
  const open = qCard(p).querySelector('[data-question="Q-10-1"]');
  assert.equal(open.querySelector('input').getAttribute('aria-label'), 'Answer: Which format should the report be downloaded in?');
  open.querySelector('input').value = ' CSV ';
  p.submit('[data-question="Q-10-1"] form');
  await p.tick();
  const call = p.calls.find((c) => c.path.endsWith('/questions/Q-10-1/answer'));
  assert.deepEqual([call.method, call.body], ['POST', { text: 'CSV', mode: 'dev' }]);
  assert.match(qCard(p).querySelector('[data-question="Q-10-1"]').textContent, /Ivan \(Developer\): CSV/);
  assert.equal(qCard(p).querySelector('[data-question="Q-10-1"] input'), null);
  const change = [...qCard(p).querySelectorAll('[data-question="Q-10-2"] button')].find((b) => b.textContent === 'Change');
  change.click();
  assert.equal(qCard(p).querySelector('[data-question="Q-10-2"] input').value, 'Yes. Larger ones are split by environment.');
  p.click('PO');
  p.click('Developer');
  assert.equal(qCard(p).querySelector('[data-question="Q-10-2"] input'), null, 'the form closed with the mode switch');
});

test('Q-3 an empty answer is not posted; the PO sees the list read only; #15 in need has no field; no question, no card', async () => {
  const p = await mount(10, { mode: 'dev' });
  const before = p.calls.length;
  p.submit('[data-question="Q-10-1"] form');
  assert.equal(p.calls.length, before);
  const po = await mount(10, { mode: 'po' });
  const card = qCard(po);
  assert.equal(card.querySelector('h2').textContent, 'Questions you passed to the developer');
  assert.equal(card.querySelector('.rf-qhead .rf-note').textContent, 'The developer answers them while writing the software requirements.');
  assert.equal(card.querySelector('input'), null);
  assert.equal([...card.querySelectorAll('button')].some((b) => b.textContent === 'Change'), false);
  assert.match(card.textContent, /Yes\. Larger ones/);
  const features = seedFeatures();
  features.find((f) => f.n === 15).questions = [{ id: 'Q-15-1', text: 'Which queue?', about: null, by: 'Maria (PO)', at: null, answer: null }];
  const need = await mount(15, { mode: 'dev', features });
  assert.equal(qCard(need).querySelector('input'), null);
  assert.match(need.doc.querySelector('.rf-overview-row').textContent, /1 open/);
  assert.equal(qCard(await mount(15, { mode: 'dev' })), undefined);
  assert.doesNotMatch((await mount(10, { mode: 'po' })).doc.querySelector('.rf-overview-row').textContent, /open/);
});

test('Q-4 the questions chip: on the list in Developer mode, on the board only when nothing comes first', async () => {
  const list = await mount('', { mode: 'dev', layout: 'list' });
  const row = (p, n) => [...p.doc.querySelectorAll('.rf-lrow')].find((r) => r.textContent.startsWith(`#${n}`));
  const chip = [...row(list, 10).querySelectorAll('.rf-chip')].find((c) => c.textContent === '1 question');
  assert.ok(chip && !chip.classList.contains('warn') && !chip.classList.contains('ok'));
  const features = seedFeatures();
  features.find((f) => f.n === 11).questions = [{ id: 'Q-11-1', text: 'Which?', about: null, by: 'Maria (PO)', at: null, answer: null }];
  const board = await mount('', { mode: 'dev', features });
  const bcard = (n) => [...board.doc.querySelectorAll('.rf-bcard')].find((c) => c.textContent.startsWith(`#${n}`));
  assert.equal(bcard(10).querySelector('.rf-chip').textContent, '1 to fix');
  assert.equal(bcard(11).querySelector('.rf-chip').textContent, '1 question');
  const po = await mount('', { mode: 'po', layout: 'list' });
  assert.equal(row(po, 10).textContent.includes('question'), false);
});

test('Q-5 D15: a waiting proposal with an add_question still applies after "Ask the developer" bumped seq.question', () => {
  const f = seedFeatures().find((x) => x.n === 15);
  const prop = previewProposal(f, validateProposal(f, { feature: 15, summary: 'Pass it on', changes: [{ op: 'add_question', text: 'Which queue?' }] }));
  assert.equal(prop.changes[0].id, 'Q-15-1');
  assert.equal(proposalApplies(f, prop), true);
  const later = { ...f, seq: { ...f.seq, question: 1 }, questions: [{ id: 'Q-15-1', text: 'Another', about: null, by: 'PO', at: null, answer: null }] };
  assert.equal(proposalApplies(later, prop), true, 'the predicted id shifted to Q-15-2 and the proposal is kept');
});

// ---- Derive in Chat, the gap toggles, editing a proposed row ----
const gapsDoc = (p) => [...p.doc.querySelectorAll('.rf-gaprow')];
const resolveButton = (p) => p.doc.querySelector('.rf-resolve');

test('Derive in Chat: on an empty Software level and with a stakeholder row nothing derives from; not in PO mode; without openChat none', async () => {
  const some = await mount(10, { mode: 'dev' });
  assert.equal(some.count('Derive in Chat'), 1, 'STR-10-3 has nothing derived');
  some.click('Derive in Chat');
  assert.deepEqual(some.opened[0], { text: DRAFT_TEXT.software });
  const features = seedFeatures();
  const f = features.find((x) => x.n === 10);
  f.requirements = f.requirements.map((r) => (r.id === 'SWR-10-2' ? { ...r, derivesFrom: ['STR-10-1', 'STR-10-3'] } : r));
  f.requirements.find((r) => r.id === 'SWR-10-1').derivesFrom = ['STR-10-1', 'STR-10-2'];
  const all = await mount(10, { mode: 'dev', features });
  assert.equal(all.count('Derive in Chat'), 0, 'every stakeholder requirement has something below it');
  assert.equal((await mount(10, { mode: 'dev', door: false })).count('Derive in Chat'), 0);
  assert.equal((await mount(12)).count('Derive in Chat'), 0);
});

test('the gap toggles flip apart; the button says all, k, and the composer gets the picked gaps in order; none without openChat', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 10);
  f.requirements = f.requirements.map((r) => (r.id === 'SWR-10-2' ? { ...r, derivesFrom: [] } : r));   // a second gap: derives from nothing
  const p = await mount(10, { mode: 'dev', features });
  const rows = gapsDoc(p);
  assert.ok(rows.length >= 2, rows.length);
  assert.equal(resolveButton(p).textContent, 'Resolve all in Chat');
  const picks = rows.map((r) => r.querySelector('.rf-gap-pick'));
  assert.equal(picks[0].getAttribute('aria-label').startsWith('Select '), true);
  picks[1].click();
  assert.deepEqual(picks.map((b) => b.getAttribute('aria-pressed')), ['false', 'true', ...picks.slice(2).map(() => 'false')]);
  assert.equal(resolveButton(p).textContent, 'Resolve 1 in Chat');
  picks[0].click();
  assert.equal(resolveButton(p).textContent, 'Resolve 2 in Chat');
  resolveButton(p).click();
  const id = (r) => r.querySelector('.rf-id').textContent;
  assert.match(p.opened[0].text, new RegExp(`^Resolve these gaps with me, one at a time: ${id(rows[0])} \\(.*\\), ${id(rows[1])} \\(`));
  picks[0].click(); picks[1].click();
  assert.equal(resolveButton(p).textContent, 'Resolve all in Chat');
  resolveButton(p).click();
  assert.equal(p.opened[1].text.split(', ').length >= rows.length, true);
  const bare = await mount(10, { mode: 'dev', features, door: false });
  assert.equal(bare.doc.querySelector('.rf-gap-pick'), null);
  assert.equal(bare.doc.querySelector('.rf-resolve'), null);
  assert.equal(bare.doc.querySelectorAll('.rf-gap').length, rows.length);
});

test('a picked gap that goes away on a board change is dropped from the picks: the button says all again', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 10);
  f.requirements = f.requirements.map((r) => (r.id === 'SWR-10-2' ? { ...r, derivesFrom: [] } : r));
  const p = await mount(10, { mode: 'dev', features });
  const picks = gapsDoc(p).map((r) => r.querySelector('.rf-gap-pick'));
  assert.ok(picks.length >= 2);
  picks[1].click();
  assert.equal(resolveButton(p).textContent, 'Resolve 1 in Chat');
  const gone = gapsDoc(p)[1].querySelector('.rf-id').textContent;
  f.requirements = f.requirements.map((r) => (r.id === gone ? { ...r, derivesFrom: ['STR-10-1'] } : r));
  await p.view.changed();
  assert.equal(gapsDoc(p).some((r) => r.querySelector('.rf-id').textContent === gone), false, 'the gap closed');
  assert.equal(resolveButton(p).textContent, 'Resolve all in Chat');
});

test('a gap toggle repaints nothing: the focus stays on it; the single gap line has its own Resolve in Chat', async () => {
  const p = await mount(10, { mode: 'dev' });
  const pick = p.doc.querySelector('.rf-gap-pick');
  pick.focus();
  pick.click();
  assert.equal(p.doc.activeElement, pick);
  assert.equal(p.doc.querySelector('.rf-gap-pick'), pick, 'the same element: no repaint');
  p.doc.querySelector('.rf-gap').click();
  p.click('Resolve in Chat');
  assert.match(p.opened[0].text, /^Resolve these gaps with me, one at a time: STR-10-3 \(nothing derives\)\. Ask me what you need, then propose each change\.$/);
});

test('editing a proposed row: Edit opens the form, Save sends only what changed to the card, success closes it, refusal and no chat show why', async () => {
  const p = await proposing();
  p.send('waiting');
  p.openRow('SWR-10-3');
  const sent = [];
  p.doc.addEventListener('refinery:proposal-edit', (e) => { sent.push(e.detail); e.detail.taken = true; });
  p.click('Edit');
  assert.equal(p.doc.querySelector('.rf-item.is-proposed form').querySelector('[name="statement"]').value, 'The report shall name the two snapshots.');
  p.type('statement', 'The report shall name both snapshots.');
  p.submit('.rf-item form');
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].cardId, sent[0].index, sent[0].set], ['card_1', 1, { statement: 'The report shall name both snapshots.' }]);
  assert.equal(p.doc.querySelector('.rf-item form [type="submit"]').disabled, true, 'busy while the card answers');
  const answer = (detail) => p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal-edit-result', { detail: { cardId: 'card_1', index: 1, ...detail } }));
  answer({ ok: false, reasons: ['Change 2: statement is longer than 4000 characters.'] });
  assert.match(p.doc.querySelector('.rf-item form').textContent, /Not saved:.*longer than 4000/s);
  assert.equal(p.doc.querySelector('.rf-item form [name="statement"]').value, 'The report shall name both snapshots.', 'the typing stays');
  p.submit('.rf-item form');
  answer({ ok: true });
  assert.equal(p.doc.querySelector('.rf-item form'), null, 'saved: the form closes');
  assert.equal(p.map.get('worca.refinery.drafts') === undefined || !/prop:card_1:1/.test(p.map.get('worca.refinery.drafts')), true);
});

test('B.6 an addition that derives from another addition keeps its ref link; the pressed predicted id goes back as the ref, and an untouched link is not sent', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 12);
  const BR = { op: 'add_requirement', ref: 'a', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' };
  const STR = { op: 'add_requirement', ref: 'b', level: 'stakeholder', statement: 'A reviewer shall see the age of every waiting review.', rationale: 'Old reviews are picked first.', acceptance: 'The review list shows the age in hours.', derivesFrom: ['a'] };
  const result = validateProposal(f, { feature: 12, summary: 'Two levels', changes: [BR, STR] });
  assert.deepEqual(result.errors, []);
  const card = previewProposal(f, result);
  const p = await mount(12, { mode: 'po', features });
  const sent = [];
  p.doc.addEventListener('refinery:proposal-edit', (e) => { sent.push(e.detail); e.detail.taken = true; });
  p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: 12, cardId: 'card_1', state: 'waiting', summary: card.summary, changes: card.changes } }));
  const added = card.changes.map((c) => c.id);
  p.openRow(added[1]);
  p.editRow();
  const press = (id) => p.doc.querySelector(`.rf-item form .rf-picks button[value="${id}"]`);
  assert.equal(press(added[0]).getAttribute('aria-pressed'), 'true', 'the link to the other addition is shown pressed');
  p.type('statement', 'A reviewer shall see the age of each waiting review.');
  p.submit('.rf-item form');
  assert.deepEqual([sent[0].index, sent[0].set], [1, { statement: 'A reviewer shall see the age of each waiting review.' }], 'links that did not change are left out');
  const saved = f.requirements.find((r) => r.level === 'business' && r.status !== 'dropped');
  assert.ok(saved, 'a saved parent to press');
  p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal-edit-result', { detail: { cardId: 'card_1', index: 1, ok: false, reasons: ['x'] } }));
  press(saved.id).click();
  p.submit('.rf-item form');
  assert.deepEqual([...sent[1].set.derivesFrom].sort(), ['a', saved.id].sort(), 'the predicted id of the addition goes back as its ref');
  // The edited card resolves `a` to the new row's id.
  const edited = editStoredChange(card, 1, { derivesFrom: sent[1].set.derivesFrom });
  assert.equal(edited.ok, true);
  const again = validateProposal(f, splitStored(edited.stored).raw);
  assert.deepEqual(again.errors, []);
  assert.deepEqual([...previewProposal(f, again).changes[1].resolved.derivesFrom].sort(), [added[0], saved.id].sort());
});

test('editing a proposed row with no chat that takes the event says so; no change closes the form; a typing never opens on the saved row', async () => {
  const p = await proposing();
  p.send('waiting');
  p.openRow('SWR-10-3');
  p.click('Edit');
  p.type('statement', 'Another text of the same row.');
  p.submit('.rf-item form');
  assert.match(p.doc.querySelector('.rf-item form').textContent, /Open the chat that proposed this to edit it\./);
  p.click('Cancel');
  p.click('Edit');
  p.submit('.rf-item form');
  assert.equal(p.doc.querySelector('.rf-item form'), null, 'nothing differs: the form closes');
  p.click('Edit');
  p.type('statement', 'Typed and then the proposal goes.');
  p.send('applied');
  assert.equal(p.map.get('worca.refinery.drafts') === undefined || !/prop:card_1/.test(p.map.get('worca.refinery.drafts')), true, 'the typing goes with the proposal');
  p.openRow('SWR-10-1');
  assert.equal(p.doc.querySelector('.rf-item form'), null);
});

test('a proposed removal is struck through with the chip Proposed: remove and no Edit', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 10);
  f.requirements.push({ ...f.requirements.find((r) => r.id === 'SWR-10-2'), id: 'SWR-10-3', derivesFrom: [], statement: 'The service shall keep a loose row.' });
  const p = await mount(10, { mode: 'dev', features });
  const card = previewProposal(f, validateProposal(f, { feature: 10, summary: 'Tidy', changes: [{ op: 'remove_requirement', id: 'SWR-10-3' }] }));
  p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: 10, cardId: 'card_1', state: 'waiting', summary: card.summary, changes: card.changes } }));
  p.openRow('SWR-10-3');
  const item = p.doc.querySelector('.rf-item');
  assert.equal(item.querySelector('.rf-statement del').textContent, 'The service shall keep a loose row.');
  assert.equal(item.querySelector('.rf-chip.blue').textContent, 'Proposed: remove');
  assert.ok(!p.openButtons().includes('Edit'));
  assert.equal(p.doc.querySelector('.rf-tree [data-row="SWR-10-3"] .rf-state[data-tone="blue"]').textContent, 'Proposed: remove');
});

test('a saved edit of a task in Build closes an open start form of that task', async () => {
  const p = await building();
  p.openRow('T-8-1');
  p.click('Start work');
  assert.ok(p.doc.querySelector('.rf-startform'));
  p.click('Edit');
  p.type('title', 'Renamed task');
  p.submit('.rf-item form');
  await p.tick();
  assert.equal(p.doc.querySelector('.rf-startform'), null);
});

const verifyUrl = (n, id) => `/api/refinery/features/${n}/requirements/${id}/result`;
const typeEvidence = (p, value) => { const el = p.doc.querySelector('.rf-result [name="evidence"]'); el.value = value; input(p, el); };

test('V-res-1 the developer records a result on a software requirement in Verify', async () => {
  const p = await mount(7, { mode: 'dev' });
  p.openRow('SWR-7-1');
  assert.ok(p.doc.querySelector('.rf-result'));
  assert.equal(p.doc.querySelector('.rf-result form[data-key="result:7:SWR-7-1"]') !== null, true);
  p.click('Passed');
  assert.equal(p.calls.some((c) => c.path === verifyUrl(7, 'SWR-7-1')), false, 'an empty text posts nothing');
  assert.equal(p.doc.querySelector('.rf-msg').textContent, 'Say what you saw first.');
  typeEvidence(p, 'It ran.');
  p.openRow('STR-7-1');
  p.openRow('SWR-7-1');
  assert.equal(p.doc.querySelector('.rf-result [name="evidence"]').value, 'It ran.', 'typing survives a repaint');
  await p.tick();
  p.click('Passed');
  await p.tick();
  const call = p.calls.find((c) => c.path === verifyUrl(7, 'SWR-7-1'));
  assert.deepEqual(call.body, { outcome: 'passed', evidence: 'It ran.', mode: 'dev' });
});

test('V-res-2 no form for the other mode or another stage; the block still shows with a result', async () => {
  const po = await mount(7, { mode: 'po' });
  po.openRow('STR-7-1');
  assert.equal(po.doc.querySelector('.rf-result'), null, 'a stakeholder row before Validate');
  const six = await mount(6, { mode: 'dev' });
  six.openRow('SWR-6-1');
  assert.ok(six.doc.querySelector('.rf-result'));
  assert.equal(six.doc.querySelector('.rf-result form'), null);
  assert.match(six.doc.querySelector('.rf-result').textContent, /Method: Test/);
});

test('V-res-3 a failed requirement offers Fix in Build and Change the requirement', async () => {
  const features = seedFeatures();
  features.find((f) => f.n === 7).requirements.find((r) => r.id === 'SWR-7-1').result = { outcome: 'failed', evidence: 'No.', method: 'Test', version: 1, by: 'Ivan', at: '2026-12-09T00:00:00.000Z' };
  const p = await mount(7, { mode: 'dev', features });
  p.openRow('SWR-7-1');
  p.click('Fix in Build');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.path === '/api/refinery/features/7/fix').body, { ids: ['SWR-7-1'], mode: 'dev' });
  p.openRow('SWR-7-1');
  p.click('Change the requirement');
  assert.ok(p.doc.querySelector('.rf-overview'));
});

test('V-acc-1/2 the PO accepts with the gap, and Send back shows only when something is not accepted', async () => {
  const p = await mount(6, { mode: 'po' });
  assert.ok(p.doc.querySelector('.rf-overview'));
  assert.equal(p.button('Send back to the developer'), undefined, 'nothing is rejected on the Overview');
  p.openRow('STR-6-1');
  assert.match(p.doc.querySelector('.rf-result').textContent, /Gap SWR-6-2: The log line is written/);
  assert.equal(p.button('Accept with the gap') !== undefined, true);
  p.click('Not accepted');
  assert.equal(p.calls.some((c) => c.path === verifyUrl(6, 'STR-6-1')), false);
  typeEvidence(p, 'Not what I asked.');
  p.click('Not accepted');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.path === verifyUrl(6, 'STR-6-1')).body, { outcome: 'rejected', evidence: 'Not what I asked.', mode: 'po' });
  p.calls.length = 0;
  typeEvidence(p, 'Fine.');
  p.click('Accept with the gap');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.path === verifyUrl(6, 'STR-6-1')).body, { outcome: 'accepted', evidence: 'Fine.', gaps: ['SWR-6-2'], mode: 'po' });
  assert.equal(p.button('Send back to the developer'), undefined);
  const features = seedFeatures();
  features.find((f) => f.n === 6).requirements.find((r) => r.id === 'STR-6-1').result = { outcome: 'rejected', evidence: 'No.', version: 1, by: 'Maria', at: '2026-12-09T00:00:00.000Z' };
  const q = await mount(6, { mode: 'po', features });
  q.click('Send back to the developer');
  await q.tick();
  assert.equal(q.calls.at(-1).path, '/api/refinery/features/6/send-back');
});

test('V-ov-1 the Overview cards', async () => {
  const dev = await mount(7, { mode: 'dev' });
  assert.match(dev.doc.querySelector('.rf-overview').textContent, /Verification/);
  const six = await mount(6, { mode: 'po' });
  assert.match(six.doc.querySelector('.rf-overview').textContent, /Acceptance0 of 1 accepted1 gapGap SWR-6-2/);
});

// ---- a proposed result (Verify and Validate) ----
async function proposingResult(n, mode, change) {
  const features = seedFeatures();
  const p = await mount(n, { mode, features });
  const f = features.find((x) => x.n === n);
  const card = previewProposal(f, validateProposal(f, { feature: n, summary: 'Record', changes: [change] }));
  const send = (state) => p.doc.dispatchEvent(new p.window.CustomEvent('refinery:proposal', { detail: { feature: n, cardId: 'card_1', state, summary: card.summary, changes: card.changes } }));
  return { ...p, send, f };
}
const passedRead = { op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: 'test/export.test.mjs checks the file.' };

test('V-prop-res-1 a waiting record_result draws the row Proposed and the proposed result in its block', async () => {
  const p = await proposingResult(7, 'dev', passedRead);
  const before = p.calls.length;
  p.send('waiting');
  assert.deepEqual(proposed(p), ['SWR-7-1']);
  p.openRow('SWR-7-1');
  const head = p.doc.querySelector('.rf-item-head');
  assert.equal(head.querySelector('.rf-chip.blue').textContent, 'Proposed');
  const block = p.doc.querySelector('.rf-result [data-part=proposed-result]');
  assert.deepEqual([...block.querySelectorAll('.rf-chip')].map((c) => [c.textContent, c.classList[1]]), [['Proposed', 'blue'], ['Verified', 'ok']]);
  assert.equal(block.querySelector('.rf-result-evidence').textContent, 'test/export.test.mjs checks the file.');
  assert.match(block.textContent, /Not saved yet: it is written when you apply it in Chat\./);
  assert.ok(p.doc.querySelector('.rf-result form'), 'the form stays');
  assert.equal(p.calls.length, before);
  const po = await proposingResult(6, 'po', { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' });
  po.send('waiting');
  po.openRow('STR-6-1');
  assert.equal(po.doc.querySelector('[data-part=proposed-result] .rf-result-evidence').textContent, 'Accepted with no note.');
});

test('V-prop-res-2 after applied, the proposed marks are gone and the block shows the saved result', async () => {
  const p = await proposingResult(7, 'dev', passedRead);
  p.send('waiting');
  p.openRow('SWR-7-1');
  const r = p.board.features.find((x) => x.n === 7).requirements.find((x) => x.id === 'SWR-7-1');
  Object.assign(r, { status: 'verified', result: { outcome: 'passed', evidence: 'test/export.test.mjs checks the file.', method: 'Test', version: 1, by: 'Developer', at: '2026-12-16T10:00:00.000Z' } });
  p.send('applied');
  await p.view.show('7');
  await ticks();
  assert.deepEqual(proposed(p), []);
  p.openRow('SWR-7-1');
  assert.equal(p.doc.querySelector('[data-part=proposed-result]'), null);
  assert.match(p.doc.querySelector('.rf-result').textContent, /Verified · Developer/);
});

test('V-prop-res-3 a by-hand result while it waits drops the proposal on the next paint', async () => {
  const p = await proposingResult(7, 'dev', passedRead);
  p.send('waiting');
  assert.deepEqual(proposed(p), ['SWR-7-1']);
  const r = p.board.features.find((x) => x.n === 7).requirements.find((x) => x.id === 'SWR-7-1');
  Object.assign(r, { status: 'verified', result: { outcome: 'passed', evidence: 'By hand.', method: 'Test', version: 1, by: 'Ivan', at: '2026-12-16T10:00:00.000Z' } });
  await p.view.show('7');
  await ticks();
  assert.deepEqual(proposed(p), []);
  p.openRow('SWR-7-1');
  assert.equal(p.doc.querySelector('[data-part=proposed-result]'), null);
});

const resultOf = (over) => ({ outcome: 'passed', evidence: 'It ran.', method: 'Test', version: 1, by: 'Ivan', at: '2026-12-09T00:00:00.000Z', ...over });

test('V-res-4 the block shows evidence, by and date, earlier results newest first, the run link and Checked before', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 7);
  const r = f.requirements.find((x) => x.id === 'SWR-7-1');
  r.result = resultOf({ run: { runId: 'abcdef1234567890' } });
  r.results = [resultOf({ outcome: 'failed', evidence: 'First try.' }), resultOf({ outcome: 'failed', evidence: 'Second try.' })];
  f.tasks.push({ ...f.tasks[0], id: 'T-7-2', satisfies: [], done: { how: 'hand', by: 'I', at: '2026-12-10T00:00:00.000Z' } });
  const p = await mount(7, { mode: 'dev', features });
  p.openRow('SWR-7-1');
  const block = p.doc.querySelector('.rf-result');
  assert.match(block.textContent, /It ran\./);
  assert.match(block.textContent, /Verified · Ivan · 2026-12-\d\d/);
  assert.deepEqual([...block.querySelectorAll('.rf-earlier-item .rf-result-evidence')].map((e) => e.textContent), ['Second try.', 'First try.']);
  assert.equal(block.querySelector('a').getAttribute('href'), '#running/abcdef1234567890');
  assert.match(block.textContent, /Checked before T-7-2\./);
});

test('V-tree V-board the tree chips, the Needs you filter, the board card and the list chips', async () => {
  const dev = await mount(7, { mode: 'dev' });
  assert.ok('To verify' in dev.chips('SWR-7-1'));
  dev.click('Needs you');
  assert.ok(dev.doc.querySelector('.rf-tree [data-row="SWR-7-1"]'), 'a requirement to verify needs the developer');
  const po = await mount(6, { mode: 'po' });
  assert.ok('To accept' in po.chips('STR-6-1'));
  const board = await mount('', { mode: 'po', layout: 'board' });
  const card = [...board.doc.querySelectorAll('.rf-bcard')].find((c) => c.textContent.startsWith('#6'));
  assert.match(card.textContent, /1 gap/);
  const list = await mount('', { mode: 'po', layout: 'list' });
  assert.match([...list.doc.querySelectorAll('.rf-lrow')].find((r) => r.textContent.startsWith('#6')).textContent, /0 of 1 accepted/);
});

test('V-ov-1 failed: the Overview card counts them and Fix in Build posts every failed id', async () => {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 7);
  const [first] = f.requirements.filter((x) => x.id === 'SWR-7-1');
  first.result = resultOf({ outcome: 'failed', evidence: 'No.' });
  f.requirements.push({ ...first, id: 'SWR-7-2', result: resultOf({ outcome: 'failed', evidence: 'Nor this.' }) });
  const p = await mount(7, { mode: 'dev', features });
  const card = p.doc.querySelector('.rf-overview').textContent;
  assert.match(card, /2 failed/);
  assert.match(card, /SWR-7-1 failed: No\./);
  p.click('Fix in Build');
  await p.tick();
  assert.deepEqual(p.calls.find((c) => c.path === '/api/refinery/features/7/fix').body, { ids: ['SWR-7-1', 'SWR-7-2'], mode: 'dev' });
});

const nodeOf = (p, key) => [...p.doc.querySelectorAll('.rf-tree [data-path]')].find((x) => x.dataset.path === key);
const keysOf = (p) => [...p.doc.querySelectorAll('.rf-tree [data-path]')].filter((x) => x.classList.contains('rf-node')).map((x) => x.dataset.path);

test('V-panes-layout: the wide tree view is two panes; Documents, History, the board and a refusal', async () => {
  for (const mode of ['po', 'dev']) {
    const p = await mount(10, { mode });
    const page = p.doc.querySelector('.rf-page.is-tree.is-panes');
    assert.deepEqual([...page.children].map((c) => c.className), ['rf-tree', 'rf-main']);
    const main = page.querySelector('.rf-main');
    for (const sel of ['.rf-topline', '.rf-crumbs', '.rf-header', '.rf-next']) assert.ok(main.querySelector(sel), sel);
    assert.equal(main.querySelectorAll('.rf-item').length, 1);
    assert.ok(p.doc.getElementById('h').classList.contains('rf-host-panes'));
    p.click('Documents');
    assert.equal(p.doc.querySelector('.is-panes'), null);
    assert.equal(p.doc.querySelector('.rf-tree'), null);
    assert.ok(!p.doc.getElementById('h').classList.contains('rf-host-panes'));
    p.click('History');
    assert.equal(p.doc.querySelector('.is-panes'), null);
    p.click('#10');
    assert.ok(p.doc.querySelector('.is-panes'));
    await p.view.show('');
    assert.ok(!p.doc.getElementById('h').classList.contains('rf-host-panes'));
  }
  const bad = await mount(10, { mode: 'dev', answer: (call) => (call.method === 'POST' ? [409, { error: 'No way' }] : null) });
  [...bad.doc.querySelectorAll('.rf-add-row')][0].click();
  await bad.tick();
  assert.equal(bad.doc.querySelectorAll('.rf-msg').length, 1);
  const msg = bad.doc.querySelector('.rf-main-in > .rf-msg');
  assert.equal(msg.textContent, 'No way');
  assert.ok(!bad.doc.querySelector('.rf-page').previousElementSibling, 'nothing above the page');
});

test('V-row-top and V-row-one-line: two lines for a top row, one for the others, in words', async () => {
  const p = await mount(10, { mode: 'dev' });
  const top = nodeOf(p, '/BR-10-1');
  assert.ok(top.classList.contains('is-top'));
  assert.deepEqual([...top.querySelector('.rf-pick').children].map((c) => c.className.replace(/ is-\S+/, '')), ['status-dot rf-mark', 'rf-line1', 'rf-line2']);
  assert.equal(top.querySelector('.rf-line1 .rf-stmt').textContent, p.board.features.find((f) => f.n === 10).requirements.find((r) => r.id === 'BR-10-1').statement);
  assert.deepEqual([...top.querySelector('.rf-line2').children].map((c) => c.classList[0]).slice(0, 2), ['rf-id', 'rf-state']);
  const one = nodeOf(p, '/BR-10-1/STR-10-3');
  assert.ok(!one.classList.contains('is-top'));
  assert.deepEqual([...one.querySelector('.rf-pick').children].map((c) => c.classList[0]), ['status-dot', 'rf-id', 'rf-stmt', 'rf-state', 'rf-unsaved']);
  const state = one.querySelector('.rf-state');
  assert.deepEqual([state.textContent, state.dataset.tone], ['Nothing derives', 'warn']);
  assert.ok(one.querySelector('.rf-mark').classList.contains('is-amber'));
});

test('V-no-chips-in-tree and V-words-kept: every row, order and word of treeRows is drawn, as a state in words', async () => {
  for (let n = 5; n <= 15; n++) for (const mode of ['po', 'dev']) {
    const p = await mount(n, { mode });
    const f = p.board.features.find((x) => x.n === n);
    if (!f) continue;
    for (let i = 0; i < 4; i++) for (const line of [...p.doc.querySelectorAll('.rf-poline[aria-expanded="false"]')]) line.click();
    const open = [...p.doc.querySelectorAll('.rf-poline[aria-expanded="true"]')].map((l) => l.dataset.path);
    const rows = treeRows(f, { mode, unfolded: new Set(open) }).filter((r) => r.kind === 'node');
    assert.deepEqual(keysOf(p), rows.map((r) => r.key), `${n} ${mode}`);
    assert.equal(p.doc.querySelectorAll('.rf-tree .rf-chip').length, 0, `${n} ${mode}`);
    for (const r of rows) {
      const state = nodeOf(p, r.key).querySelector('.rf-state');
      if (r.chip) assert.deepEqual([state?.textContent, state?.dataset.tone], [r.chip.text, r.chip.tone], `${n} ${mode} ${r.key}`);
      else assert.equal(state, null);
    }
  }
});

test('V-marks: the dot follows the state', async () => {
  const p = await mount(8, { mode: 'dev' });
  const f = p.board.features.find((x) => x.n === 8);
  const rows = treeRows(f, { mode: 'dev' }).filter((r) => r.kind === 'node');
  const dots = new Set();
  for (const r of rows) {
    const dot = nodeOf(p, r.key).querySelector('.rf-mark');
    assert.ok(dot.classList.contains(`is-${markOf(r.chip)}`), r.key);
    dots.add(markOf(r.chip));
  }
  assert.ok(dots.size >= 2, 'the sample board shows more than one kind of mark');
});

test('V-connectors: kids nest under their parent; the last branch ends the trunk', async () => {
  const p = await mount(10, { mode: 'dev' });
  const branchOf = (key) => nodeOf(p, key).parentElement;
  const kids = branchOf('/BR-10-1/STR-10-1').parentElement;
  assert.ok(kids.classList.contains('rf-kids'));
  assert.equal(kids.parentElement, branchOf('/BR-10-1'));
  assert.equal(branchOf('/BR-10-1/STR-10-1/SWR-10-1').parentElement.parentElement, branchOf('/BR-10-1/STR-10-1'));
  assert.equal(branchOf('/BR-10-1/STR-10-2/SWR-10-1').parentElement.parentElement, branchOf('/BR-10-1/STR-10-2'));
  assert.equal(kids.lastElementChild, branchOf('/BR-10-1/STR-10-3'));
  p.openRow('SWR-10-1');
  assert.equal(p.doc.querySelectorAll('.rf-tree .is-current').length, 2);
  const folded = await mount(10, { mode: 'dev' });
  folded.doc.querySelector('.rf-fold').click();
  assert.equal(nodeOf(folded, '/BR-10-1').parentElement.querySelector('.rf-kids'), null);
  const deep = await mount(8, { mode: 'dev' });
  const task = [...deep.doc.querySelectorAll('.rf-tree .rf-node')].find((n) => n.dataset.path.endsWith('/T-8-1'));
  let depth = 0;
  for (let e = task.parentElement; e; e = e.parentElement) if (e.classList.contains('rf-kids')) depth++;
  assert.equal(depth, task.dataset.path.split('/').length - 2);
});

test('V-resize: a handle in the tree, its own key, keys, Home, double-click, a stored width', async () => {
  const p = await mount(10, { mode: 'dev' });
  const handle = p.doc.querySelector('.rf-tree > .runs-resize');
  assert.deepEqual([handle.getAttribute('role'), handle.getAttribute('aria-label'), handle.dataset.focus], ['separator', 'Resize the tree', 'resize']);
  const host = p.doc.getElementById('h');
  handle.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.ok(p.map.has('worca.refinery.treeWidth'));
  assert.ok(host.style.getPropertyValue('--rf-tree-w'));
  assert.equal(p.map.has('worca-cc.runs.listWidth'), false);
  handle.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.equal(p.map.has('worca.refinery.treeWidth'), false);
  assert.equal(host.style.getPropertyValue('--rf-tree-w'), '');
  handle.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  handle.dispatchEvent(new p.window.MouseEvent('dblclick', { bubbles: true }));
  assert.equal(p.map.has('worca.refinery.treeWidth'), false);
  const stored = await mount(10, { mode: 'dev', map: new Map([['worca.refinery.treeWidth', '400']]) });
  assert.equal(stored.doc.getElementById('h').style.getPropertyValue('--rf-tree-w'), '400px');
});

test('V-resize-repaint and V-resize-drag-over-repaint: the same handle moves into the new tree; a drag survives', async () => {
  const p = await mount(10, { mode: 'dev' });
  const handle = p.doc.querySelector('.runs-resize');
  handle.focus();
  const host = p.doc.getElementById('h');
  const ptr = (el, type, clientX) => el.dispatchEvent(new p.window.PointerEvent(type, { clientX, button: 0, bubbles: true }));
  p.doc.querySelector('.rf-tree').getBoundingClientRect = () => ({ width: 300 });
  ptr(handle, 'pointerdown', 100);
  assert.ok(host.classList.contains('is-resizing'));
  p.board.features.find((f) => f.n === 10).title = 'Renamed';
  await p.view.changed();
  assert.equal(p.doc.querySelector('.rf-tree > .runs-resize'), handle);
  assert.equal(p.doc.activeElement, handle);
  p.doc.querySelector('.rf-tree').getBoundingClientRect = () => ({ width: 300 });
  ptr(p.doc, 'pointermove', 140);
  assert.equal(host.style.getPropertyValue('--rf-tree-w'), '340px');
  assert.ok(host.classList.contains('is-resizing'));
  ptr(p.doc, 'pointerup', 140);
  assert.ok(!host.classList.contains('is-resizing'));
  assert.equal(p.map.get('worca.refinery.treeWidth'), '340');
});

test('V-narrow-border-box: the border box decides, the content box does not', async () => {
  for (const [inline, panes] of [[760, true], [720, false]]) {
    const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
    window.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb([{ borderBoxSize: [{ inlineSize: inline }], contentRect: { width: 712 } }]); } disconnect() {} };
    const view = mountRefineryView({ doc: window.document, host: window.document.getElementById('h'), storage: { getItem: () => null, setItem() {}, removeItem() {} },
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ features: seedFeatures() }) }) });
    await view.show('10');
    assert.equal(!!window.document.querySelector('.is-panes'), panes, String(inline));
  }
});

test('V-css-scope: refinery.css touches the shared handle, dots and resizing only under #refinery-host', () => {
  const css = readFileSync(new URL('../ui/public/refinery/refinery.css', import.meta.url), 'utf8');
  for (const line of css.split('\n')) {
    const sel = line.split('{')[0];
    if (/runs-resize|status-dot|is-resizing/.test(sel)) assert.ok(sel.trim().startsWith(HOST), sel);
  }
});

test('a page given its own events hears proposals there only, and asks its edits there; without them it hears the document', async () => {
  const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
  const doc = window.document;
  const events = new window.EventTarget();
  const f = { ...seedFeatures().find((x) => x.n === 9), stage: 'software' };
  const card = previewProposal(f, validateProposal(f, { feature: 9, summary: 'One more', changes: [
    { op: 'add_requirement', level: 'software', statement: 'The configuration API shall log an unknown environment identifier.', rationale: 'Needed for support.',
      difficulty: 'Low', risk: 'Low', method: 'Test', criterion: 'A log line is written.', derivesFrom: ['STR-9-1'] },
  ] }));
  const features = seedFeatures().map((x) => (x.n === 9 ? f : x));
  const storage = () => { const m = new Map([['worca.refinery.mode', 'dev']]); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  const view = mountRefineryView({ doc, host: doc.getElementById('h'), events, storage: storage(), fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ features: structuredClone(features) }) }) });
  await view.show('9');
  const event = () => new window.CustomEvent('refinery:proposal', { detail: { feature: 9, cardId: 'c', state: 'waiting', summary: card.summary, changes: card.changes } });
  doc.dispatchEvent(event());
  assert.equal(doc.querySelectorAll('.rf-node.is-proposed').length, 0, 'the document is not this page\'s');
  events.dispatchEvent(event());
  assert.ok(doc.querySelectorAll('.rf-node.is-proposed').length > 0);
  view.destroy();
  events.dispatchEvent(event());
  assert.equal(doc.querySelectorAll('.rf-node').length, 0, 'a destroyed page no longer listens');
  const plain = mountRefineryView({ doc, host: doc.getElementById('h'), storage: storage(), fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ features: structuredClone(features) }) }) });
  await plain.show('9');
  events.dispatchEvent(event());
  assert.equal(doc.querySelectorAll('.rf-node.is-proposed').length, 0);
  doc.dispatchEvent(event());
  assert.ok(doc.querySelectorAll('.rf-node.is-proposed').length > 0);
  plain.destroy();
});

test('the board head has a Walkthrough button when the app gives one, also on an empty board', async () => {
  for (const features of [seedFeatures(), []]) {
    const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
    let opened = 0;
    const view = mountRefineryView({ doc: window.document, host: window.document.getElementById('h'), onWalkthrough: () => { opened++; },
      storage: { getItem: () => null, setItem() {}, removeItem() {} }, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ features }) }) });
    await view.show('');
    const b = [...window.document.querySelectorAll('.rf-list-head button')].find((x) => x.textContent === 'Walkthrough');
    assert.ok(b, `${features.length} features`);
    b.click();
    assert.equal(opened, 1);
    view.destroy();
  }
  const p = await mount('');
  assert.equal(p.count('Walkthrough'), 0);
});
