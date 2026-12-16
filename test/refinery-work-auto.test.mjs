// Refinery: "Run the tasks in order" (src/core/refinery/work.mjs), with a fake run handler.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { holdCard, listFeatures, markDone, reopen } from '../src/core/refinery/store.mjs';
import { resetSample } from './helpers/refinery-board.mjs';
import { _resetWorkForTests, bindWork, createRunEventHook, setAutoOff, setAutoOn, startNextTask, startWork } from '../src/core/refinery/work.mjs';

useTempHome(after);
const file = () => join(worcaHome(), 'refinery.json');
beforeEach(() => { rmSync(file(), { force: true }); _resetWorkForTests(); });

const card = () => listFeatures().find((f) => f.n === 8);
const task = (id) => card().tasks.find((t) => t.id === id);
const whats = () => card().events.map((e) => e.what);
const tick = () => new Promise((r) => setTimeout(r, 5));
const RUN = (over = {}) => ({ runId: 'run-1', status: 'running', workflowId: 'wf_default', startedBy: 'Ivan', startedAt: new Date().toISOString(), ...over });
const AUTO = { by: 'Ann', actor: 'ann@example.com', at: '2026-12-04T00:00:00.000Z' };
const done = { how: 'hand', by: 'Ivan', at: '2026-12-01T00:00:00.000Z', note: 'x' };

function board(fn) {
  resetSample();
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  const f = data.features.find((x) => x.n === 8);
  f.project = { key: 'app', name: 'App' };
  fn?.(f);
  writeFileSync(file(), JSON.stringify(data));
}
/** A handler that would succeed, bound as the module's dependencies, and the hook the server would call. */
function setup(fn, over = {}) {
  board(fn);
  const seen = { calls: [], notified: 0 };
  let ids = 0;
  const deps = {
    startRun: async (body, opts) => { seen.calls.push({ body, opts }); return { status: 200, body: { runId: opts.runId } }; },
    projectDir: async () => '/work/app',
    defaultWorkflow: async () => 'wf_auto',
    runSummary: () => ({ status: 'running' }),
    enabled: () => true,
    notify: () => { seen.notified += 1; },
    finishing: () => false,
    whenSettled: async () => {},
    newRunId: () => `new-${++ids}`,
    ...over,
  };
  bindWork(deps);
  const hook = createRunEventHook({ notify: () => { seen.notified += 1; } });
  return { deps, seen, hook };
}
/** What was logged while `fn` ran: a start that only fails by crashing or being refused further down is no guard. */
async function logged(fn) {
  const out = [];
  const real = console.error;
  console.error = (m) => out.push(m);
  try { await fn(); } finally { console.error = real; }
  return out;
}
const on = (deps) => setAutoOn(8, { mode: 'dev' }, { who: 'Ann', actor: 'ann@example.com' }, deps);
const running = (f) => { f.tasks[0].run = RUN({ branch: 'worca/one' }); f.auto = AUTO; };

test('turning the switch on with nothing live starts the first task to do', async () => {
  const { deps, seen } = setup();
  const f = await on(deps);
  assert.equal(seen.calls.length, 1);
  assert.equal(f.tasks[0].run.runId, 'new-1');
  assert.equal(card().auto.by, 'Ann');
  assert.ok(seen.notified > 0);
});

test('turning it on while a task is live starts nothing', async () => {
  const { deps, seen } = setup((f) => { f.tasks[0].run = RUN(); });
  await on(deps);
  assert.equal(seen.calls.length, 0);
  assert.ok(card().auto);
});

test('turning it on is refused outside Build, for the PO and without a project', async () => {
  for (const [fn, mode, status] of [[(f) => { f.stage = 'plan'; }, 'dev', 409], [null, 'po', 403], [(f) => { delete f.project; }, 'dev', 409]]) {
    const { deps, seen } = setup(fn);
    await assert.rejects(setAutoOn(8, { mode }, { who: 'Ann' }, deps), { status });
    assert.equal(seen.calls.length, 0);
  }
});

test('turning it on while the source run is saving answers at once and starts afterwards', async () => {
  let release;
  const settled = new Promise((r) => { release = r; });
  const { deps, seen } = setup((f) => { f.tasks[0].done = { how: 'run', by: 'I', at: 'x' }; f.tasks[0].run = RUN({ status: 'done', branch: 'worca/one' }); },
    { finishing: () => true, whenSettled: () => settled });
  await on(deps);
  assert.equal(seen.calls.length, 0);
  deps.finishing = () => false;
  release();
  await tick();
  assert.equal(seen.calls.length, 1);
  assert.equal(seen.calls[0].body.sourceBranch, 'worca/one');
});

