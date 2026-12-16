// Refinery: the store's side of turning tasks into work (src/core/refinery/store.mjs).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { RefineryError, addQuestion, addSample, answerQuestion, createFeature, holdCard, listFeatures, markDone, passGate, recordRunEvent, recordStart, removeSample, reopen, saveTask, setAuto, setProject, updateRequirement, workIndex } from '../src/core/refinery/store.mjs';
import { resetSample } from './helpers/refinery-board.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { SAMPLE_CARDS } from '../src/shared/refinery/model.mjs';
import { GATES } from '../src/shared/refinery/model.mjs';
import { checkGate } from '../src/shared/refinery/checks.mjs';
import { questionsOf } from '../src/shared/refinery/question.mjs';
import { checkBuild } from '../src/shared/refinery/checks.mjs';
import { projectLockedByRuns, taskState } from '../src/shared/refinery/model.mjs';

useTempHome(after);
const file = () => join(worcaHome(), 'refinery.json');
beforeEach(() => rmSync(file(), { force: true }));

const card = (n = 8) => listFeatures().find((f) => f.n === n);
const task = (id = 'T-8-1') => card(Number(id.split('-')[1])).tasks.find((t) => t.id === id);
const stamp = () => { const s = statSync(file()); return `${s.ino}:${s.mtimeMs}`; };
/** Change the stored board by hand: the stage or the facts a test starts from. */
function edit(fn) {
  resetSample();
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  fn(data.features.find((f) => f.n === 8), data);
  writeFileSync(file(), JSON.stringify(data));
}
function refused(fn, status, message) {
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught instanceof RefineryError, `refused with a RefineryError, got ${caught}`);
  assert.equal(caught.status, status);
  if (message) assert.equal(caught.message, message);
  return caught;
}
/** A refusal writes nothing. */
function untouched(fn, status, message) {
  if (!existsSync(file())) resetSample();
  const before = stamp();
  const err = refused(fn, status, message);
  assert.equal(stamp(), before, 'the file was not rewritten');
  return err;
}
const repos = { app: { key: 'app', name: 'App', vcs: 'git' }, web: { key: 'web', name: 'Web', vcs: 'git' }, notes: { key: 'notes', name: 'Notes', vcs: 'none' } };
const lookup = (key) => repos[key] || null;
const project = (over = {}, n = 8) => setProject(n, { project: 'app', mode: 'dev', who: 'Ivan', ...over }, { lookup });
const RUN = (over = {}) => ({ runId: 'run-1', status: 'starting', workflowId: 'wf_auto', startedBy: 'Ivan', startedAt: '2026-12-04T10:00:00.000Z', ...over });
const start = (id = 'T-8-1', over = {}) => recordStart(8, id, RUN(over), { who: 'Ivan' });
const hear = (patch, id = 'T-8-1', key = { runId: 'run-1' }) => recordRunEvent(8, id, key, patch);
const hand = (id = 'T-8-1', note = 'Done in the console') => markDone(8, id, { note, mode: 'dev', who: 'Ivan' });
const whats = (n = 8) => card(n).events.map((e) => e.what);

test('setProject stores the project and the start branch', () => {
  const f = project({ startBranch: '  main  ' });
  assert.deepEqual(f.project, { key: 'app', name: 'App' });
  assert.equal(card().startBranch, 'main');
  assert.equal(whats().at(-1), 'Project set: App');
  project({ startBranch: '   ' });
  assert.equal(Object.hasOwn(card(), 'startBranch'), false);
});

test('setProject refuses the PO, a wrong stage, a long branch, writing nothing', () => {
  untouched(() => project({ mode: 'po' }), 403, 'Only the developer picks the project');
  untouched(() => project({}, 15), 409, 'The project is picked in Plan or Build.');
  untouched(() => project({}, 7), 409, 'The project is picked in Plan or Build.');
  untouched(() => project({ startBranch: 'x'.repeat(201) }), 400);
  untouched(() => project({ startBranch: 5 }), 400);
  project({ startBranch: 'x'.repeat(200) });
  assert.equal(project({}, 9).n, 9, 'Plan takes a project');
});

test('setProject refuses a folder project and an unknown key', () => {
  untouched(() => project({ project: 'nope' }), 400, 'No such project in Worca.');
  untouched(() => project({ project: 'notes' }), 400, 'Refinery needs a git project.');
  untouched(() => project({ project: '' }), 400, 'No such project in Worca.');
});

