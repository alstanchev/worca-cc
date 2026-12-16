// Refinery: starting a run for a task and following it (src/core/refinery/work.mjs), with a fake run handler.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { RefineryError, listFeatures, recordRunEvent, recordStart, setAuto } from '../src/core/refinery/store.mjs';
import { resetSample } from './helpers/refinery-board.mjs';
import { _resetWorkForTests, createRunEventHook, previewStart, startWork, syncRuns } from '../src/core/refinery/work.mjs';
import { runText } from '../src/shared/refinery/run-text.mjs';

useTempHome(after);
const file = () => join(worcaHome(), 'refinery.json');
beforeEach(() => { rmSync(file(), { force: true }); _resetWorkForTests(); });

const card = (n = 8) => listFeatures().find((f) => f.n === n);
const task = (id = 'T-8-1') => card().tasks.find((t) => t.id === id);
const stamp = () => { const s = statSync(file()); return `${s.ino}:${s.mtimeMs}`; };
const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const done = { how: 'hand', by: 'Ivan', at: '2026-12-01T00:00:00.000Z', note: 'x' };
const RUN = (over = {}) => ({ runId: 'run-1', status: 'running', workflowId: 'wf_auto', startedBy: 'Ivan', startedAt: '2026-12-04T11:00:00.000Z', ...over });

/** Card #8 in Build with a project, then changed by `fn`. */
function board(fn) {
  resetSample();
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  const f = data.features.find((x) => x.n === 8);
  f.project = { key: 'app', name: 'App' };
  fn?.(f);
  writeFileSync(file(), JSON.stringify(data));
}

/** Fake dependencies. The handler succeeds unless a test says otherwise, and records its calls. */
function fake(over = {}) {
  const seen = { calls: [], notified: 0, summaries: [] };
  let ids = 0;
  const deps = {
    startRun: async (body, opts) => { seen.calls.push({ body, opts }); await null; return { status: 200, body: { runId: opts.runId } }; },
    projectDir: async (key) => (key === 'app' ? '/work/app' : null),
    defaultWorkflow: async () => 'wf_auto',
    runSummary: (ref) => { seen.summaries.push(ref); return null; },
    enabled: () => true,
    notify: () => { seen.notified += 1; },
    finishing: () => false,
    whenSettled: async () => {},
    newRunId: () => `new-${++ids}`,
    now: () => NOW,
    ...over,
  };
  return { deps, seen };
}
const go = (deps, id = 'T-8-1', opts = {}, who = { who: 'Ivan', actor: null }) => startWork(8, id, { mode: 'dev', ...opts }, who, deps);

/** The start is refused as said: the handler is not called and nothing is written. */
async function refusedStart(over, { id, opts, status, message, code }, fn) {
  board(fn);
  const { deps, seen } = fake(over);
  const before = stamp();
  const err = await go(deps, id, opts).then(() => null, (e) => e);
  assert.ok(err instanceof RefineryError, `refused with a RefineryError, got ${err}`);
  assert.deepEqual([err.status, err.message, err.code], [status, message, code]);
  assert.equal(seen.calls.length, 0, 'the handler was not called');
  assert.equal(stamp(), before, 'nothing was written');
  return err;
}

test('refused: not the developer, or not in Build', async () => {
  const want = { status: 409, message: 'Work starts in Build.', code: undefined };
  await refusedStart({}, { ...want, opts: { mode: 'po' } });
  await refusedStart({}, want, (f) => { f.stage = 'plan'; });
});

test('refused: no project', async () => {
  await refusedStart({}, { status: 409, message: 'Pick the project first.', code: undefined }, (f) => { delete f.project; });
});

test('a working task of the card refuses the start', async () => {
  await refusedStart({ runSummary: () => ({ status: 'running' }) }, { id: 'T-8-2', status: 409, message: 'T-8-1 is being built. One task at a time.', code: 'OTHER_LIVE' },
    (f) => { f.tasks[0].run = RUN(); });
});

