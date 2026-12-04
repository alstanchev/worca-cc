// src/core/refinery/work.mjs — Refinery (proof of concept): starting a Worca run for a task, following that run from
// its events, and running a card's tasks in order. The run handler, the project lookup and the run summary arrive as
// dependencies (ui/routes/refinery/work.mjs binds the server's); the board is read and written through store.mjs only.

import { randomUUID } from 'node:crypto';
import { RefineryError, holdCard, listFeatures, recordRunEvent, recordStart, setAuto, workIndex } from './store.mjs';
import { taskState } from '../../shared/refinery/model.mjs';
import { earlierNotDone, liveTask, nextTask, sourceOf } from '../../shared/refinery/progress.mjs';
import { runText } from '../../shared/refinery/run-text.mjs';

const NOTE_MAX = 2000;
const LOST_AFTER_MS = 120_000;   // a start whose server died before the pipeline row existed
const SETTLED = new Set(['done', 'stopped', 'error', 'paused', 'interrupted']);
const ENDED = new Set(['done', 'stopped', 'error']);

let bound = null;
/** Bind the dependencies (the route module, once; a later call replaces them). */
export function bindWork(deps) { bound = deps; }

// The runs being followed, shared by startWork and every hook: run id and pipeline id of each task's newest run, and
// the runs being started, whose first events arrive before the run is stored.
const byRun = new Map();       // runId → { n, taskId }
const byPipeline = new Map();  // pipelineId → { n, taskId }
const pending = new Map();     // runId → { patch }
const asked = new Set();       // runIds whose last news was a question
let indexed = false;

export function _resetWorkForTests() {
  for (const m of [byRun, byPipeline, pending, asked]) m.clear();
  indexed = false;
  bound = null;
}

function follow(ref, { runId, pipelineId }) {
  if (runId) byRun.set(runId, ref);
  if (pipelineId) byPipeline.set(pipelineId, ref);
}
function index() {
  if (indexed) return;
  for (const e of workIndex()) follow({ n: e.n, taskId: e.taskId }, e);
  indexed = true;
}
function unfollow(ref) {
  for (const m of [byRun, byPipeline]) for (const [k, v] of m) if (v.n === ref.n && v.taskId === ref.taskId) m.delete(k);
}

const logFailure = (what, err) => console.error(`[worca-ui] refinery ${what} failed: ${err && err.message ? err.message : err}`);
const cardOf = (n) => listFeatures().find((f) => f.n === Number(n)) || null;
const runRef = (run) => ({ runId: run.runId, pipelineId: run.pipelineId || null });

function found(n, taskId) {
  const feature = cardOf(n);
  if (!feature) throw new RefineryError('No such feature', 404);
  const task = feature.tasks.find((t) => t.id === taskId);
  if (!task) throw new RefineryError('No such task', 404);
  return { feature, task };
}

/** Write one piece of news about a task's newest run and do what follows from it. */
function apply(ref, runId, patch, { notify, startNext, whenSettled }, again = false) {
  const result = recordRunEvent(ref.n, ref.taskId, { runId, pipelineId: patch.pipelineId }, patch);
  if (result.gone) { unfollow(ref); return; }
  if (result.changed) follow(ref, { runId: patch.runId, pipelineId: patch.pipelineId });
  if (result.changed || again) notify();
  if (result.became !== 'done') return;
  if (result.autoOn) Promise.resolve().then(() => startNext(ref.n)).catch((err) => logFailure('run in order', err));
  // Told once more when the run's teardown is over: its cost is final then.
  const t = cardOf(ref.n)?.tasks.find((x) => x.id === ref.taskId);
  if (whenSettled && t?.run) whenSettled(runRef(t.run)).then(() => notify()).catch((err) => logFailure('run link', err));
}

const str = (v) => (typeof v === 'string' && v ? v : undefined);
function patchOf(name, p) {
  if (name === 'state') {
    const patch = { status: str(p.status), pipelineId: str(p.id), branch: str(p.branch?.feature) };
    return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  }
  if (name === 'done') return { status: str(p.status) || 'done' };
  return { status: 'error', launchError: true };
}

/** The same rules as recordRunEvent, folded over events that arrive before the run is stored. */
function fold(into, patch) {
  if (patch.launchError && (into.status === 'paused' || into.status === 'pausing')) return;
  if (patch.status) delete into.launchError;
  Object.assign(into, patch);
}

/**
 * The server calls this for every event of every run. Cheap for a run nobody follows; never throws, never awaits.
 * @param {{ notify: () => void, startNext?: (n: number) => Promise<unknown> }} o
 * @returns {(runId: string, name: string, payload: any, pipelineId?: string|null) => void}
 */
