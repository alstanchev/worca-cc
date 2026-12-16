// src/shared/refinery/model.mjs — Refinery (proof of concept): the names the board, the checks and the store share.
// Browser-safe: no node builtins, no imports. The lists follow ISO/IEC/IEEE 29148 as remembered; they are data so
// they can be corrected against the standard's text without touching the code that reads them.

export const MODES = Object.freeze(['po', 'dev']);
export const MODE_LABELS = Object.freeze({ po: 'PO', dev: 'Developer' });

/** The four requirement levels, top down. `mode` owns the level; `doc` is the specification it lands in. */
export const LEVELS = Object.freeze([
  Object.freeze({ key: 'business', label: 'Business requirement', prefix: 'BR', mode: 'po', doc: 'BRS' }),
  Object.freeze({ key: 'stakeholder', label: 'Stakeholder requirement', prefix: 'STR', mode: 'po', doc: 'StRS' }),
  Object.freeze({ key: 'system', label: 'System requirement', prefix: 'SYR', mode: 'dev', doc: 'SyRS' }),
  Object.freeze({ key: 'software', label: 'Software requirement', prefix: 'SWR', mode: 'dev', doc: 'SRS' }),
]);
export const levelOf = (key) => LEVELS.find((l) => l.key === key) || null;
/** The level a requirement of `key` derives from (system is optional, so software may derive from stakeholder). */
export const PARENT_LEVELS = Object.freeze({ business: [], stakeholder: ['business'], system: ['stakeholder'], software: ['stakeholder', 'system'] });

/** The numbers of the sample cards (src/core/refinery/seed.mjs). A card a person adds starts at 16, so the number tells them apart. */
export const SAMPLE_CARDS = Object.freeze([5, 6, 7, 8, 9, 10, 11, 12, 14, 15]);
export const isSample = (f) => SAMPLE_CARDS.includes(f.n);

/** The board's columns, left to right. `turn` is the mode whose move it is. */
export const STAGES = Object.freeze([
  Object.freeze({ key: 'need', label: 'Need', turn: 'po' }),
  Object.freeze({ key: 'stakeholder', label: 'Stakeholder requirements', turn: 'po' }),
  Object.freeze({ key: 'ready', label: 'Ready for development', turn: 'dev' }),
  Object.freeze({ key: 'software', label: 'Software requirements', turn: 'dev' }),
  Object.freeze({ key: 'plan', label: 'Plan', turn: 'dev' }),
  Object.freeze({ key: 'build', label: 'Build', turn: 'dev' }),
  Object.freeze({ key: 'verify', label: 'Verify', turn: 'dev' }),
  Object.freeze({ key: 'validate', label: 'Validate', turn: 'po' }),
  Object.freeze({ key: 'done', label: 'Done', turn: null }),
]);
export const stageOf = (key) => STAGES.find((s) => s.key === key) || null;

export const TYPES = Object.freeze(['Functional', 'Performance', 'Interface', 'Usability', 'Quality', 'Human factors', 'Process', 'Design constraint']);
export const GRADES = Object.freeze(['High', 'Medium', 'Low']);
export const METHODS = Object.freeze(['Inspection', 'Analysis', 'Demonstration', 'Test']);
export const STATUSES = Object.freeze(['draft', 'agreed', 'verified', 'validated', 'dropped']);
export const SIZES = Object.freeze(['S', 'M', 'L']);

/** The gates that move a card. `from` are the stages it is offered in, `to` the stage it lands in. */
export const GATES = Object.freeze({
  'agree-stakeholder': Object.freeze({ label: 'Agree stakeholder requirements', mode: 'po', from: ['need', 'stakeholder'], to: 'ready' }),
  'pick-up': Object.freeze({ label: 'Pick up', mode: 'dev', from: ['ready'], to: 'software' }),
  'agree-software': Object.freeze({ label: 'Agree software requirements', mode: 'dev', from: ['software'], to: 'plan' }),
  'create-tasks': Object.freeze({ label: 'Create tasks', mode: 'dev', from: ['plan'], to: 'build' }),
  'finish-build': Object.freeze({ label: 'Work is done', mode: 'dev', from: ['build'], to: 'verify' }),
  'finish-verify': Object.freeze({ label: 'Verification done', mode: 'dev', from: ['verify'], to: 'validate' }),
  'accept': Object.freeze({ label: 'Accept feature', mode: 'po', from: ['validate'], to: 'done' }),
});

