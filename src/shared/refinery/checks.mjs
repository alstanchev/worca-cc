// src/shared/refinery/checks.mjs — Refinery (proof of concept): the rule checks on one requirement, on a level's set
// and on a plan. Pure and browser-safe, so the card shows the same verdict while typing that the server gives at a
// gate. The characteristics and the word lists follow ISO/IEC/IEEE 29148 as remembered: check them against the text.

import { resultLevel, resultState } from './verification.mjs';
import { PARENT_LEVELS, TASK_STATES, levelOf, taskState, taskStateLabel } from './model.mjs';

/** Wording the standard warns about, one list per kind. English only. */
export const WORD_LISTS = Object.freeze({
  superlative: ['best', 'most', 'highest', 'lowest', 'optimal', 'maximum possible'],
  subjective: ['user friendly', 'user-friendly', 'easy to use', 'easy', 'simple', 'intuitive', 'cost effective', 'fast', 'quick', 'quickly', 'efficient', 'flexible', 'robust', 'seamless', 'nice'],
  'vague pronoun': ['it', 'they', 'them', 'these', 'those'],
  ambiguous: ['almost always', 'significant', 'minimal', 'sufficient', 'adequate', 'reasonable', 'approximately', 'normally', 'typically', 'generally', 'usually', 'often', 'several', 'many', 'few', 'some'],
  'open-ended': ['provide support', 'but not limited to', 'as a minimum', 'etc', 'and so on'],
  comparative: ['better than', 'higher quality', 'faster than', 'improved'],
  loophole: ['if possible', 'as appropriate', 'as applicable', 'where possible', 'if practical', 'if necessary', 'to the extent possible'],
  negative: ['shall not'],
});

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD_RES = Object.entries(WORD_LISTS).map(([kind, words]) => [kind, words.map((w) => [w, new RegExp(`(^|[^a-z])${esc(w)}($|[^a-z])`, 'i')])]);
const PLACEHOLDER_RE = /\b(TBD|TBC|TODO)\b|\?\?\?|<[^>]*>|lorem ipsum/i;
const ID_RE = /^(BR|STR|SYR|SWR)-\d+-\d+$/;
// A second action after "shall": a joining word followed by a verb. A heuristic; a person reads the hit.
const SECOND_ACTION_RE = /\b(and|or)\s+(also\s+)?(shall|send|sends|show|shows|store|stores|log|logs|notify|notifies|create|creates|delete|deletes|update|updates|display|displays|allow|allows|provide|provides|export|exports|record|records|retry|retries|reject|rejects|accept|accepts)\b/i;
const NUMBER_UNIT_RE = /\d+(\.\d+)?\s*(ms|s|sec|seconds?|min|minutes?|h|hours?|days?|%|kb|mb|gb|rows?|requests?|users?|items?|per\s+\w+)\b/i;

const has = (v) => typeof v === 'string' && v.trim() !== '';
const list = (v) => (Array.isArray(v) ? v : []);

/** The vague wording in `text`: [{ kind, word }]. */
export function vagueWords(text) {
  const out = [];
  const t = String(text || '');
  for (const [kind, words] of WORD_RES) for (const [word, re] of words) if (re.test(t)) out.push({ kind, word });
  return out;
}

/**
 * The checks on one requirement. `siblings` are the feature's other requirements (parents are looked up there).
 * Each row: { key, label, ok, detail, byPerson } — a `byPerson` row has no rule and never fails here.
 */
