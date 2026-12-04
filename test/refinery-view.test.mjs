// The Refinery page in jsdom: what it tells Chat, its doors into Chat, and the note on typing over a changed value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountRefineryView } from '../ui/public/refinery/view.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { DOORS, DRAFT_TEXT } from '../src/shared/refinery/chat-texts.mjs';

async function mount(n, { door = true, mode = 'po', features = seedFeatures(), fetchImpl = null, route = () => {}, answer } = {}) {
  const { window } = new JSDOM('<!doctype html><body><div id="h"></div></body>');
  const doc = window.document;
  const map = new Map([['worca.refinery.mode', mode]]);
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
  await view.show(String(n));
  const buttons = () => [...doc.querySelectorAll('button')];
  const button = (text) => buttons().find((b) => b.textContent === text && !b.hidden);
  const click = (text) => button(text).click();
  const openRow = (id) => buttons().find((b) => b.classList.contains('rf-row-head') && b.textContent.startsWith(id)).click();
  const type = (name, value) => { const el = doc.querySelector(`.rf-row-open [name="${name}"], .rf-panel-body [name="${name}"]`); el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const count = (text) => buttons().filter((b) => b.textContent === text).length;
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const text = () => doc.querySelector('.rf-panel')?.textContent || '';
  const submit = (selector) => doc.querySelector(selector).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  return { window, doc, view, board, opened, calls, button, click, openRow, type, count, tick, text, submit };
}

test('context() follows the tab, the open row and the mode', async () => {
  const p = await mount(12);
  p.openRow('STR-12-1');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'stakeholder', rfRow: 'STR-12-1', rfMode: 'po', rfStage: 'stakeholder' });
  p.click('Plan');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'plan', rfRow: null, rfMode: 'po', rfStage: 'stakeholder' });
  p.click('Developer');
  assert.deepEqual(p.view.context(), { rfFeature: 12, rfTab: 'software', rfRow: null, rfMode: 'dev', rfStage: 'stakeholder' });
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

// ---- the Plan tab while the card is built ----
const RUN = (over = {}) => ({ runId: 'abcdef0123456789', status: 'running', workflowId: 'wf_auto', startedBy: 'Ivan', startedAt: '2026-12-04T10:00:00.000Z', ...over });
const done = { how: 'hand', by: 'Ivan', at: '2026-12-02T10:00:00.000Z', note: 'x' };
/** Card #8 in Build with a project, changed by `fn`, opened on Plan. */
async function building(fn, opts = {}) {
  const features = seedFeatures();
  const f = features.find((x) => x.n === 8);
  f.project = { key: 'app', name: 'App' };
  fn?.(f);
  const p = await mount(8, { mode: 'dev', features, ...opts });
  p.click('Plan');
  await p.tick();
  return p;
}

test('the project line: pick one, set, none registered, and the PO sentence', async () => {
  const pick = await building((f) => { delete f.project; f.stage = 'plan'; });
  assert.deepEqual([...pick.doc.querySelectorAll('[name="project"] option')].map((o) => o.textContent), ['App']);
  pick.submit('form.rf-project');
  await pick.tick();
  assert.deepEqual(pick.calls.find((c) => c.method === 'PUT').body, { project: 'app', startBranch: '', mode: 'dev' });
  const set = await building((f) => { f.startBranch = 'main'; });
  assert.match(set.text(), /Project: App · starts from main/);
  assert.equal(set.count('Change'), 1);
  const locked = await building((f) => { f.tasks[0].run = RUN(); });
  assert.equal(locked.count('Change'), 0);
  const none = await building((f) => { delete f.project; }, { answer: (c) => (c.path === '/api/refinery/projects' ? [200, {}] : null) });
  assert.match(none.text(), /Add a git project in Worca first/);
  assert.equal(none.doc.querySelector('.rf-project a').getAttribute('href'), '#projects');
  const po = await building((f) => { delete f.project; }, { mode: 'po' });
  assert.match(po.text(), /No project yet\./);
});

