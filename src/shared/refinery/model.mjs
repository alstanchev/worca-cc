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
});

/** Which requirement levels `mode` may edit while the card is in `stage`. An agreed level is closed until reopened. */
export function editableLevels(mode, stage) {
  if (mode === 'po' && (stage === 'need' || stage === 'stakeholder')) return ['business', 'stakeholder'];
  if (mode === 'dev' && stage === 'software') return ['system', 'software'];
  return [];
}
export const tasksEditable = (mode, stage) => mode === 'dev' && stage === 'plan';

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