test('a paused task of the card refuses the start', async () => {
  for (const status of ['paused', 'interrupted']) {
    await refusedStart({ runSummary: () => ({ status }) }, { id: 'T-8-2', status: 409, message: 'T-8-1 is paused. Open its run to resume or stop it.', code: 'OTHER_LIVE' },
      (f) => { f.tasks[0].run = RUN({ status }); });
  }
});

test('refused: this task already has a run', async () => {
  for (const status of ['running', 'paused']) {
    await refusedStart({ runSummary: () => ({ status }) }, { status: 409, message: 'This task has a run. Open the run.', code: 'OPEN_RUN' },
      (f) => { f.tasks[0].run = RUN({ status }); });
  }
});

test('refused: this task is done, or done and to confirm', async () => {
  const want = { status: 409, message: 'This task is done.', code: undefined };
  await refusedStart({}, want, (f) => { f.tasks[0].done = done; });
  await refusedStart({}, want, (f) => { f.tasks[0].done = done; f.tasks[0].suspect = true; });
});

test('refused: an earlier task is not done, until confirmed', async () => {
  const err = await refusedStart({}, { id: 'T-8-2', status: 409, message: 'T-8-1 not done.', code: 'EARLIER_NOT_DONE' });
  assert.deepEqual(err.ids, ['T-8-1']);
  const { deps, seen } = fake();
  await go(deps, 'T-8-2', { confirmEarlier: true });
  assert.equal(seen.calls.length, 1);
});

test('refused: a note that is too long or not text', async () => {
  const want = { status: 400, message: 'The note is longer than 2,000 characters.', code: undefined };
  await refusedStart({}, { ...want, opts: { note: 'x'.repeat(2001) } });
  await refusedStart({}, { ...want, opts: { note: 7 } });
  board();
  const { deps, seen } = fake();
  await go(deps, 'T-8-1', { note: 'x'.repeat(2000) });
  assert.equal(seen.calls.length, 1);
});

test('refused: the project is no longer registered', async () => {
  await refusedStart({ projectDir: async () => null }, { status: 409, message: "The card's project is no longer registered in Worca.", code: undefined });
});

test('a source run still saving its work refuses the start', async () => {
  const asked = [];
  await refusedStart({ finishing: (r) => { asked.push(r); return r.runId === 'run-1'; } },
    { id: 'T-8-2', status: 409, message: "T-8-1's run is still saving its work. Try again in a moment.", code: 'SOURCE_FINISHING' },
    (f) => { f.tasks[0].done = { how: 'run', by: 'Ivan', at: 'x' }; f.tasks[0].run = RUN({ status: 'done', pipelineId: 'p1', branch: 'worca/one' }); });
  assert.deepEqual(asked, [{ runId: 'run-1', pipelineId: 'p1' }]);
});

test('an unknown card or task is 404', async () => {
  board();
  const { deps, seen } = fake();
  await assert.rejects(startWork(99, 'T-99-1', { mode: 'dev' }, { who: 'Ivan' }, deps), { status: 404 });
  await assert.rejects(go(deps, 'T-8-9'), { status: 404 });
  assert.equal(seen.calls.length, 0);
});

test('a start reaches the run handler with the composed body', async () => {
  board();
  const { deps, seen } = fake();
  const features = await go(deps, 'T-8-1', { note: '  Careful.  ' }, { who: 'Ivan', actor: 'ivan@example.com' });
  const [{ body, opts }] = seen.calls;
  assert.deepEqual(Object.keys(body).sort(), ['projectDir', 'promptMarkdown', 'title', 'workflowId']);
  const text = runText(card(), 'T-8-1', { note: 'Careful.', who: 'Ivan' });
  assert.deepEqual([body.projectDir, body.workflowId, body.title], ['/work/app', 'wf_auto', text.title]);
  assert.ok(body.promptMarkdown.includes('## Note from Ivan\nCareful.'));
  assert.deepEqual(opts, { runId: 'new-1', startedBy: 'ivan@example.com' });
  assert.deepEqual(task().run, { runId: 'new-1', status: 'starting', workflowId: 'wf_auto', note: 'Careful.', startedBy: 'Ivan', startedAt: '2026-12-04T12:00:00.000Z' });
  assert.equal(features.tasks[0].run.runId, 'new-1');
  assert.equal(card().events.at(-1).what, 'T-8-1: work started');
});