export function checkRequirement(r, siblings = []) {
  const level = r.level;
  const dev = levelOf(level)?.mode === 'dev';
  const text = String(r.statement || '').trim();
  const shalls = (text.match(/\bshall\b/gi) || []).length;
  const at = text.search(/\bshall\b/i);
  const subject = at > 0 ? text.slice(0, at).trim() : '';
  const action = at >= 0 ? text.slice(at + 5).trim() : '';
  const rows = [];
  const add = (key, label, ok, detail = '') => rows.push({ key, label, ok, detail, byPerson: false });

  add('necessary', 'Necessary', has(r.rationale) && (has(r.source) || list(r.derivesFrom).length > 0),
    !has(r.rationale) ? 'Give the rationale.' : 'Name the source, or the requirement it derives from.');

  const vague = vagueWords(text);
  add('unambiguous', 'Unambiguous', vague.length === 0, vague.map((v) => `"${v.word}" (${v.kind})`).join(', '));

  let incomplete = '';
  if (!text) incomplete = 'Write the statement.';
  else if (shalls === 0) incomplete = 'Say what it shall do: use "shall".';
  else if (!subject) incomplete = 'Name the subject before "shall".';
  else if (!action) incomplete = 'Name the action after "shall".';
  else if (PLACEHOLDER_RE.test(text)) incomplete = 'A placeholder is left in the statement.';
  else if (r.type === 'Performance' && !NUMBER_UNIT_RE.test(text)) incomplete = 'A performance requirement needs a number and a unit.';
  add('complete', 'Complete', incomplete === '', incomplete);

  let plural = '';
  if (shalls > 1) plural = 'More than one "shall": split it.';
  else if (SECOND_ACTION_RE.test(action)) plural = 'Two actions are joined: split it.';
  add('singular', 'Singular', plural === '', plural);

  if (dev) add('feasible', 'Feasible', has(r.difficulty) && has(r.risk), 'Set the difficulty and the risk.');

  if (level === 'stakeholder') add('verifiable', 'Verifiable', has(r.acceptance), 'Say how it will be accepted.');
  else if (dev) add('verifiable', 'Verifiable', has(r.method) && has(r.criterion), !has(r.method) ? 'Pick a verification method.' : 'Say what passing looks like.');

  const parentLevels = PARENT_LEVELS[level] || [];
  const candidates = siblings.filter((s) => parentLevels.includes(s.level) && s.status !== 'dropped');
  if (parentLevels.length && (dev || candidates.length)) {
    const parents = list(r.derivesFrom);
    const missing = parents.filter((id) => !candidates.some((s) => s.id === id));
    add('correct', 'Correct', parents.length > 0 && missing.length === 0,
      parents.length === 0 ? 'Link the requirement it derives from.' : `Not found or dropped: ${missing.join(', ')}.`);
  }

  const lacking = ['type', 'owner', 'priority'].filter((f) => !has(r[f]));
  add('conforming', 'Conforming', ID_RE.test(String(r.id || '')) && lacking.length === 0,
    lacking.length ? `Fill in: ${lacking.join(', ')}.` : 'The id does not fit the pattern.');

  rows.push({ key: 'appropriate', label: 'Appropriate', ok: true, detail: 'Confirmed by a person (not in the proof of concept).', byPerson: true });
  return rows;
}

export const failing = (rows) => rows.filter((c) => !c.ok && !c.byPerson);

/** The checks on the set of a feature's requirements at `levels` (the PO's two, or the developer's two). */
export function checkSet(feature, levels) {
  const all = list(feature.requirements).filter((r) => r.status !== 'dropped');
  const mine = all.filter((r) => levels.includes(r.level));
  const rows = [];
  const add = (key, label, ok, detail = '') => rows.push({ key, label, ok, detail });
  const main = levels.includes('software') ? 'software' : 'stakeholder';
  add('present', `At least one ${levelOf(main).label.toLowerCase()}`, mine.some((r) => r.level === main), 'Add one.');
  const bad = mine.filter((r) => failing(checkRequirement(r, all)).length > 0).map((r) => r.id);
  add('each', 'Every requirement passes its checks', bad.length === 0, bad.length ? `To fix: ${bad.join(', ')}.` : '');
  if (levels.includes('software')) {
    const kids = all.filter((r) => r.level === 'software' || r.level === 'system');
    const orphans = all.filter((r) => r.level === 'stakeholder' && !kids.some((k) => list(k.derivesFrom).includes(r.id))).map((r) => r.id);
    add('complete', 'Complete: every stakeholder requirement is derived', orphans.length === 0, orphans.length ? `Nothing derives from: ${orphans.join(', ')}.` : '');
  }
  const suspect = mine.filter((r) => r.suspect).map((r) => r.id);
  add('suspect', 'Every suspect requirement is confirmed', suspect.length === 0, suspect.length ? `Its parent changed; confirm or edit: ${suspect.join(', ')}.` : '');
  const ids = mine.map((r) => r.id);
  const known = new Set(all.map((r) => r.id));
  const dangling = mine.flatMap((r) => list(r.dependsOn).filter((id) => !known.has(id)));
  add('consistent', 'Consistent: ids are unique and dependencies exist', new Set(ids).size === ids.length && dangling.length === 0,
    dangling.length ? `Unknown dependency: ${dangling.join(', ')}.` : 'Two requirements share an id.');
  return rows;
}

const uncoveredIds = (feature) => list(feature.requirements)
  .filter((r) => r.level === 'software' && r.status !== 'dropped' && !list(feature.tasks).some((t) => list(t.satisfies).includes(r.id)))
  .map((r) => r.id);