const LOCKED = 'The project cannot change after work has started.';
/** #8 with project App whose runs all ended without work, then changed by `fn` (its tasks). */
function givenUp(fn = () => {}) {
  edit((f) => {
    f.project = { key: 'app', name: 'App' };
    f.tasks[0].run = RUN({ status: 'stopped' });
    f.tasks[0].runs = [RUN({ status: 'error' })];
    f.tasks[1].run = RUN({ status: 'error' });
    fn(f.tasks);
  });
}
const history = () => card().tasks.map((t) => [t.run, t.runs]);

test('the project changes when every run on the card was stopped or failed', () => {
  givenUp();
  const before = history();
  project({ project: 'web' });
  assert.deepEqual(card().project, { key: 'web', name: 'Web' });
  assert.equal(whats().at(-1), 'Project changed: App → Web');
  assert.deepEqual(history(), before);
});

test('a live, unknown or done run keeps the project, writing nothing', () => {
  const current = ['starting', 'running', 'paused', 'interrupted', 'something-new', 'done'].map((status) => [`run ${status}`, (t) => { t[1].run = RUN({ status }); }, (t) => { delete t[1].run; }]);
  const earlier = ['done', 'running'].map((status) => [`runs ${status}`, (t) => { t[1].runs = [RUN({ status })]; }, (t) => { delete t[1].runs; }]);
  for (const [name, block, unblock] of [...current, ...earlier]) {
    givenUp((t) => { block(t); });
    untouched(() => project({ project: 'web' }), 409, LOCKED);
    const free = structuredClone(card());
    unblock(free.tasks);
    assert.equal(projectLockedByRuns(free), false, `${name} is what blocks`);
  }
});

test('a held start refuses even when the runs allow a change', () => {
  givenUp();
  const release = holdCard(8);
  try {
    untouched(() => project({ project: 'web' }), 409, 'A start is in progress for this card.');
  } finally { release(); }
  assert.equal(project({ project: 'web' }).project.key, 'web');
});

test('setProject: the event says set for a first pick or the same project, changed for another', () => {
  edit((f) => { delete f.project; });
  project();
  assert.equal(whats().at(-1), 'Project set: App');
  project({ startBranch: 'main' });
  assert.equal(whats().at(-1), 'Project set: App');
  project({ project: 'web' });
  assert.equal(whats().at(-1), 'Project changed: App → Web');
});

test('recordStart sets the run and the event; a second start keeps the first run as history', () => {
  start();
  assert.equal(task().run.runId, 'run-1');
  assert.equal(task().runs, undefined);
  assert.equal(whats().at(-1), 'T-8-1: work started');
  start('T-8-1', { runId: 'run-2' });
  assert.equal(task().run.runId, 'run-2');
  assert.deepEqual(task().runs.map((r) => r.runId), ['run-1']);
  refused(() => recordStart(99, 'T-8-1', RUN(), {}), 404);
  refused(() => recordStart(8, 'T-8-9', RUN(), {}), 404);
});

test('recordRunEvent stores status, pipeline id and branch; the same news again writes nothing', () => {
  start();
  const r = hear({ status: 'running', pipelineId: 'abc12345', branch: 'worca/one' });
  assert.deepEqual(r, { changed: true, became: 'running', autoOn: false, gone: false });
  assert.deepEqual([task().run.status, task().run.pipelineId, task().run.branch], ['running', 'abc12345', 'worca/one']);
  const before = stamp();
  assert.deepEqual(hear({ status: 'running', pipelineId: 'abc12345', branch: 'worca/one' }), { changed: false, became: null, autoOn: false, gone: false });
  assert.equal(stamp(), before);
});

test('recordRunEvent never creates a file for an unknown card, and only the newest run matches', () => {
  assert.deepEqual(recordRunEvent(99, 'T-99-1', { runId: 'x' }, { status: 'done' }), { changed: false, became: null, autoOn: false, gone: true });
  assert.equal(recordRunEvent(8, 'T-8-9', { runId: 'x' }, { status: 'done' }).gone, true);
  assert.equal(existsSync(file()), false);
  start();
  start('T-8-1', { runId: 'run-2' });
  const before = stamp();
  assert.deepEqual(hear({ status: 'done' }), { changed: false, became: null, autoOn: false, gone: false });
  assert.equal(stamp(), before);
  assert.equal(task().done, undefined);
});

