// src/shared/refinery/verification.mjs — Refinery (proof of concept): what a person saw when they verified a requirement
// (developer) or accepted it (PO), and the state that follows from it. Pure and browser-safe; the store writes results,
// the page and the documents read them through these functions.

import { levelOf } from './model.mjs';

export const EVIDENCE_MAX = 1000;
export const OUTCOMES = Object.freeze({ dev: Object.freeze(['passed', 'failed', 'gap']), po: Object.freeze(['accepted', 'rejected']) });
/** The stage each owner records in. */
export const RESULT_STAGE = Object.freeze({ dev: 'verify', po: 'validate' });
/** The words of each state, per owner. */
export const RESULT_WORDS = Object.freeze({
  dev: Object.freeze({ todo: 'To verify', passed: 'Verified', failed: 'Failed', gap: 'Gap', again: 'Check again' }),
  po: Object.freeze({ todo: 'To accept', accepted: 'Accepted', rejected: 'Not accepted', again: 'Check again' }),
});

const list = (v) => (Array.isArray(v) ? v : []);
const live = (r) => r.status !== 'dropped';

/** 'dev' for system and software requirements, 'po' for stakeholder ones, null for business ones (they get no result). */
export function resultLevel(r) {
  if (r.level === 'system' || r.level === 'software') return 'dev';
  if (r.level === 'stakeholder') return 'po';
  return null;
}

/** The live requirements that derive from `id` at any depth, and the tasks that satisfy `id` or any of them. Board order. */
export function below(f, id) {
  const all = list(f.requirements);
  const seen = new Set([id]);
  const reached = new Set();
  let frontier = [id];
  while (frontier.length) {
    const next = [];
    for (const r of all) {
      if (!live(r) || seen.has(r.id)) continue;
      if (list(r.derivesFrom).some((p) => frontier.includes(p))) { seen.add(r.id); reached.add(r.id); next.push(r.id); }
    }
    frontier = next;
  }
  const targets = new Set([id, ...reached]);
  return {
    requirements: all.filter((r) => reached.has(r.id)),
    tasks: list(f.tasks).filter((t) => list(t.satisfies).some((s) => targets.has(s))),
  };
}

/** todo, again, passed, failed, gap (developer) or todo, again, accepted, rejected (PO). */
export function resultState(f, r) {
  const res = r.result;
  if (!res) {
    if (r.status === 'verified') return 'passed';
    if (r.status === 'validated') return 'accepted';
    return 'todo';
  }
  const under = below(f, r.id);
  if (under.tasks.some((t) => t.done && t.done.at > res.at)) return 'again';
  if (resultLevel(r) === 'po' && under.requirements.some((x) => x.result && x.result.at > res.at)) return 'again';
  return res.outcome;
}

/** Ids of the done tasks outside `r`'s own chain that were finished after its passing result: the person decides if it still holds. */
export function checkedBefore(f, r) {
  const state = resultState(f, r);
  if (!r.result || (state !== 'passed' && state !== 'accepted')) return [];
  const own = new Set(below(f, r.id).tasks.map((t) => t.id));
  return list(f.tasks).filter((t) => t.done && !own.has(t.id) && t.done.at > r.result.at).map((t) => t.id);
}

export function gapsBelow(f, id) {
  return below(f, id).requirements.filter((r) => resultState(f, r) === 'gap');
}

/** Counts over the live requirements of one owner. `failed` includes `rejected`; `done` is passed or accepted. */
export function resultCounts(f, owner) {
  const rows = list(f.requirements).filter((r) => live(r) && resultLevel(r) === owner);
  const n = (...states) => rows.filter((r) => states.includes(resultState(f, r))).length;
  return { total: rows.length, done: n('passed', 'accepted'), gap: n('gap'), failed: n('failed', 'rejected'), again: n('again'), todo: n('todo') };
}

const STATUS_OF = Object.freeze({ passed: 'verified', accepted: 'validated' });

/** Make `result` the requirement's current one; the one it replaces is kept in `results`. Mutates `r`. */
export function withResult(r, result) {
  if (r.result) r.results = [...list(r.results), r.result];
  r.result = result;
  r.status = STATUS_OF[result.outcome] || 'agreed';
  return r;
}

/** A requirement that changed no longer has its result: it moves to `results`. The caller sets the status. Mutates `r`. */
export function retireResult(r) {
  if (r.result) {
    r.results = [...list(r.results), r.result];
    delete r.result;
  }
  return r;
}

/** Why `outcome`, `evidence` and, when given, `task` (its run is the evidence) cannot be recorded on `r` now, or '' when
 *  they can. First failure wins. */
export function resultProblem(f, r, { outcome, evidence, task } = {}) {
  const owner = resultLevel(r);
  if (!owner) return 'Business requirements get no result.';
  if (!live(r)) return `${r.id} is dropped.`;
  if (f.stage !== RESULT_STAGE[owner]) return `Results on ${levelOf(r.level).label.toLowerCase()}s are recorded in ${owner === 'dev' ? 'Verify' : 'Validate'}.`;
  if (!OUTCOMES[owner].includes(outcome)) return `The outcome must be one of: ${OUTCOMES[owner].join(', ')}.`;
  const text = evidence === undefined ? '' : evidence;
  const bad = typeof text !== 'string' || text.trim().length > EVIDENCE_MAX || (outcome !== 'accepted' && text.trim().length === 0);
  if (bad) return `Say what you saw, in 1 to ${EVIDENCE_MAX} characters.`;
  if (task === undefined || task === null) return '';
  const t = below(f, r.id).tasks.find((x) => x.id === task);
  if (!t) return `${task} is not a task below ${r.id}.`;
  return t.run ? '' : `${task} has no run.`;
}