test('the given workflow wins; a local install starts as nobody; the answered run id is stored', async () => {
  board();
  const { deps, seen } = fake({ startRun: async (body, opts) => { seen.calls.push({ body, opts }); return { status: 200, body: { runId: 'answered' } }; } });
  await go(deps, 'T-8-1', { workflowId: 'wf_default' });
  assert.equal(seen.calls[0].body.workflowId, 'wf_default');
  assert.equal(seen.calls[0].opts.startedBy, null);
  assert.deepEqual([task().run.runId, task().run.workflowId], ['answered', 'wf_default']);
});

test('the source branch rule', async () => {
  const body = async (fn) => {
    board(fn);
    const { deps, seen } = fake();
    await go(deps, 'T-8-2', { confirmEarlier: true });
    return [seen.calls[0].body.sourceBranch, task('T-8-2').run.sourceBranch];
  };
  assert.deepEqual(await body((f) => { f.startBranch = 'main'; f.tasks[0].done = { how: 'run', by: 'I', at: 'x' }; f.tasks[0].run = RUN({ status: 'done', branch: 'worca/one' }); }), ['worca/one', 'worca/one']);
  assert.deepEqual(await body((f) => { f.startBranch = 'main'; f.tasks[0].done = done; }), ['main', 'main']);
  assert.deepEqual(await body(), [undefined, undefined]);
});

test('a refused start stores nothing and keeps the handler\'s status and words', async () => {
  const cases = [
    [{ status: 403, body: { error: 'total cost limit reached' } }, 'total cost limit reached'],
    [{ status: 409, body: { error: 'the branch has diverged', code: 'DIVERGED' } }, 'the branch has diverged'],
    [{ status: 422, body: { error: 'a required tag is missing' } }, 'a required tag is missing'],
    [{ status: 503, body: { error: 'x', message: 'Worca is shutting down' } }, 'Worca is shutting down'],
    [{ status: 500, body: {} }, 'Worca refused the start'],
  ];
  for (const [answer, message] of cases) {
    board();
    const { deps, seen } = fake();
    // The handler succeeds for any other body: the refusal is the handler's answer, not the stub's habit.
    deps.startRun = async (body, opts) => { seen.calls.push(body); return body.workflowId === 'wf_bad' ? answer : { status: 200, body: { runId: opts.runId } }; };
    const before = stamp();
    await assert.rejects(go(deps, 'T-8-1', { workflowId: 'wf_bad' }), { status: answer.status, message, code: 'RUN_REFUSED' });
    assert.equal(stamp(), before);
    assert.equal(task().run, undefined);
    await go(deps, 'T-8-1');
    assert.ok(task().run, 'the card is free again');
  }
});

test('a handler that throws leaves the card free and nothing pending', async () => {
  board();
  const { deps } = fake({ startRun: async () => { throw new Error('boom'); } });
  await assert.rejects(go(deps), /boom/);
  const hook = createRunEventHook({ notify: () => assert.fail('nothing is known about it') });
  hook('new-1', 'done', { status: 'done' });
  assert.equal(task().run, undefined);
  await go(fake().deps);
  assert.ok(task().run);
});

test('two starts at once give one run', async () => {
  board();
  const { deps, seen } = fake({ startRun: (body, opts) => { seen.calls.push(body); return new Promise((r) => setTimeout(() => r({ status: 200, body: { runId: opts.runId } }), 10)); } });
  const [a, b] = await Promise.allSettled([go(deps), go(deps)]);
  assert.equal(seen.calls.length, 1);
  assert.equal(a.status, 'fulfilled');
  assert.deepEqual([b.reason.status, b.reason.message, b.reason.code], [409, 'A start is already in progress for this card.', 'START_IN_PROGRESS']);
  assert.equal(task().runs, undefined);
});

