// Refinery: a task's state, the "Work is done" checks and the page's words about work (src/shared/refinery).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GATES, TASK_STATES, projectLockedByRuns, taskEditable, taskState, taskStateLabel, untaskedBy } from '../src/shared/refinery/model.mjs';
import { checkBuild, checkGate, summarize } from '../src/shared/refinery/checks.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { autoLine, cardChips, earlierNotDone, liveTask, nextTask, runLine, sourceOf } from '../src/shared/refinery/progress.mjs';

const run = (status, over = {}) => ({ runId: 'abcdef0123456789', status, workflowId: 'wf_auto', ...over });
const done = (how = 'run', over = {}) => ({ how, by: 'Ann', at: '2026-12-01T00:00:00.000Z', ...over });
const task = (id, over = {}) => ({ id, title: `Task ${id}`, description: '', size: 'M', satisfies: ['SWR-16-1'], ...over });
const feature = (tasks, over = {}) => ({ n: 16, title: 'F', stage: 'build', requirements: [{ id: 'SWR-16-1', level: 'software', status: 'agreed', derivesFrom: [] }], tasks, events: [], ...over });

test('a task with no run and no done is to do', () => {
  const t = task('T-16-1');
  assert.equal(taskState(t), 'todo');
  const f = feature([t]);
  assert.deepEqual(summarize(f).work, { done: 0, check: 0, working: 0, held: 0, failed: 0, todo: 1 });
  assert.equal(checkBuild(f)[0].ok, false);
});

test('every state of a task, first match wins', () => {
  assert.deepEqual([...TASK_STATES], ['done', 'check', 'working', 'held', 'failed', 'todo']);
  assert.equal(taskState({ done: done(), run: run('error') }), 'done');
  assert.equal(taskState({ done: done(), suspect: true, run: run('running') }), 'check');
  for (const s of ['paused', 'interrupted']) assert.equal(taskState({ run: run(s) }), 'held', s);
  for (const s of ['error', 'stopped']) assert.equal(taskState({ run: run(s) }), 'failed', s);
  assert.equal(taskState({ run: run('done') }), 'todo', 'a finished run on a task set to be built again');
  for (const s of ['starting', 'running', 'pausing', 'something-new']) assert.equal(taskState({ run: run(s) }), 'working', s);
  assert.equal(taskState({ suspect: true }), 'todo');
});

test('labels per mode, Failed against Stopped', () => {
  const cases = [
    [{ done: done() }, 'Done', 'Done'],
    [{ done: done(), suspect: true }, 'Done, to confirm', 'Being checked'],
    [{ run: run('running') }, 'Being built', 'Being built'],
    [{ run: run('interrupted') }, 'Paused', 'Waiting for the developer'],
    [{ run: run('error') }, 'Failed', 'Did not finish'],
    [{ run: run('stopped') }, 'Stopped', 'Did not finish'],
    [{}, 'To do', 'To do'],
  ];
  for (const [t, dev, po] of cases) assert.deepEqual([taskStateLabel(t, 'dev'), taskStateLabel(t, 'po')], [dev, po]);
});

test('checkBuild: no tasks, one not done, all done, an uncovered software requirement', () => {
  const none = checkBuild(feature([]));
  assert.deepEqual(none.map((c) => [c.key, c.label, c.ok]), [['tasks-done', 'Every task is done', false], ['covered', 'Every software requirement is covered', false]]);
  const open = checkBuild(feature([task('T-16-1', { done: done() }), task('T-16-2'), task('T-16-3', { run: run('running') })]));
  assert.equal(open[0].ok, false);
  assert.equal(open[0].detail, 'T-16-2 (to do), T-16-3 (being built)');
  assert.equal(open[1].ok, true);
  const all = checkBuild(feature([task('T-16-1', { done: done() })]));
  assert.deepEqual(all.map((c) => c.ok), [true, true]);
  const bare = checkBuild(feature([task('T-16-1', { done: done(), satisfies: [] })]));
  assert.deepEqual([bare[1].ok, bare[1].detail], [false, 'No task for: SWR-16-1.']);
});