test('a task row: its state, run line, links, earlier runs and what can be done', async () => {
  const p = await building((f) => {
    f.tasks[0].run = RUN({ branch: 'worca/one' });
    f.tasks[0].runs = [RUN({ status: 'error' }), RUN({ status: 'stopped' })];
    f.tasks[0].live = { waiting: true, costUsd: 0.5, href: '#running/abc', pr: { url: 'https://example.test/pull/12', number: 12, state: 'OPEN' } };
  });
  assert.match(p.text(), /Being built/);
  assert.match(p.text(), /Waiting for you/);
  assert.match(p.text(), /Run abcdef01 · Auto · \$0\.50 · branch worca\/one/);
  const links = [...p.doc.querySelectorAll('.rf-run a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('rel')]);
  assert.deepEqual(links, [['Open the run', '#running/abc', null], ['Pull request #12', 'https://example.test/pull/12', 'noopener']]);
  assert.equal(p.doc.querySelector('details.rf-run summary').textContent, '2 earlier runs');
  assert.equal(p.count('Start work'), 1, 'only the other task');
  assert.equal(p.button('Start work').disabled, true);
  assert.equal(p.button('Start work').title, 'T-8-1 is being built. One task at a time.');
  const failed = await building((f) => { f.tasks[0].run = RUN({ status: 'error' }); f.tasks[1].done = done; });
  assert.equal(failed.button('Start again').disabled, false);
  failed.click('Undo');
  await failed.tick();
  assert.deepEqual(failed.calls.at(-1).body, { undo: true, mode: 'dev' });
});

test('the Start form: preview, a refusal in the form, Start anyway', async () => {
  let refusals = 0;
  const p = await building(null, { answer: (c) => {
    if (!c.path.endsWith('/start')) return null;
    refusals += 1;
    if (refusals === 1) return [403, { error: 'total cost limit reached', code: 'RUN_REFUSED' }];
    if (!c.body.confirmEarlier) return [409, { error: 'T-8-1 not done.', code: 'EARLIER_NOT_DONE', ids: ['T-8-1'] }];
    return null;
  } });
  [...p.doc.querySelectorAll('button')].filter((b) => b.textContent === 'Start work')[1].click();
  await p.tick();
  assert.match(p.text(), /Starts from: the project's current branch/);
  assert.deepEqual([...p.doc.querySelectorAll('.rf-startform option')].map((o) => o.textContent), ['Auto', 'Default']);
  const note = p.doc.querySelector('.rf-startform [name="note"]');
  note.value = 'Careful';
  note.dispatchEvent(new p.window.Event('input', { bubbles: true }));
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

test('a repaint keeps the focused field and the opened details', async () => {
  const p = await building();
  p.click('Start work');
  await p.tick();
  p.doc.querySelector('details.rf-prompt').open = true;
  const note = p.doc.querySelector('.rf-startform [name="note"]');
  note.focus();
  note.value = 'abc';
  note.dispatchEvent(new p.window.Event('input', { bubbles: true }));
  note.setSelectionRange(1, 2);
  p.board.features.find((x) => x.n === 8).title = 'Renamed';
  await p.view.changed();
  const again = p.doc.querySelector('.rf-startform [name="note"]');
  assert.notEqual(again, note);
  assert.equal(p.doc.activeElement, again);
  assert.deepEqual([again.value, again.selectionStart, again.selectionEnd], ['abc', 1, 2]);
  assert.equal(p.doc.querySelector('details.rf-prompt').open, true);
});

test('Done by hand asks for the note; the switch posts and says why it turned off', async () => {
  const p = await building((f) => { f.autoOff = { why: 'T-8-1 did not finish.', at: 'x' }; });
  assert.match(p.text(), /Turned off: T-8-1 did not finish\./);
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

test('PO mode shows the states and no buttons', async () => {
  const p = await building((f) => { f.tasks[0].done = done; f.tasks[1].run = RUN({ status: 'error' }); }, { mode: 'po' });
  assert.match(p.text(), /Done by Ivan on 2026-12-02/);
  assert.match(p.text(), /Did not finish/);
  assert.equal(p.doc.querySelector('.rf-panel-body button'), null);
  assert.equal(p.doc.querySelector('.rf-panel-body input'), null);
  assert.equal(p.doc.querySelector('.rf-run a'), null);
  assert.match(p.doc.querySelector('.rf-panel-foot').textContent, /Waiting for the Developer: work is done\./);
});

test('Build again on a done task to confirm; chips, the Work column and the foot', async () => {
  const plan = await building((f) => { f.stage = 'plan'; f.tasks[0].done = done; f.tasks[0].suspect = true; f.tasks[0].run = RUN({ status: 'done' }); });
  assert.equal(plan.count('Still holds'), 1);
  assert.equal(plan.count('Remove'), 1, 'not on the task with a run');
  plan.click('Build again');
  await plan.tick();
  assert.deepEqual(plan.calls.at(-1).body, { rebuild: true, mode: 'dev' });
  const p = await building((f) => { f.tasks[0].done = done; f.tasks[1].run = RUN(); });
  const chips = [...p.doc.querySelectorAll('.rf-card[aria-current="true"] .rf-chip')].map((c) => c.textContent);
  assert.ok(chips.includes('1 of 2 done') && chips.includes('Being built'), chips.join());
  assert.match(p.doc.querySelector('.rf-panel-foot').textContent, /Work is done/);
  p.click('Traces');
  assert.match(p.doc.querySelector('.rf-trace').textContent, /Work.*T-8-1 \(done\).*T-8-2 \(being built\)/s);
  const later = await mount(7, { mode: 'dev' });
  assert.match(later.doc.querySelector('.rf-panel-foot').textContent, /^Verification and acceptance are not part of Refinery yet\.$/);
  const accepted = await mount(5);
  assert.match(accepted.doc.querySelector('.rf-panel-foot').textContent, /^Accepted\. Verification and acceptance are not part of Refinery yet\.$/);
});