test('a done event starts the next task as the person who turned it on', async () => {
  const { seen, hook } = setup(running);
  hook('run-1', 'done', { status: 'done' });
  await tick();
  assert.equal(seen.calls.length, 1);
  const [{ body, opts }] = seen.calls;
  assert.equal(opts.startedBy, 'ann@example.com');
  assert.deepEqual([body.workflowId, body.sourceBranch], ['wf_auto', 'worca/one']);
  assert.ok(!body.promptMarkdown.includes('## Note from'));
  assert.equal(task('T-8-2').run.startedBy, 'Ann');
  assert.ok(card().auto);
});

test('the next task waits for the finished run to settle', async () => {
  let release;
  const settled = new Promise((r) => { release = r; });
  const asked = [];
  const { seen, hook } = setup(running, { whenSettled: (r) => { asked.push(r.runId); return settled; } });
  hook('run-1', 'done', { status: 'done' });
  await tick();
  assert.equal(seen.calls.length, 0);
  assert.ok(asked.includes('run-1'));
  release();
  await tick();
  assert.equal(seen.calls.length, 1);
});

test('a switch turned off during the wait wins', async () => {
  let release;
  const settled = new Promise((r) => { release = r; });
  const { seen, hook } = setup(running, { whenSettled: () => settled });
  hook('run-1', 'done', { status: 'done' });
  setAutoOff(8, { mode: 'dev' }, { who: 'Ann' });
  release();
  await tick();
  assert.equal(seen.calls.length, 0);
});

test('a manual start during the wait wins', async () => {
  let release; let held = true;
  const settled = new Promise((r) => { release = r; });
  const { deps, seen, hook } = setup((f) => { running(f); f.tasks.push({ id: 'T-8-3', title: 'Third', satisfies: [] }); },
    { whenSettled: () => (held ? settled : Promise.resolve()) });
  hook('run-1', 'done', { status: 'done' });
  held = false;
  await startWork(8, 'T-8-3', { mode: 'dev', confirmEarlier: true }, { who: 'Ivan' }, deps);
  release();
  await tick();
  assert.equal(seen.calls.length, 1);
  assert.equal(task('T-8-2').run, undefined);
  assert.ok(card().auto);
});

/** A dependency that answers only when released: what happens meanwhile happens inside startWork's own awaits. */
function gate(value) {
  let release;
  const open = new Promise((r) => { release = r; });
  const waiting = { n: 0 };
  return { waiting, release: () => release(), dep: async () => { waiting.n += 1; await open; return value; } };
}

test('a switch turned off while the start is being prepared starts nothing', async () => {
  for (const [name, value] of [['projectDir', '/work/app'], ['defaultWorkflow', 'wf_auto']]) {
    _resetWorkForTests();
    const held = gate(value);
    const { deps, seen } = setup((f) => { f.auto = AUTO; }, { [name]: held.dep });
    const going = startNextTask(8, deps);
    await tick();
    assert.equal(held.waiting.n, 1);
    setAutoOff(8, { mode: 'dev' }, { who: 'Ann' });
    const notified = seen.notified;
    held.release();
    assert.deepEqual(await logged(() => going), []);
    assert.equal(seen.calls.length, 0);
    assert.equal(card().autoOff, undefined);
    assert.equal(whats().at(-1), 'Tasks run in order: off');
    assert.equal(seen.notified, notified);
  }
});

test('a flag turned off while the start is being prepared starts nothing and leaves the switch', async () => {
  const held = gate('/work/app');
  let flag = true;
  const { deps, seen } = setup((f) => { f.auto = AUTO; }, { projectDir: held.dep, enabled: () => flag });
  const going = startNextTask(8, deps);
  await tick();
  flag = false;
  held.release();
  assert.deepEqual(await logged(() => going), []);
  assert.equal(seen.calls.length, 0);
  assert.deepEqual(card().auto, AUTO);
});

test('a switch turned on again while the start is being prepared starts as the new person', async () => {
  const held = gate('/work/app');
  const { deps, seen } = setup((f) => { f.auto = AUTO; }, { projectDir: held.dep });
  const going = startNextTask(8, deps);
  await tick();
  setAutoOff(8, { mode: 'dev' }, { who: 'Ann' });
  await setAutoOn(8, { mode: 'dev' }, { who: 'Bo', actor: 'bo@example.com' }, deps);
  held.release();
  await going;
  assert.deepEqual(seen.calls.map((c) => c.opts.startedBy), ['bo@example.com']);
  assert.equal(task('T-8-1').run.startedBy, 'Bo');
  assert.equal(card().auto.by, 'Bo');
});

const failed = (f) => { f.tasks[0].run = RUN({ status: 'error', pipelineId: 'p1' }); };
const resume = (hook) => hook('run-9', 'state', { status: 'running', id: 'p1' });