test('the finish-build gate', () => {
  assert.deepEqual(GATES['finish-build'], { label: 'Work is done', mode: 'dev', from: ['build'], to: 'verify' });
  const f = feature([task('T-16-1')]);
  assert.deepEqual(checkGate('finish-build', f), checkBuild(f));
});

test('summarize counts the tasks by state', () => {
  const f = feature([task('a', { done: done() }), task('b', { done: done(), suspect: true }), task('c', { run: run('running') }),
    task('d', { run: run('paused') }), task('e', { run: run('stopped') }), task('f'), task('g')]);
  assert.deepEqual(summarize(f).work, { done: 1, check: 1, working: 1, held: 1, failed: 1, todo: 2 });
  assert.equal(summarize(f).tasks, 7);
});

test('sourceOf: the nearest earlier task done by a run, else the start branch, else nothing', () => {
  const first = task('T-16-1', { done: done('run'), run: run('done', { branch: 'worca/one' }) });
  const byHand = task('T-16-2', { done: done('hand'), run: run('error', { branch: 'worca/broken' }) });
  const noBranch = task('T-16-3', { done: done('run'), run: run('done') });
  const f = feature([first, byHand, noBranch, task('T-16-4')], { startBranch: 'main' });
  assert.deepEqual(sourceOf(f, 'T-16-4'), { sourceBranch: 'worca/one', startsFrom: 'the work of T-16-1', from: first });
  assert.deepEqual(sourceOf(f, 'T-16-1'), { sourceBranch: 'main', startsFrom: 'branch main', from: null });
  assert.deepEqual(sourceOf(feature([task('T-16-1')]), 'T-16-1'), { sourceBranch: null, startsFrom: "the project's current branch", from: null });
  const suspect = feature([{ ...first, suspect: true }, task('T-16-2')]);
  assert.equal(sourceOf(suspect, 'T-16-2').from, null, 'a done task to confirm is not built on');
});

test('nextTask: the first to do, blocked by a failed or a held task before it, none left', () => {
  const todo = task('T-16-2');
  assert.deepEqual(nextTask(feature([task('T-16-1', { done: done() }), todo])), { task: todo, blockedBy: null });
  for (const status of ['error', 'paused']) {
    const bad = task('T-16-1', { run: run(status) });
    assert.deepEqual(nextTask(feature([bad, todo])), { task: todo, blockedBy: bad }, status);
  }
  const later = task('T-16-2', { run: run('error') });
  assert.equal(nextTask(feature([task('T-16-1'), later])).blockedBy, null, 'only a task before it blocks');
  assert.deepEqual(nextTask(feature([task('T-16-1', { done: done() })])), { task: null, blockedBy: null });
  assert.equal(liveTask(feature([task('T-16-1'), task('T-16-2', { run: run('paused') })])).id, 'T-16-2');
  assert.equal(liveTask(feature([task('T-16-1', { run: run('error') })])), null);
  assert.deepEqual(earlierNotDone(feature([task('a', { done: done() }), task('b'), task('c'), task('d')]), 'c'), ['b']);
});