export function createRunEventHook({ notify, startNext = (n) => startNextTask(n) }) {
  return (runId, name, payload, pipelineId = null) => {
    if (name !== 'state' && name !== 'done' && name !== 'error' && name !== 'question') return;
    try {
      index();
      const p = payload && typeof payload === 'object' ? payload : {};
      const patch = name === 'question' ? {} : patchOf(name, p);
      const pid = patch.pipelineId || str(pipelineId);
      let ref = byRun.get(runId);
      let resumed = false;
      if (!ref && pid) { ref = byPipeline.get(pid); resumed = !!ref; }
      if (!ref) {
        const wait = pending.get(runId);
        if (wait && name !== 'question') fold(wait.patch, patch);
        return;
      }
      if (name === 'question') { asked.add(runId); notify(); return; }
      const answered = asked.delete(runId);
      if (resumed) Object.assign(patch, { runId, pipelineId: pid });
      apply(ref, runId, patch, { notify, startNext, whenSettled: bound?.whenSettled }, answered);
    } catch (err) {
      logFailure('run link', err);
    }
  };
}

/** Why the card cannot start `taskId` now (the first rule that refuses), or the card and task. */
function startable(n, taskId, { mode, confirmEarlier, note }) {
  const { feature, task } = found(n, taskId);
  const refuse = (message, status = 409, code = null) => new RefineryError(message, status, code);
  if (mode !== 'dev' || feature.stage !== 'build') throw refuse('Work starts in Build.');
  if (!feature.project) throw refuse('Pick the project first.');
  const others = feature.tasks.filter((t) => t !== task);
  const working = others.find((t) => taskState(t) === 'working');
  if (working) throw refuse(`${working.id} is being built. One task at a time.`, 409, 'OTHER_LIVE');
  const paused = others.find((t) => taskState(t) === 'held');
  if (paused) throw refuse(`${paused.id} is paused. Open its run to resume or stop it.`, 409, 'OTHER_LIVE');
  const state = taskState(task);
  if (state === 'working' || state === 'held') throw refuse('This task has a run. Open the run.', 409, 'OPEN_RUN');
  if (state === 'done' || state === 'check') throw refuse('This task is done.');
  const earlier = earlierNotDone(feature, taskId);
  if (earlier.length && confirmEarlier !== true) {
    const err = refuse(`${earlier.join(', ')} not done.`, 409, 'EARLIER_NOT_DONE');
    err.ids = earlier;
    throw err;
  }
  if (typeof note !== 'string' || note.length > NOTE_MAX) throw refuse('The note is longer than 2,000 characters.', 400);
  return { feature, task };
}

/** Whether the card still asks for the start Run in order decided on: the same switch, the flag on, nothing live. */
function stillAsked(n, auto, deps) {
  const f = cardOf(n);
  const now = f?.auto;
  return !!now && now.at === auto.at && now.by === auto.by && now.actor === auto.actor && deps.enabled() && !liveTask(f);
}

/**
 * Start a Worca run for one task, through Worca's own run handler. `who` is the name the card shows; `actor` the
 * signed-in person the run is started as (null on a local install). `byAuto` is the switch record Run in order acts
 * on: when the card no longer asks for that start, it is refused with AUTO_OFF. Returns the card.
 */
export async function startWork(n, taskId, { workflowId, note = '', mode, confirmEarlier, byAuto } = {}, { who, actor = null } = {}, deps = bound) {
  const release = holdCard(n);
  try {
    syncRuns(Number(n), deps);
    const asking = startable(n, taskId, { mode, confirmEarlier, note });
    const dir = await deps.projectDir(asking.feature.project.key);
    if (!dir) throw new RefineryError("The card's project is no longer registered in Worca.", 409);
    const workflow = workflowId || await deps.defaultWorkflow(dir);
    // Nothing is awaited from here to the handler. The switch and a run's news are not held, so both are read again.
    if (byAuto && !stillAsked(n, byAuto, deps)) throw new RefineryError('Run in order no longer asks for this start.', 409, 'AUTO_OFF');
    const { feature } = startable(n, taskId, { mode, confirmEarlier, note });
    const { sourceBranch, from } = sourceOf(feature, taskId);
    if (from && deps.finishing(runRef(from.run))) {
      throw new RefineryError(`${from.id}'s run is still saving its work. Try again in a moment.`, 409, 'SOURCE_FINISHING');
    }
    const said = note.trim();
    const { title, prompt } = runText(feature, taskId, { note: said, who });
    const body = { projectDir: dir, title, promptMarkdown: prompt, workflowId: workflow, ...(sourceBranch ? { sourceBranch } : {}) };
    const runId = (deps.newRunId || randomUUID)();
    const wait = { patch: {} };
    index();
    pending.set(runId, wait);
    try {
      const res = await deps.startRun(body, { runId, startedBy: actor ?? null });
      if (!(res.status >= 200 && res.status < 300)) {
        throw new RefineryError(res.body?.message || res.body?.error || 'Worca refused the start', res.status, 'RUN_REFUSED');
      }
      const id = res.body?.runId || runId;
      const run = { runId: id, status: 'starting', workflowId: workflow, ...(sourceBranch ? { sourceBranch } : {}), ...(said ? { note: said } : {}),
        startedBy: who || 'someone', startedAt: new Date(deps.now ? deps.now() : Date.now()).toISOString() };
      recordStart(Number(n), taskId, run, { who });
      const ref = { n: Number(n), taskId };
      unfollow(ref);
      follow(ref, { runId: id });
      pending.delete(runId);
      if (Object.keys(wait.patch).length) {
        // The run is started and stored: news that cannot be applied is not a refused start.
        try { apply(ref, id, wait.patch, { notify: deps.notify, startNext: (m) => startNextTask(m, deps), whenSettled: deps.whenSettled }); } catch (err) { logFailure('run link', err); }
      }
    } finally {
      pending.delete(runId);
    }
    return cardOf(n);
  } finally {
    release();
  }
}