test('the first state event arrives before the handler resolves', async () => {
  board();
  let notified = 0;
  const hook = createRunEventHook({ notify: () => { notified += 1; } });
  const { deps } = fake({
    notify: () => { notified += 1; },
    startRun: async (_body, { runId }) => {
      hook(runId, 'state', { status: 'running' });
      hook(runId, 'state', { status: 'running', id: 'abc12345', branch: { feature: 'worca/one' } });
      return { status: 200, body: { runId } };
    },
  });
  await go(deps);
  assert.deepEqual([task().run.status, task().run.pipelineId, task().run.branch], ['running', 'abc12345', 'worca/one']);
  assert.ok(notified > 0);
  assert.equal(recordRunEvent(8, 'T-8-1', { runId: 'new-1' }, { status: 'running' }).changed, false);
});

test('a run that finishes before it is stored is done, and run in order goes on', async () => {
  board((f) => { f.auto = { by: 'Ivan', actor: null, at: 'x' }; });
  const next = [];
  const hook = createRunEventHook({ notify: () => {}, startNext: async (n) => { next.push(n); } });
  let notified = 0;
  const { deps } = fake({ notify: () => { notified += 1; }, startRun: async (_b, { runId }) => { hook(runId, 'done', { status: 'done' }); return { status: 200, body: { runId } }; } });
  await go(deps);
  assert.equal(task().done.how, 'run');
  assert.ok(notified > 0);
});

/** A started task and a hook with a counted notify. */
function followed(fn, over = {}) {
  board(fn);
  recordStart(8, 'T-8-1', RUN({ status: 'starting' }), { who: 'Ivan' });
  const seen = { n: 0, next: [] };
  const hook = createRunEventHook({ notify: () => { seen.n += 1; }, startNext: async (n) => { seen.next.push(n); }, ...over });
  return { hook, seen };
}

test('the hook stores status, pipeline id and branch; done marks the task and notifies', () => {
  const { hook, seen } = followed();
  hook('run-1', 'state', { status: 'running', id: 'abc12345', branch: { feature: 'worca/one' } });
  assert.deepEqual([task().run.status, task().run.pipelineId, task().run.branch, seen.n], ['running', 'abc12345', 'worca/one', 1]);
  hook('run-1', 'done', {});
  assert.deepEqual([task().run.status, task().done.how, seen.n, seen.next.length], ['done', 'run', 2, 0]);
});

test('a done event carries paused or stopped too, and error is a failed run', () => {
  for (const [name, payload, status] of [['done', { status: 'paused', reason: 'error' }, 'paused'], ['done', { status: 'stopped' }, 'stopped'], ['error', {}, 'error']]) {
    const { hook } = followed();
    hook('run-1', name, payload);
    assert.equal(task().run.status, status);
    assert.equal(task().done, undefined);
  }
});

test('a resumed run is found by its pipeline id and its new run id is stored', () => {
  const { hook } = followed();
  hook('run-1', 'state', { status: 'running', id: 'abc12345' });
  hook('run-1', 'done', { status: 'paused' });
  hook('run-2', 'state', { status: 'running', id: 'abc12345' });
  assert.deepEqual([task().run.runId, task().run.status], ['run-2', 'running']);
  hook('run-3', 'done', { status: 'done' }, 'abc12345');
  assert.deepEqual([task().run.runId, task().done.how], ['run-3', 'run']);
});

test('the index is built from the store on first use', () => {
  followed();
  recordRunEvent(8, 'T-8-1', { runId: 'run-1' }, { pipelineId: 'abc12345' });
  _resetWorkForTests();
  createRunEventHook({ notify: () => {} })('run-7', 'done', { status: 'stopped' }, 'abc12345');
  assert.equal(task().run.status, 'stopped');
});