test('done marks the task once; error and stopped set endedAt', () => {
  start();
  assert.equal(hear({ status: 'done', at: '2026-12-04T11:00:00.000Z' }).became, 'done');
  assert.deepEqual(task().done, { how: 'run', by: 'Ivan', at: '2026-12-04T11:00:00.000Z' });
  assert.equal(task().run.endedAt, '2026-12-04T11:00:00.000Z');
  assert.deepEqual(card().events.at(-1), { at: card().events.at(-1).at, who: 'Ivan', what: 'T-8-1: run done' });
  assert.equal(hear({ status: 'done' }).changed, false);
  assert.equal(whats().filter((w) => w === 'T-8-1: run done').length, 1);
  for (const [status, what] of [['error', 'T-8-2: run failed'], ['stopped', 'T-8-2: run stopped']]) {
    start('T-8-2', { runId: status });
    hear({ status }, 'T-8-2', { runId: status });
    assert.ok(task('T-8-2').run.endedAt, status);
    assert.equal(task('T-8-2').done, undefined);
    assert.equal(whats().at(-1), what);
  }
});

test('a launch error on a paused run is ignored', () => {
  start();
  hear({ status: 'paused' });
  assert.equal(whats().at(-1), 'T-8-1: run paused');
  assert.equal(hear({ status: 'error', launchError: true }).changed, false);
  assert.equal(task().run.status, 'paused');
  hear({ status: 'running' });
  assert.equal(hear({ status: 'error', launchError: true }).became, 'error');
});

test('a run that pauses turns run in order off', () => {
  project();
  start();
  setAuto(8, { on: true, mode: 'dev', who: 'Ivan' });
  assert.equal(hear({ status: 'running' }).autoOn, true);
  assert.equal(hear({ status: 'paused' }).autoOn, false);
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff.why, 'T-8-1 did not finish.');
  assert.ok(card().autoOff.at);
  assert.equal(whats().at(-1), 'Tasks run in order: off (T-8-1 did not finish)');
});

test('a resumed run is matched by its pipeline id, takes the new run id and loses endedAt', () => {
  start();
  hear({ status: 'stopped', pipelineId: 'abc12345' });
  assert.ok(task().run.endedAt);
  hear({ status: 'running', runId: 'run-9' }, 'T-8-1', { runId: 'run-9', pipelineId: 'abc12345' });
  assert.equal(task().run.runId, 'run-9');
  assert.equal(task().run.endedAt, undefined);
});

test('markDone needs a note', () => {
  for (const note of [undefined, '', '   ', 5, 'x'.repeat(501)]) {
    untouched(() => markDone(8, 'T-8-1', { note, mode: 'dev', who: 'Ivan' }), 400, 'Say what was done and where (up to 500 characters).');
  }
  hand('T-8-1', 'x'.repeat(500));
  assert.deepEqual([task().done.how, task().done.by, task().done.note.length], ['hand', 'Ivan', 500]);
  assert.equal(whats().at(-1), 'T-8-1: done by hand');
});

test('markDone refuses the PO, a wrong stage, an unknown task and a task that is not open', () => {
  untouched(() => markDone(8, 'T-8-1', { note: 'x', mode: 'po' }), 403);
  untouched(() => markDone(9, 'T-9-1', { note: 'x', mode: 'dev' }), 409, 'Tasks are marked done in Build.');
  untouched(() => markDone(8, 'T-8-9', { note: 'x', mode: 'dev' }), 404);
  start();
  untouched(() => hand(), 409, 'T-8-1 is being built.');
  hear({ status: 'paused' });
  untouched(() => hand(), 409, 'T-8-1 is paused.');
  hear({ status: 'error' });
  hand();
  untouched(() => hand(), 409, 'T-8-1 is done.');
});

test('undo clears a task done by hand only', () => {
  const undo = (id) => markDone(8, id, { undo: true, mode: 'dev', who: 'Ivan' });
  untouched(() => undo('T-8-1'), 409, 'Only a task done by hand can be undone.');
  start('T-8-2');
  hear({ status: 'done' }, 'T-8-2');
  untouched(() => undo('T-8-2'), 409, 'Only a task done by hand can be undone.');
  hand();
  undo('T-8-1');
  assert.equal(task().done, undefined);
  assert.equal(whats().at(-1), 'T-8-1: not done after all');
});