/** The states of a task, as its stored facts say them. */
export const TASK_STATES = Object.freeze(['done', 'check', 'working', 'held', 'failed', 'todo']);

/** A task's state, first match wins. A run status nobody knows counts as working: it has not been heard to end. */
export function taskState(task) {
  if (task.done) return task.suspect ? 'check' : 'done';
  const status = task.run && task.run.status;
  if (status === 'paused' || status === 'interrupted') return 'held';
  if (status === 'error' || status === 'stopped') return 'failed';
  return !status || status === 'done' ? 'todo' : 'working';
}

const ENDED_WITHOUT_WORK = Object.freeze(new Set(['stopped', 'error']));
const listOf = (v) => (Array.isArray(v) ? v : []);

/** Whether the runs on a card's tasks keep its project fixed. False only when every recorded run (each task's `run`
 *  and every `runs` entry) ended stopped or error, and no task was done by a run. */
export function projectLockedByRuns(feature) {
  return listOf(feature.tasks).some((t) => t.done?.how === 'run'
    || [...listOf(t.runs), t.run].some((run) => run && !ENDED_WITHOUT_WORK.has(run.status)));
}

const sameIds = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());
/**
 * Why an edit that turned `before` into `after` leaves the task to be confirmed: its title, description or
 * requirements moved while work was done for the old ones, or is being done. 'done', 'run' or null.
 */
export function unsettledBy(before, after) {
  const moved = (before.title || '') !== (after.title || '') || (before.description || '') !== (after.description || '') || !sameIds(before.satisfies, after.satisfies);
  if (!moved) return null;
  if (before.done) return 'done';
  return ['working', 'held'].includes(taskState(before)) ? 'run' : null;
}

const STATE_LABELS = Object.freeze({
  dev: Object.freeze({ done: 'Done', check: 'Done, to confirm', working: 'Being built', held: 'Paused', failed: 'Failed', todo: 'To do' }),
  po: Object.freeze({ done: 'Done', check: 'Being checked', working: 'Being built', held: 'Waiting for the developer', failed: 'Did not finish', todo: 'To do' }),
});
/** The state in `mode`'s words; the developer tells a stopped run from a failed one. */
export function taskStateLabel(task, mode) {
  const state = taskState(task);
  if (state === 'failed' && mode === 'dev' && task.run.status === 'stopped') return 'Stopped';
  return STATE_LABELS[mode === 'dev' ? 'dev' : 'po'][state];
}

/** Which requirement levels `mode` may edit while the card is in `stage`. An agreed level is closed until reopened. */
export function editableLevels(mode, stage) {
  if (mode === 'po' && (stage === 'need' || stage === 'stakeholder')) return ['business', 'stakeholder'];
  if (mode === 'dev' && stage === 'software') return ['system', 'software'];
  return [];
}
export const tasksEditable = (mode, stage) => mode === 'dev' && stage === 'plan';
/** Whether `mode` edits `task` in `stage`: in Plan any task, in Build one with no run, no earlier runs and not done. */
export const taskEditable = (mode, stage, task) => mode === 'dev' && (stage === 'plan' || (stage === 'build' && !task?.run && !(task?.runs?.length) && !task?.done));
/** A requirement that has been agreed at least once: it is changed by version, never removed. */
export const wasAgreed = (r) => r.status !== 'draft' || r.agreedVersion !== undefined;
/** Ids of the live software requirements that a task in `before` satisfies and no task in `after` does. */
export function untaskedBy(requirements, before, after) {
  const covered = (tasks) => new Set(tasks.flatMap((t) => t.satisfies || []));
  const had = covered(before);
  const has = covered(after);
  return requirements.filter((r) => r.level === 'software' && r.status !== 'dropped' && had.has(r.id) && !has.has(r.id)).map((r) => r.id);
}

const stageIndex = (key) => STAGES.findIndex((s) => s.key === key);
/** True when stage `a` comes before stage `b` on the board. */
export const stageBefore = (a, b) => stageIndex(a) < stageIndex(b);
/**
 * The stage `mode` may send a card back to from `stage`, or null. The PO reopens the stakeholder requirements once
 * they are agreed; the developer reopens the software requirements once those are. A done card is not reopened:
 * a change to an accepted feature is a new need.
 */
export function reopenTarget(mode, stage) {
  if (stageIndex(stage) < 0 || stage === 'done') return null;
  if (mode === 'po' && !stageBefore(stage, 'ready')) return 'stakeholder';
  if (mode === 'dev' && !stageBefore(stage, 'plan')) return 'software';
  return null;
}