test('a run resumed while an automatic start is being prepared wins and leaves the switch on', async () => {
  const held = gate('/work/app');
  const { deps, seen, hook } = setup((f) => { failed(f); f.tasks.reverse(); f.auto = AUTO; }, { projectDir: held.dep });
  const going = startNextTask(8, deps);
  await tick();
  assert.equal(held.waiting.n, 1);
  resume(hook);
  held.release();
  await going;
  assert.equal(seen.calls.length, 0);
  assert.deepEqual(card().auto, AUTO);
});

test('a run resumed while a manual start is being prepared refuses that start', async () => {
  const held = gate('/work/app');
  const { deps, seen, hook } = setup(failed, { projectDir: held.dep });
  const going = startWork(8, 'T-8-2', { mode: 'dev', confirmEarlier: true }, { who: 'Ivan' }, deps);
  await tick();
  resume(hook);
  held.release();
  await assert.rejects(going, { code: 'OTHER_LIVE' });
  assert.equal(seen.calls.length, 0);
});

test('a start already in progress leaves the switch on', async () => {
  const { deps, seen } = setup((f) => { f.auto = AUTO; });
  const release = holdCard(8);
  try { await startNextTask(8, deps); } finally { release(); }
  assert.equal(seen.calls.length, 0);
  assert.ok(card().auto);
});

test('it turns off when a run pauses or is stopped', async () => {
  for (const payload of [{ status: 'paused', reason: 'error' }, { status: 'stopped' }]) {
    _resetWorkForTests();
    const { seen, hook } = setup(running);
    hook('run-1', 'done', payload);
    await tick();
    assert.equal(seen.calls.length, 0);
    assert.equal(card().auto, undefined);
    assert.equal(card().autoOff.why, 'T-8-1 did not finish.');
    assert.equal(whats().at(-1), 'Tasks run in order: off (T-8-1 did not finish)');
  }
});

test('it turns off with the handler\'s message when a start is refused', async () => {
  const { seen, hook } = setup(running, { startRun: async () => ({ status: 403, body: { error: 'total cost limit reached' } }) });
  hook('run-1', 'done', { status: 'done' });
  await tick();
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff.why, 'total cost limit reached');
  assert.equal(whats().at(-1), 'Tasks run in order: off (total cost limit reached)');
  assert.ok(seen.notified > 0);
});

test('it turns off when no task is left', async () => {
  const { seen, hook } = setup((f) => { running(f); f.tasks[1].done = done; });
  hook('run-1', 'done', { status: 'done' });
  await tick();
  assert.equal(seen.calls.length, 0);
  assert.equal(card().autoOff.why, 'No task is left.');
  assert.equal(card().stage, 'build');
});

test('it turns off when a failed task sits before the next one', async () => {
  const { deps, seen } = setup((f) => { f.tasks[0].run = RUN({ status: 'error' }); });
  await on(deps);
  assert.equal(seen.calls.length, 0);
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff.why, 'T-8-1 did not finish.');
});

test('nothing starts when the switch is off', async () => {
  const { deps, seen, hook } = setup((f) => { f.tasks[0].run = RUN(); });
  hook('run-1', 'done', { status: 'done' });
  assert.deepEqual(await logged(() => startNextTask(8, deps)), []);
  await tick();
  assert.equal(seen.calls.length, 0);
  assert.equal(task('T-8-1').done.how, 'run');
});

test('nothing starts when the card has left Build', async () => {
  const { deps, seen } = setup((f) => { f.auto = AUTO; f.stage = 'plan'; });
  const before = readFileSync(file(), 'utf8');
  assert.deepEqual(await logged(() => startNextTask(8, deps)), []);
  assert.equal(seen.calls.length, 0);
  assert.equal(readFileSync(file(), 'utf8'), before);
  const live = setup(running);
  reopen(8, { mode: 'dev', who: 'Ivan', why: 'A change' });
  live.hook('run-1', 'done', { status: 'done' });
  await tick();
  assert.equal(live.seen.calls.length, 0);
});

test('nothing starts when the flag is off', async () => {
  const { deps, seen } = setup((f) => { f.auto = AUTO; }, { enabled: () => false });
  await startNextTask(8, deps);
  assert.equal(seen.calls.length, 0);
});

test('startNextTask never throws', async () => {
  const { deps } = setup((f) => { f.auto = AUTO; }, { enabled: () => { throw new Error('flags'); } });
  const real = console.error;
  console.error = () => {};
  try { await startNextTask(8, deps); } finally { console.error = real; }
});

test('turning it off by hand writes the plain event and no autoOff', () => {
  setup((f) => { f.auto = AUTO; });
  setAutoOff(8, { mode: 'dev' }, { who: 'Ann' });
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff, undefined);
  assert.equal(whats().at(-1), 'Tasks run in order: off');
  markDone(8, 'T-8-1', { note: 'x', mode: 'dev', who: 'Ivan' });
});