test('setAuto: on and off, their refusals and their events', () => {
  const auto = (over) => setAuto(8, { on: true, mode: 'dev', who: 'Ivan', ...over });
  untouched(() => auto({ mode: 'po' }), 403);
  untouched(() => setAuto(9, { on: true, mode: 'dev' }), 409, 'Tasks run in order only in Build.');
  untouched(() => auto(), 409, 'Pick the project first.');
  const before = stamp();
  auto({ on: false });
  assert.equal(stamp(), before, 'off on a switch that is off writes nothing');
  project();
  auto({ actor: 'ivan@example.com' });
  assert.deepEqual([card().auto.by, card().auto.actor], ['Ivan', 'ivan@example.com']);
  assert.equal(whats().at(-1), 'Tasks run in order: on');
  auto({ on: false });
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff, undefined);
  assert.equal(whats().at(-1), 'Tasks run in order: off');
  auto();
  assert.equal(card().auto.actor, null);
  auto({ on: false, why: 'No task is left.' });
  assert.equal(card().autoOff.why, 'No task is left.');
  assert.equal(whats().at(-1), 'Tasks run in order: off (No task is left.)');
  auto();
  assert.equal(card().autoOff, undefined);
});

/** Card #8 with its first task done, then reopened and brought back to Plan. */
function inPlan(prepare) {
  edit((f) => { f.stage = 'plan'; prepare?.(f.tasks); });
}
const done = { how: 'hand', by: 'Ivan', at: '2026-12-01T00:00:00.000Z', note: 'x' };
const change = (body, id = 'T-8-1') => saveTask(8, id, { mode: 'dev', who: 'Ivan', ...body });

test('editing title, description or satisfies of a done task marks it suspect; size alone and an unchanged save do not', () => {
  for (const body of [{ title: 'New' }, { description: 'New' }, { satisfies: ['SWR-8-2'] }]) {
    inPlan((t) => { t[0].done = done; });
    change(body);
    assert.equal(task().suspect, true, JSON.stringify(body));
    assert.equal(taskState(task()), 'check');
  }
  inPlan((t) => { t[0].done = done; });
  change({ size: 'L' });
  change({ title: task().title, description: '', satisfies: [...task().satisfies] });
  assert.equal(task().suspect, undefined);
  inPlan();
  change({ title: 'New' });
  assert.equal(task().suspect, undefined, 'a task nothing was done for');
});

test('a task edited while its run works is to confirm when the run is done', () => {
  for (const status of ['running', 'paused']) {
    inPlan((t) => { t[0].run = RUN({ status }); });
    change({ description: 'Another text' });
    assert.equal(task().suspect, true, status);
    hear({ status: 'done' });
    assert.equal(taskState(task()), 'check', status);
  }
});

test('Still holds keeps it done; Build again clears done and suspect and keeps the runs', () => {
  inPlan((t) => { t[0].done = done; t[0].suspect = true; });
  change({ confirm: true });
  assert.equal(taskState(task()), 'done');
  inPlan((t) => { t[0].done = done; t[0].suspect = true; t[0].run = RUN({ status: 'done' }); t[0].runs = [RUN({ runId: 'run-0', status: 'error' })]; });
  change({ rebuild: true });
  assert.deepEqual([task().done, task().suspect, task().run], [undefined, undefined, undefined]);
  assert.deepEqual(task().runs.map((r) => r.runId), ['run-0', 'run-1']);
  assert.equal(taskState(task()), 'todo');
  assert.equal(whats().at(-1), 'T-8-1: to be built again');
  untouched(() => change({ rebuild: true }), 409, 'Only a done task can be built again.');
});

test('Build again on a task done by hand after a failed run reads to do, with the run in runs', () => {
  inPlan((t) => { t[0].done = done; t[0].run = RUN({ status: 'error' }); });
  change({ rebuild: true });
  assert.equal(taskState(task()), 'todo');
  assert.deepEqual(task().runs.map((r) => r.status), ['error']);
});

test('a task with a run is not removed', () => {
  inPlan((t) => { t[0].run = RUN({ status: 'error' }); t[1].runs = [RUN()]; });
  for (const id of ['T-8-1', 'T-8-2']) untouched(() => change({ remove: true }, id), 409, 'A task that has a run is not removed.');
});