/** What the Start form shows before anything is started. */
export async function previewStart(n, taskId, { note = '' } = {}, { who } = {}, deps = bound) {
  const { feature } = found(n, taskId);
  const { title, prompt } = runText(feature, taskId, { note: String(note), who });
  const { sourceBranch, startsFrom } = sourceOf(feature, taskId);
  const dir = feature.project ? await deps.projectDir(feature.project.key) : null;
  return { title, prompt, sourceBranch, startsFrom, workflowId: dir ? await deps.defaultWorkflow(dir) : 'wf_auto', earlier: earlierNotDone(feature, taskId) };
}

/** The news a stored, unsettled run is missing, as the run summary has it; null when there is none. */
function missed(run, deps) {
  const summary = deps.runSummary(runRef(run));
  if (!summary) {
    const age = (deps.now ? deps.now() : Date.now()) - Date.parse(run.startedAt);
    return age > LOST_AFTER_MS ? { status: 'error' } : null;
  }
  const { status } = summary;
  const resumed = status === 'running' && (run.status === 'paused' || run.status === 'interrupted');
  if (status === run.status || !(SETTLED.has(status) || resumed)) return null;
  return { status, ...(summary.pipelineId ? { pipelineId: summary.pipelineId } : {}) };
}

/**
 * Reconcile stored runs with what Worca knows: a server restart, a stop from elsewhere and a lost event are never
 * heard by the hook. Of card `n`, or of every card. Never starts a run and never throws.
 * @returns {boolean} whether anything was written
 */
export function syncRuns(n = null, deps = bound) {
  let wrote = false;
  try {
    for (const f of listFeatures()) {
      if (n !== null && f.n !== Number(n)) continue;
      for (const t of f.tasks) {
        if (!t.run || ENDED.has(t.run.status)) continue;
        try {
          const patch = missed(t.run, deps);
          if (!patch) continue;
          const result = recordRunEvent(f.n, t.id, runRef(t.run), patch);
          if (!result.changed) continue;
          wrote = true;
          // Reading the board never spends money: a finish nobody heard does not start the next task.
          if (result.became === 'done' && result.autoOn) {
            setAuto(f.n, { on: false, mode: 'dev', who: t.run.startedBy, why: `${t.id} finished while Refinery was not listening. Turn the switch on to go on.` });
          }
        } catch (err) {
          logFailure('run sync', err);
        }
      }
    }
  } catch (err) {
    logFailure('run sync', err);
  }
  return wrote;
}

/** The run whose work the next task would start from, when there is one. */
function nextSource(feature) {
  const { task } = nextTask(feature);
  const from = task && sourceOf(feature, task.id).from;
  return from ? runRef(from.run) : null;
}

/** Run in order: start the next task if the switch still asks for it. Never throws. */
export async function startNextTask(n, deps = bound) {
  try {
    const before = cardOf(n);
    const source = before && nextSource(before);
    // The finished run says done before its work is committed to its branch.
    if (source) await deps.whenSettled(source);
    const feature = cardOf(n);
    if (!feature?.auto || feature.stage !== 'build' || !deps.enabled() || liveTask(feature)) return;
    const { auto } = feature;
    const off = (why) => {
      if (!cardOf(feature.n)?.auto) return;   // turned off meanwhile, by hand or by leaving Build
      setAuto(feature.n, { on: false, mode: 'dev', who: auto.by, why });
      deps.notify();
    };
    const { task, blockedBy } = nextTask(feature);
    if (!task) { off('No task is left.'); return; }
    if (blockedBy) { off(`${blockedBy.id} did not finish.`); return; }
    try {
      await startWork(feature.n, task.id, { mode: 'dev', confirmEarlier: false, byAuto: auto }, { who: auto.by, actor: auto.actor }, deps);
    } catch (err) {
      // The card changed while the start was prepared: look again (off, live, or turned on anew by someone).
      if (err.code === 'AUTO_OFF') return startNextTask(feature.n, deps);
      if (err.code !== 'START_IN_PROGRESS') off(err.message);
      return;
    }
    deps.notify();
  } catch (err) {
    logFailure('run in order', err);
  }
}

/** Turn "Run the tasks in order" on and, with nothing live, start the next task. Returns the card. */
export async function setAutoOn(n, { mode } = {}, { who, actor = null } = {}, deps = bound) {
  const feature = setAuto(n, { on: true, mode, who, actor });
  if (!liveTask(feature)) {
    const source = nextSource(feature);
    const started = startNextTask(feature.n, deps);
    // A source run still saving its work: answer now, the start follows.
    if (!source || !deps.finishing(source)) await started;
  }
  return cardOf(feature.n);
}

export function setAutoOff(n, { mode } = {}, { who } = {}) {
  return setAuto(n, { on: false, mode, who });
}