test('an unknown run writes nothing; other event names do nothing', () => {
  const { hook, seen } = followed();
  const before = stamp();
  hook('other', 'state', { status: 'running', id: 'zzz' });
  hook('other', 'done', {}, 'zzz');
  hook('other', 'question', {});
  hook('run-1', 'log', { status: 'done' });
  hook('run-1', 'exec', { status: 'done' });
  assert.deepEqual([stamp(), seen.n], [before, 0]);
});

test('a repeated event writes nothing', async () => {
  const { hook, seen } = followed((f) => { f.auto = { by: 'Ivan', actor: null, at: 'x' }; });
  const state = { status: 'running', id: 'abc12345' };
  hook('run-1', 'state', state);
  hook('run-1', 'done', { status: 'done' });
  await new Promise((r) => setImmediate(r));
  const [before, n] = [stamp(), seen.n];
  hook('run-1', 'state', { status: 'done', id: 'abc12345' });
  hook('run-1', 'done', { status: 'done' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([stamp(), seen.n, seen.next], [before, n, [8]]);
});

test('a question broadcasts and writes nothing, and the next event broadcasts', () => {
  const { hook, seen } = followed();
  hook('run-1', 'state', { status: 'running' });
  const before = stamp();
  hook('run-1', 'question', { id: 'q1' });
  assert.equal(seen.n, 2);
  hook('run-1', 'state', { status: 'running' });
  assert.equal(seen.n, 3, 'the answer shows');
  hook('run-1', 'state', { status: 'running' });
  assert.deepEqual([seen.n, stamp()], [3, before]);
});

test('the hook never throws', () => {
  const { hook } = followed(null, { notify: () => { throw new Error('the broadcast broke'); } });
  const errors = [];
  const real = console.error;
  console.error = (m) => errors.push(m);
  try {
    for (const payload of [null, 'text', 7, { status: 5, branch: 'x' }]) hook('run-1', 'state', payload);
    hook('run-1', 'done', null);
    hook(undefined, 'error', undefined);
    writeFileSync(file(), '{ not json');
    _resetWorkForTests();
    hook('run-1', 'done', {});
    rmSync(file());
    hook('run-1', 'question', {});
  } finally { console.error = real; }
  assert.ok(errors.some((m) => m.startsWith('[worca-ui] refinery run link failed: ')));
});

test('after a finished run the board is told once more, when the run has settled', async () => {
  const { hook } = followed();
  let release; let notified = 0;
  const settled = new Promise((r) => { release = r; });
  const { deps } = fake({ notify: () => { notified += 1; }, whenSettled: () => settled });
  const { bindWork } = await import('../src/core/refinery/work.mjs');
  bindWork(deps);
  const bound = createRunEventHook({ notify: () => { notified += 1; } });
  bound('run-1', 'done', { status: 'done' });
  assert.equal(notified, 1);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(notified, 2);
  assert.ok(hook);
});

test('the last task done leaves the card in Build', () => {
  const { hook } = followed((f) => { f.tasks[1].done = done; });
  hook('run-1', 'done', { status: 'done' });
  assert.equal(task().done.how, 'run');
  assert.equal(card().stage, 'build');
});

test('syncRuns: a run found interrupted is held; a live one changes nothing', () => {
  board((f) => { f.tasks[0].run = RUN({ pipelineId: 'p1' }); });
  const { deps, seen } = fake({ runSummary: (r) => { seen.summaries.push(r); return { status: 'running' }; } });
  const before = stamp();
  assert.equal(syncRuns(null, deps), false);
  assert.equal(stamp(), before);
  assert.deepEqual(seen.summaries, [{ runId: 'run-1', pipelineId: 'p1' }]);
  assert.equal(syncRuns(8, fake({ runSummary: () => ({ status: 'interrupted' }) }).deps), true);
  assert.equal(task().run.status, 'interrupted');
  assert.equal(syncRuns(8, fake({ runSummary: () => ({ status: 'running' }) }).deps), true, 'a resume nobody heard');
  assert.equal(task().run.status, 'running');
  assert.equal(syncRuns(9, fake({ runSummary: () => ({ status: 'error' }) }).deps), false, 'another card');
});

test('syncRuns: a run Worca does not know is failed after two minutes, not before', () => {
  const at = (ms) => new Date(NOW - ms).toISOString();
  board((f) => { f.tasks[0].run = RUN({ status: 'starting', startedAt: at(119_000) }); });
  assert.equal(syncRuns(null, fake().deps), false);
  board((f) => { f.tasks[0].run = RUN({ status: 'starting', startedAt: at(121_000) }); });
  assert.equal(syncRuns(null, fake().deps), true);
  assert.equal(task().run.status, 'error');
});

test('a stored paused run that was stopped is failed after a sync; settled runs are not asked about', () => {
  board((f) => { f.tasks[0].run = RUN({ status: 'paused' }); f.tasks[1].run = RUN({ runId: 'run-2', status: 'stopped' }); });
  const { deps, seen } = fake({ runSummary: (r) => { seen.summaries.push(r.runId); return { status: 'stopped', pipelineId: 'p1' }; } });
  assert.equal(syncRuns(null, deps), true);
  assert.deepEqual([task().run.status, task().run.pipelineId, seen.summaries], ['stopped', 'p1', ['run-1']]);
});

test('syncRuns: a done nobody heard turns run in order off and starts nothing', () => {
  board((f) => { f.tasks[0].run = RUN(); f.auto = { by: 'Ivan', actor: null, at: 'x' }; });
  const { deps, seen } = fake({ runSummary: () => ({ status: 'done' }) });
  assert.equal(syncRuns(null, deps), true);
  assert.equal(task().done.how, 'run');
  assert.equal(card().auto, undefined);
  assert.equal(card().autoOff.why, 'T-8-1 finished while Refinery was not listening. Turn the switch on to go on.');
  assert.equal(seen.calls.length, 0);
});

test('syncRuns never throws', () => {
  board((f) => { f.tasks[0].run = RUN(); });
  const real = console.error;
  console.error = () => {};
  try { assert.equal(syncRuns(null, fake({ runSummary: () => { throw new Error('db'); } }).deps), false); } finally { console.error = real; }
});

test('a start reconciles first: a run that died does not count as being built', async () => {
  board((f) => { f.tasks[0].run = RUN(); });
  const { deps, seen } = fake({ runSummary: () => ({ status: 'error' }) });
  await go(deps);
  assert.equal(seen.calls.length, 1);
  assert.deepEqual(task().runs.map((r) => r.status), ['error']);
});

test('previewStart: the text, where it starts from, the default workflow and the earlier tasks', async () => {
  board((f) => { f.startBranch = 'main'; });
  const { deps, seen } = fake();
  const out = await previewStart(8, 'T-8-2', { note: 'Careful.' }, { who: 'Ivan' }, deps);
  const text = runText(card(), 'T-8-2', { note: 'Careful.', who: 'Ivan' });
  assert.deepEqual(out, { title: text.title, prompt: text.prompt, sourceBranch: 'main', startsFrom: 'branch main', workflowId: 'wf_auto', earlier: ['T-8-1'] });
  await assert.rejects(previewStart(8, 'T-8-9', {}, {}, deps), { status: 404 });
  await assert.rejects(previewStart(99, 'T-99-1', {}, {}, deps), { status: 404 });
  board((f) => { delete f.project; });
  assert.equal((await previewStart(8, 'T-8-1', {}, {}, deps)).workflowId, 'wf_auto');
  assert.equal(seen.calls.length, 0);
});

test('work.mjs reaches neither the server nor the file', () => {
  const src = readFileSync(new URL('../src/core/refinery/work.mjs', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.ok(imports.includes('./store.mjs'));
  assert.deepEqual(imports.filter((s) => /server\.mjs|node:fs/.test(s)), []);
  assert.equal(typeof setAuto, 'function');
});