test('a held card refuses done by hand, project, remove, rebuild, reopen and removing the sample', () => {
  edit((f) => { f.tasks[1].done = done; });
  const release = holdCard(8);
  try {
    const why = 'A start is in progress for this card.';
    untouched(() => hand(), 409, why);
    untouched(() => project(), 409, why);
    untouched(() => reopen(8, { mode: 'dev', why: 'x' }), 409, why);
    untouched(() => removeSample(), 409, why);
    assert.equal(refused(() => holdCard(8), 409, 'A start is already in progress for this card.').code, 'START_IN_PROGRESS');
    // The writes a start needs are not held, and another card is free.
    start();
    hear({ status: 'running' });
    setAuto(8, { on: false, mode: 'dev' });
    assert.equal(project({}, 9).n, 9);
    const data = JSON.parse(readFileSync(file(), 'utf8'));
    data.features.find((f) => f.n === 8).stage = 'plan';
    writeFileSync(file(), JSON.stringify(data));
    untouched(() => change({ remove: true }, 'T-8-2'), 409, why);
    untouched(() => change({ rebuild: true }, 'T-8-2'), 409, why);
  } finally { release(); }
  change({ rebuild: true }, 'T-8-2');
  resetSample();
});

test('finish-build is refused with its checks while a task is to do, passes when all are done and clears auto', () => {
  project();
  hand('T-8-1');
  const err = untouched(() => passGate(8, 'finish-build', { mode: 'dev', who: 'Ivan' }), 422);
  assert.deepEqual(err.checks.map((c) => [c.key, c.detail]), [['tasks-done', 'T-8-2 (to do)']]);
  hand('T-8-2');
  setAuto(8, { on: true, mode: 'dev', who: 'Ivan' });
  passGate(8, 'finish-build', { mode: 'dev', who: 'Ivan' });
  assert.equal(card().stage, 'verify');
  assert.equal(card().auto, undefined);
  assert.equal(whats().at(-1), 'Work is done');
});

/** Card #8 done and in Verify, reopened by the developer and agreed again up to the gate `create-tasks`. */
function roundTrip(between, from = 'verify') {
  edit((f) => { f.stage = from; for (const t of f.tasks) t.done = done; });
  reopen(8, { mode: 'dev', who: 'Ivan', why: 'A change' });
  between?.();
  passGate(8, 'agree-software', { mode: 'dev', who: 'Ivan' });
  return card();
}

test('landing: reopened from Verify with nothing changed returns to Verify', () => {
  const f = roundTrip();
  assert.equal(f.stage, 'verify');
  assert.equal(f.reopened, undefined);
});

test('landing: with a suspect task it stops in Plan', () => {
  const f = roundTrip(() => updateRequirement(8, 'SWR-8-1', { mode: 'dev', who: 'Ivan', criterion: 'A new criterion.' }));
  assert.equal(f.stage, 'plan');
});

test('landing: with a task to be built again it stops in Build', () => {
  roundTrip(() => updateRequirement(8, 'SWR-8-1', { mode: 'dev', who: 'Ivan', criterion: 'A new criterion.' }));
  change({ rebuild: true });
  passGate(8, 'create-tasks', { mode: 'dev', who: 'Ivan' });
  assert.equal(card().stage, 'build');
  hand();
  passGate(8, 'finish-build', { mode: 'dev', who: 'Ivan' });
  assert.equal(card().stage, 'verify');
});

test('landing: reopened from Build returns to Build', () => {
  assert.equal(roundTrip(null, 'build').stage, 'build');
});

test('reopen from Build turns auto off and leaves the run alone', () => {
  project();
  start();
  setAuto(8, { on: true, mode: 'dev', who: 'Ivan' });
  reopen(8, { mode: 'dev', who: 'Ivan', why: 'A change' });
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff.why, 'The card left Build.');
  assert.equal(whats().at(-1), 'Tasks run in order: off (The card left Build)');
  assert.equal(task().run.status, 'starting');
});

test('the seed: tasks past Build are done, the card in Build is not', () => {
  for (const n of [7, 6, 5]) assert.equal(checkBuild(card(n))[0].ok, true, `#${n}`);
  assert.equal(checkBuild(card(8))[0].ok, false);
  assert.deepEqual(card(7).tasks[0].done, { how: 'hand', by: 'Sample', at: '2026-12-01T08:00:00.000Z', note: 'Sample data' });
});

