// src/shared/refinery/progress.mjs — Refinery (proof of concept): what the board and the card say about the work on a
// card's tasks, and the rules behind it (where a run starts from, which task is next). Pure and browser-safe; the
// page only lays these out. `task.live` is the extra the server adds to a board it sends; it is never stored.

import { stageBefore, taskState } from './model.mjs';
import { openQuestions } from './question.mjs';
import { resultCounts } from './verification.mjs';

const list = (v) => (Array.isArray(v) ? v : []);

/** Where a run of `taskId` starts from: the work of the nearest earlier task done by a run, else the card's start
 *  branch, else whatever the project has checked out. `from` is that earlier task. */
export function sourceOf(feature, taskId) {
  const tasks = list(feature.tasks);
  const from = tasks.slice(0, Math.max(0, tasks.findIndex((t) => t.id === taskId))).reverse()
    .find((t) => t.done?.how === 'run' && taskState(t) === 'done' && t.run?.branch) || null;
  if (from) return { sourceBranch: from.run.branch, startsFrom: `the work of ${from.id}`, from };
  if (feature.startBranch) return { sourceBranch: feature.startBranch, startsFrom: `branch ${feature.startBranch}`, from };
  return { sourceBranch: null, startsFrom: "the project's current branch", from };
}

/** The first task to do, and the first failed or held task before it. */
export function nextTask(feature) {
  const tasks = list(feature.tasks);
  const at = tasks.findIndex((t) => taskState(t) === 'todo');
  if (at < 0) return { task: null, blockedBy: null };
  return { task: tasks[at], blockedBy: tasks.slice(0, at).find((t) => ['failed', 'held'].includes(taskState(t))) || null };
}

/** The card's one live run: the first task being built or paused. */
export const liveTask = (feature) => list(feature.tasks).find((t) => ['working', 'held'].includes(taskState(t))) || null;

export function earlierNotDone(feature, taskId) {
  const tasks = list(feature.tasks);
  return tasks.slice(0, Math.max(0, tasks.findIndex((t) => t.id === taskId))).filter((t) => taskState(t) !== 'done').map((t) => t.id);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The chips of the results of one owner's requirements: "k of n verified" (dev) or "k of n accepted" (po), then warn chips. */
export function resultChips(feature, owner) {
  const c = resultCounts(feature, owner);
  if (!c.total) return [];
  const dev = owner === 'dev';
  const out = [{ text: `${c.done} of ${c.total} ${dev ? 'verified' : 'accepted'}`, tone: c.done === c.total ? 'ok' : '' }];
  const warn = (n, text) => { if (n > 0) out.push({ text, tone: 'warn' }); };
  warn(c.failed, dev ? `${c.failed} failed` : `${c.failed} not accepted`);
  warn(c.again, `${c.again} to check again`);
  const gaps = dev ? c.gap : resultCounts(feature, 'dev').gap;
  warn(gaps, plural(gaps, 'gap', 'gaps'));
  return out;
}

/** The chips a board card carries about its work or its results: [{ text, tone }]. */
export function cardChips(feature, mode) {
  const tasks = list(feature.tasks);
  const asked = mode === 'dev' && !stageBefore(feature.stage, 'ready') && feature.stage !== 'done' ? openQuestions(feature).length : 0;
  const questions = asked ? [{ text: asked === 1 ? '1 question' : `${asked} questions`, tone: '' }] : [];
  if (feature.stage === 'verify') return [...resultChips(feature, 'dev'), ...questions];
  if (feature.stage === 'validate') return [...resultChips(feature, 'po'), ...questions];
  if (feature.stage !== 'build' || !tasks.length) return questions;
  const dev = mode === 'dev';
  const first = (state) => tasks.find((t) => taskState(t) === state);
  const done = tasks.filter((t) => taskState(t) === 'done').length;
  const out = [{ text: `${done} of ${tasks.length} done`, tone: done === tasks.length ? 'ok' : '' }];
  const add = (text, tone = '') => out.push({ text, tone });
  const working = first('working');
  if (working) add('Being built');
  if (working && dev && working.live?.waiting) add('Waiting for you', 'warn');
  if (first('failed')) add(dev ? 'Failed' : 'Did not finish', 'warn');
  if (first('held')) add(dev ? 'Paused' : 'Waiting for the developer', 'warn');
  if (feature.auto) add('In order');
  return [...out, ...questions];
}

/** The parts of the quiet line under a task about its newest run; unknown parts are left out. */
export function runLine(task, { workflowName } = {}) {
  const run = task.run;
  if (!run) return [];
  const cost = task.live?.costUsd;
  return [
    run.runId ? `Run ${String(run.runId).slice(0, 8)}` : '',
    workflowName || run.workflowId,
    typeof cost === 'number' ? `$${cost.toFixed(2)}` : '',
    run.branch ? `branch ${run.branch}` : '',
  ].filter(Boolean);
}

/** The line under "Run the tasks in order". */
export function autoLine(feature) {
  if (!feature.auto) return feature.autoOff ? `Turned off: ${feature.autoOff.why}` : '';
  const live = liveTask(feature);
  const { task } = nextTask(feature);
  if (live) return task ? `${task.id} starts when ${live.id} is done.` : `${live.id} is the last task.`;
  return task ? `${task.id} starts as soon as the finished run has saved its work.` : '';
}