const coveredRow = (label, uncovered) => ({ key: 'covered', label, ok: uncovered.length === 0, detail: uncovered.length ? `No task for: ${uncovered.join(', ')}.` : '' });

/** The checks on a plan: every software requirement is satisfied by a task. */
export function checkPlan(feature) {
  const tasks = list(feature.tasks);
  const idle = tasks.filter((t) => list(t.satisfies).length === 0).map((t) => t.id);
  const suspect = tasks.filter((t) => t.suspect).map((t) => t.id);
  return [
    { key: 'suspect', label: 'Every suspect task is confirmed', ok: suspect.length === 0, detail: suspect.length ? `Its requirement changed; confirm or replace: ${suspect.join(', ')}.` : '' },
    { key: 'tasks', label: 'At least one task', ok: tasks.length > 0, detail: 'Add a task.' },
    coveredRow('Every software requirement has a task', uncoveredIds(feature)),
    { key: 'traced', label: 'Every task satisfies a requirement', ok: idle.length === 0, detail: idle.length ? `Satisfies nothing: ${idle.join(', ')}.` : '' },
  ];
}

/** The checks on a card leaving Build: every task is done, and the tasks still cover the software requirements. */
export function checkBuild(feature) {
  const tasks = list(feature.tasks);
  const open = tasks.filter((t) => taskState(t) !== 'done').map((t) => `${t.id} (${taskStateLabel(t, 'dev').toLowerCase()})`);
  return [
    { key: 'tasks-done', label: 'Every task is done', ok: tasks.length > 0 && open.length === 0, detail: tasks.length ? open.join(', ') : 'There is no task.' },
    coveredRow('Every software requirement is covered', uncoveredIds(feature)),
  ];
}

const idsIn = (feature, owner, ...states) => list(feature.requirements)
  .filter((r) => r.status !== 'dropped' && resultLevel(r) === owner && states.includes(resultState(feature, r))).map((r) => r.id);
const withIds = (ids, lead) => (ids.length ? `${lead}: ${ids.join(', ')}.` : '');

/** The checks on a card leaving Verify: every system and software requirement has a result that is not a failure. */
export function checkVerify(feature) {
  const open = idsIn(feature, 'dev', 'todo', 'again');
  const failed = idsIn(feature, 'dev', 'failed');
  return [
    { key: 'checked', label: 'Every requirement has a result', ok: open.length === 0, detail: withIds(open, 'To verify') },
    { key: 'failed', label: 'No requirement is failed', ok: failed.length === 0, detail: withIds(failed, 'Failed') },
  ];
}

/** The checks on a card leaving Validate: every stakeholder requirement is accepted. */
export function checkAccept(feature) {
  const open = idsIn(feature, 'po', 'todo', 'again');
  const rejected = idsIn(feature, 'po', 'rejected');
  return [
    { key: 'decided', label: 'Every stakeholder requirement has a decision', ok: open.length === 0, detail: withIds(open, 'To decide') },
    { key: 'rejected', label: 'Every stakeholder requirement is accepted', ok: rejected.length === 0, detail: withIds(rejected, 'Not accepted') },
  ];
}

/** The checks a gate runs, by gate key. */
export function checkGate(gate, feature) {
  if (gate === 'agree-stakeholder') return checkSet(feature, ['business', 'stakeholder']);
  if (gate === 'agree-software') return checkSet(feature, ['system', 'software']);
  if (gate === 'create-tasks') return checkPlan(feature);
  if (gate === 'finish-build') return checkBuild(feature);
  if (gate === 'finish-verify') return checkVerify(feature);
  if (gate === 'accept') return checkAccept(feature);
  return [];
}

/** What a card shows: counts per level, the rule failures among its requirements, and the tasks by state. */
export function summarize(feature) {
  const all = list(feature.requirements).filter((r) => r.status !== 'dropped');
  const count = (level) => all.filter((r) => r.level === level).length;
  const toFix = all.filter((r) => r.status === 'draft' && failing(checkRequirement(r, all)).length > 0).length;
  const suspect = all.filter((r) => r.suspect).length + list(feature.tasks).filter((t) => t.suspect).length;
  const work = Object.fromEntries(TASK_STATES.map((s) => [s, list(feature.tasks).filter((t) => taskState(t) === s).length]));
  return { business: count('business'), stakeholder: count('stakeholder'), system: count('system'), software: count('software'), toFix, suspect, tasks: list(feature.tasks).length, work };
}