test('workIndex lists the newest run of every task', () => {
  assert.deepEqual(workIndex(), []);
  start();
  hear({ status: 'running', pipelineId: 'abc12345' });
  start('T-8-2', { runId: 'run-2' });
  assert.deepEqual(workIndex(), [
    { n: 8, taskId: 'T-8-1', runId: 'run-1', pipelineId: 'abc12345', status: 'running' },
    { n: 8, taskId: 'T-8-2', runId: 'run-2', pipelineId: null, status: 'starting' },
  ]);
});

// ---- Questions for the developer ----

test('addQuestion numbers Q-n-k, starts at 1 without seq.question, logs the event and refuses done', () => {
  const a = addQuestion(15, { text: 'Which format?', who: 'Maria (PO)' });
  assert.equal(a.question.id, 'Q-15-1');
  assert.equal(addQuestion(15, { text: 'Another?', who: 'Maria (PO)' }).question.id, 'Q-15-2');
  assert.equal(card(15).seq.question, 2);
  assert.equal(card(15).events.at(-1).what, 'Q-15-2 passed to the developer');
  assert.equal(card(15).questions[0].answer, null);
  assert.equal(addQuestion(10, { text: 'More?', who: 'Ann' }).question.id, 'Q-10-3');
  assert.equal(refused(() => addQuestion(5, { text: 'x' }), 409).code, 'FEATURE_DONE');
  refused(() => addQuestion(99, { text: 'x' }), 404);
  refused(() => addQuestion(15, { text: '  ' }), 400);
  refused(() => addQuestion(15, { text: 'x'.repeat(301) }), 400);
});

test('addQuestion refuses the 21st open question and writes nothing', () => {
  resetSample();
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  data.features.find((f) => f.n === 15).questions = Array.from({ length: 20 }, (_, i) => ({ id: `Q-15-${i + 1}`, text: 'q', about: null, by: 'x', at: null, answer: null }));
  writeFileSync(file(), JSON.stringify(data));
  const err = untouched(() => addQuestion(15, { text: 'one more' }), 409);
  assert.equal(err.code, 'QUESTIONS_FULL');
});

test('answerQuestion: refusals, the answer, a replacement, and the same text writes nothing', () => {
  resetSample();
  untouched(() => answerQuestion(10, 'Q-10-1', { text: 'CSV', mode: 'po' }), 403);
  untouched(() => answerQuestion(15, 'Q-15-1', { text: 'CSV', mode: 'dev' }), 409);
  untouched(() => answerQuestion(5, 'Q-5-1', { text: 'CSV', mode: 'dev' }), 409);
  untouched(() => answerQuestion(10, 'Q-10-1', { text: '  ', mode: 'dev' }), 400);
  untouched(() => answerQuestion(10, 'Q-10-1', { text: 'x'.repeat(2001), mode: 'dev' }), 400);
  untouched(() => answerQuestion(10, 'Q-10-9', { text: 'CSV', mode: 'dev' }), 404);
  answerQuestion(10, 'Q-10-1', { text: 'CSV', mode: 'dev', who: 'Ivan' });
  const q = card(10).questions[0];
  assert.deepEqual([q.answer.text, q.answer.by], ['CSV', 'Ivan']);
  assert.ok(q.answer.at);
  assert.equal(card(10).events.at(-1).what, 'Q-10-1 answered');
  const before = readFileSync(file(), 'utf8');
  answerQuestion(10, 'Q-10-1', { text: ' CSV ', mode: 'dev', who: 'Ivan' });
  assert.equal(readFileSync(file(), 'utf8'), before);
  answerQuestion(10, 'Q-10-1', { text: 'JSON', mode: 'dev', who: 'Ivan' });
  assert.equal(card(10).questions[0].answer.text, 'JSON');
});

test('a feature without questions reads as none, and open questions block no gate (N13)', () => {
  assert.deepEqual(questionsOf(card(15)), []);
  assert.equal(questionsOf(card(10)).length, 2);
  const open = { id: 'Q-x-1', text: 'q', about: null, by: 'x', at: null, answer: null };
  for (const f of listFeatures()) {
    for (const g of Object.keys(GATES)) assert.deepEqual(checkGate(g, f), checkGate(g, { ...f, questions: [open] }), `${f.n} ${g}`);
  }
  addQuestion(11, { text: 'Anything?', who: 'Ann' });
  passGate(11, 'pick-up', { mode: 'dev', who: 'Ivan' });
  assert.equal(card(11).stage, 'software');
});

const inBuild = (prepare) => edit((f) => { prepare?.(f.tasks, f); });