test('card chips per mode', () => {
  const texts = (f, mode) => cardChips(f, mode).map((c) => c.text);
  const working = feature([task('a', { done: done() }), task('b', { run: run('running'), live: { waiting: true } }), task('c', { run: run('error') })], { auto: { by: 'Ann' } });
  assert.deepEqual(texts(working, 'dev'), ['1 of 3 done', 'Being built', 'Waiting for you', 'Failed', 'In order']);
  assert.deepEqual(texts(working, 'po'), ['1 of 3 done', 'Being built', 'Did not finish', 'In order']);
  const held = feature([task('a', { run: run('paused') })]);
  assert.deepEqual(texts(held, 'dev'), ['0 of 1 done', 'Paused']);
  assert.deepEqual(texts(held, 'po'), ['0 of 1 done', 'Waiting for the developer']);
  assert.deepEqual(texts(feature([task('b', { run: run('running') })]), 'dev'), ['0 of 1 done', 'Being built']);
  assert.deepEqual(cardChips(feature([task('a', { done: done() })]), 'dev')[0], { text: '1 of 1 done', tone: 'ok' });
  for (const stage of ['plan', 'done']) assert.deepEqual(cardChips(feature([task('a')], { stage }), 'dev'), [], stage);
  assert.deepEqual(cardChips(feature([task('a')], { stage: 'verify' }), 'dev'), [{ text: '0 of 1 verified', tone: '' }]);
  assert.deepEqual(cardChips({ ...feature([task('a')], { stage: 'verify' }), requirements: [] }, 'dev'), []);
  assert.deepEqual(cardChips(feature([]), 'dev'), []);
});

test('runLine leaves out what is unknown', () => {
  const t = { run: run('running', { branch: 'worca/x' }), live: { costUsd: 1.5 } };
  assert.deepEqual(runLine(t, { workflowName: 'Auto' }), ['Run abcdef01', 'Auto', '$1.50', 'branch worca/x']);
  assert.deepEqual(runLine({ run: run('running') }, {}), ['Run abcdef01', 'wf_auto']);
  assert.deepEqual(runLine({ run: run('running'), live: { costUsd: null } }, {}), ['Run abcdef01', 'wf_auto']);
  assert.deepEqual(runLine({}, {}), []);
  assert.deepEqual(runLine({ run: run('running', { runId: undefined }) }, {}), ['wf_auto']);
});

test('autoLine in its cases', () => {
  const d = task('T-16-2', { done: done() });
  const w = task('T-16-3', { run: run('running') });
  const t = task('T-16-4');
  const on = { auto: { by: 'Ann' } };
  assert.equal(autoLine(feature([d, w, t], on)), 'T-16-4 starts when T-16-3 is done.');
  assert.equal(autoLine(feature([d, w], on)), 'T-16-3 is the last task.');
  assert.equal(autoLine(feature([d, t], on)), 'T-16-4 starts as soon as the finished run has saved its work.');
  assert.equal(autoLine(feature([d], on)), '');
  assert.equal(autoLine(feature([d, t], { autoOff: { why: 'T-16-3 did not finish.' } })), 'Turned off: T-16-3 did not finish.');
  assert.equal(autoLine(feature([d, t])), '');
});

test('cardChips adds the open-questions chip last, in Developer mode from Ready to Validate', () => {
  const open = (id) => ({ id, text: 'q', about: null, by: 'x', at: null, answer: null });
  const f = (stage, k, over = {}) => ({ ...seedFeatures().find((x) => x.n === 10), stage, questions: Array.from({ length: k }, (_, i) => open(`Q-10-${i + 1}`)), ...over });
  assert.deepEqual(cardChips(f('software', 1), 'dev'), [{ text: '1 question', tone: '' }]);
  assert.deepEqual(cardChips(f('software', 2), 'dev'), [{ text: '2 questions', tone: '' }]);
  assert.deepEqual(cardChips(f('software', 1), 'po'), []);
  assert.deepEqual(cardChips(f('need', 1), 'dev'), []);
  assert.deepEqual(cardChips(f('done', 1), 'dev'), []);
  assert.deepEqual(cardChips(f('software', 0, { questions: [{ ...open('Q-10-1'), answer: { text: 'a', by: 'b', at: null } }] }), 'dev'), []);
  const build = seedFeatures().find((x) => x.n === 8);
  const chips = cardChips({ ...build, questions: [open('Q-8-1')] }, 'dev');
  assert.equal(chips[0].text.endsWith('done'), true);
  assert.deepEqual(chips.at(-1), { text: '1 question', tone: '' });
});