test('a task with no run is edited in Build', () => {
  inBuild();
  change({ title: 'Renamed', description: 'More' });
  assert.deepEqual([task().title, task().description], ['Renamed', 'More']);
});

test('a task that has started is not edited in Build: a run, earlier runs or done', () => {
  const marks = [(t) => { t.run = RUN({ status: 'error' }); }, (t) => { t.runs = [RUN()]; }, (t) => { t.done = done; }];
  for (const mark of marks) {
    inBuild((t) => mark(t[0]));
    untouched(() => change({ title: 'Renamed' }), 409, 'T-8-1 has started: a task is edited before its work starts.');
  }
  inBuild((t) => { t[0].run = RUN({ status: 'error' }); });
  change({ title: 'Renamed' }, 'T-8-2');
  assert.equal(task('T-8-2').title, 'Renamed', 'the twin without a run passes');
});

test('a Build edit may not leave a task satisfying nothing or a software requirement with no task', () => {
  inBuild();
  untouched(() => change({ satisfies: [] }), 409, 'A task has to satisfy a software requirement.');
  untouched(() => change({ satisfies: ['SWR-8-2'] }), 409, 'Every software requirement needs a task: SWR-8-1 would have none.');
  inBuild((t) => { t[1].satisfies = ['SWR-8-1', 'SWR-8-2']; });
  change({ satisfies: ['SWR-8-2'] });
  assert.deepEqual(task().satisfies, ['SWR-8-2']);
});

test('a Build edit while the card is held is refused; the release lets it pass', () => {
  inBuild();
  const release = holdCard(8);
  try { untouched(() => change({ title: 'Renamed' }), 409, 'A start is in progress for this card.'); } finally { release(); }
  change({ title: 'Renamed' });
  assert.equal(task().title, 'Renamed');
});

test('adding and removing a task stay closed in Build', () => {
  inBuild();
  untouched(() => saveTask(8, null, { mode: 'dev', who: 'Ivan', title: 'New', satisfies: ['SWR-8-1'] }), 409, 'Tasks are written by the developer while the card is in Plan');
  untouched(() => change({ remove: true }), 409, 'Tasks are written by the developer while the card is in Plan');
});

// ---- the sample cards ----
const SAMPLES = seedFeatures().map((f) => f.n);
const numbers = () => listFeatures().map((f) => f.n);

test('SAMPLE_CARDS names exactly the cards of the seed, and a new card never gets one of its numbers', () => {
  assert.deepEqual([...SAMPLE_CARDS].sort((a, b) => a - b), [...SAMPLES].sort((a, b) => a - b));
  resetSample();
  removeSample();
  assert.equal(createFeature({ title: 'Mine', who: 'Maria' }).n, 16);
});

test('removing the sample keeps the cards people added, with their content and the next number', () => {
  resetSample();
  createFeature({ title: 'Mine', need: 'My need', who: 'Maria' });
  createFeature({ title: 'Mine too', who: 'Maria' });
  const own = listFeatures().filter((f) => f.n >= 16);
  removeSample();
  assert.deepEqual(listFeatures(), own);
  removeSample();   // nothing left to take: the board stays
  assert.deepEqual(listFeatures(), own);
  assert.equal(createFeature({ title: 'Third', who: 'Maria' }).n, 18);
});

test('a board without any card stays empty: the sample does not come back by itself', () => {
  resetSample();
  removeSample();
  assert.deepEqual(listFeatures(), []);
});

test('adding the sample puts back what is missing as new, and changes no card that is there', () => {
  resetSample();
  edit((f) => { f.title = 'Changed sample'; });
  const own = createFeature({ title: 'Mine', who: 'Maria' });
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  data.features = data.features.filter((f) => f.n === 8 || f.n === own.n);
  writeFileSync(file(), JSON.stringify(data));
  addSample();
  assert.deepEqual([...numbers()].sort((a, b) => a - b), [...SAMPLES, 16].sort((a, b) => a - b));
  assert.equal(listFeatures().find((f) => f.n === 8).title, 'Changed sample');
  assert.deepEqual(listFeatures().find((f) => f.n === 16), own);
  assert.equal(createFeature({ title: 'Next', who: 'Maria' }).n, 17);
});

test('a start on a card of your own does not stop the sample from going', () => {
  resetSample();
  const own = createFeature({ title: 'Mine', who: 'Maria' });
  const release = holdCard(own.n);
  try { removeSample(); } finally { release(); }
  assert.deepEqual(numbers(), [own.n]);
});