test('taskEditable: the developer, in Plan any task, in Build a task with no run, no earlier runs and not done', () => {
  assert.equal(taskEditable('dev', 'plan', task('T-1', { done: done() })), true);
  assert.equal(taskEditable('dev', 'build', task('T-1')), true);
  assert.equal(taskEditable('dev', 'build', task('T-1', { run: run('error') })), false);
  assert.equal(taskEditable('dev', 'build', task('T-1', { runs: [run('error')] })), false);
  assert.equal(taskEditable('dev', 'build', task('T-1', { done: done() })), false);
  assert.equal(taskEditable('po', 'build', task('T-1')), false);
  assert.equal(taskEditable('po', 'plan', task('T-1')), false);
  for (const stage of ['need', 'stakeholder', 'ready', 'software', 'verify', 'done']) assert.equal(taskEditable('dev', stage, task('T-1')), false, stage);
});

test('untaskedBy: live software requirements that had a task and have none now', () => {
  const reqs = [
    { id: 'SWR-1', level: 'software', status: 'agreed' }, { id: 'SWR-2', level: 'software', status: 'agreed' },
    { id: 'SWR-3', level: 'software', status: 'dropped' }, { id: 'SWR-4', level: 'software', status: 'agreed' }, { id: 'STR-1', level: 'stakeholder', status: 'agreed' },
  ];
  const t = (id, ...satisfies) => ({ id, satisfies });
  const before = [t('A', 'SWR-1'), t('B', 'SWR-2', 'SWR-3')];
  assert.deepEqual(untaskedBy(reqs, before, [t('A', 'SWR-1')]), ['SWR-2']);
  assert.deepEqual(untaskedBy(reqs, before, [t('A', 'SWR-1'), t('B', 'SWR-2')]), []);
  assert.deepEqual(untaskedBy(reqs, before, []), ['SWR-1', 'SWR-2']);
  assert.deepEqual(untaskedBy(reqs, [t('A', 'SWR-1')], [t('A', 'SWR-1')]), [], 'SWR-4 had no task before');
});

test('projectLockedByRuns: stopped and error runs leave the project free; anything else locks it', () => {
  assert.equal(projectLockedByRuns(feature([])), false);
  assert.equal(projectLockedByRuns(feature([task('T-16-1')])), false);
  assert.equal(projectLockedByRuns({}), false);
  const quiet = [task('T-16-1', { run: run('stopped') }), task('T-16-2', { runs: [run('error'), run('stopped')] })];
  assert.equal(projectLockedByRuns(feature(quiet)), false);
  for (const status of ['starting', 'running', 'pausing', 'paused', 'interrupted', 'done', 'weird', undefined]) {
    assert.equal(projectLockedByRuns(feature([...quiet, task('T-16-3', { run: run(status) })])), true, `run ${status}`);
    assert.equal(projectLockedByRuns(feature([...quiet, task('T-16-3', { run: run('stopped'), runs: [run('error'), run(status)] })])), true, `runs ${status}`);
  }
});

test('projectLockedByRuns: a task done by a run locks even without a run record', () => {
  assert.equal(projectLockedByRuns(feature([task('T-16-1', { done: done('run') })])), true);
  assert.equal(projectLockedByRuns(feature([task('T-16-1', { done: done('hand'), run: run('stopped') })])), false);
});

test('sourceOf only feeds from a task whose run locks the project', () => {
  const second = task('T-16-2');
  const fed = feature([task('T-16-1', { done: done('run'), run: run('done', { branch: 'worca/one' }) }), second]);
  assert.equal(sourceOf(fed, 'T-16-2').from.id, 'T-16-1');
  assert.equal(projectLockedByRuns(fed), true);
  const stopped = feature([task('T-16-1', { run: run('stopped', { branch: 'worca/one' }) }), second]);
  assert.equal(sourceOf(stopped, 'T-16-2').from, null);
  assert.equal(projectLockedByRuns(stopped), false);
});
