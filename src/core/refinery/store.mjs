// src/core/refinery/store.mjs — Refinery (proof of concept): features, their requirements and tasks in one JSON file,
// <worca home>/refinery.json. A throwaway store: the real one is tables in the database. Every write re-reads the
// file (reading never writes: until the first write the sample board lives in memory only), so two tabs do not lose each other's edits; nothing here is safe against two server processes.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { worcaHome } from '../projects.mjs';
import { writeJsonAtomic } from '../json-atomic.mjs';
import { GATES, LEVELS, MODE_LABELS, SAMPLE_CARDS, SIZES, STATUSES, editableLevels, isSample, levelOf, projectLockedByRuns, reopenTarget, stageBefore, stageOf, taskEditable, taskState, taskStateLabel, tasksEditable, unsettledBy, untaskedBy, wasAgreed } from '../../shared/refinery/model.mjs';
import { checkGate } from '../../shared/refinery/checks.mjs';
import { EVIDENCE_MAX, RESULT_STAGE, below, gapsBelow, resultLevel, resultProblem, resultState, retireResult, withResult } from '../../shared/refinery/verification.mjs';
import { checkStored, editStoredChange, previewProposal, splitStored, validateProposal } from '../../shared/refinery/proposal.mjs';
import { ANSWER_MAX, QUESTIONS_MAX, QUESTION_TEXT_MAX, openQuestions } from '../../shared/refinery/question.mjs';
import { seedFeatures } from './seed.mjs';

export class RefineryError extends Error {
  constructor(message, status = 400, code = null) {
    super(message);
    this.name = 'RefineryError';
    this.status = status;
    if (code) this.code = code;
  }
}

const file = () => join(worcaHome(), 'refinery.json');
const REQ_FIELDS = ['statement', 'type', 'owner', 'source', 'priority', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion'];
const LIST_FIELDS = ['derivesFrom', 'dependsOn'];
const TEXT_MAX = 4000;
const NOTE_MAX = 500;
const BRANCH_MAX = 200;

function read() {
  try {
    const data = JSON.parse(readFileSync(file(), 'utf8'));
    if (data && Array.isArray(data.features)) return data;
  } catch { /* first use, or unreadable: start from the sample */ }
  const data = { version: 1, next: 0, features: seedFeatures() };
  data.next = Math.max(0, ...data.features.map((f) => f.n)) + 1;
  return data;
}

/** What a `mutate` callback answers when it changed nothing: the file is then left alone. */
class Unchanged { constructor(value) { this.value = value; } }
const unchanged = (value) => new Unchanged(value);

function mutate(fn) {
  const data = read();
  const result = fn(data);
  if (result instanceof Unchanged) return result.value;
  writeJsonAtomic(file(), data);
  return result;
}

// A card whose run is being started (in memory, one server process): what could lose that run waits.
const held = new Set();
/** Mark card `n` as starting a run. Returns the release. */
export function holdCard(n) {
  const key = Number(n);
  if (held.has(key)) throw new RefineryError('A start is already in progress for this card.', 409, 'START_IN_PROGRESS');
  held.add(key);
  return () => { held.delete(key); };
}
const refuseHeld = (isHeld) => { if (isHeld) throw new RefineryError('A start is in progress for this card.', 409); };

const text = (v, name) => {
  if (typeof v !== 'string') throw new RefineryError(`${name} must be text`);
  if (v.length > TEXT_MAX) throw new RefineryError(`${name} is longer than ${TEXT_MAX} characters`);
  return v.trim();
};
const idList = (v, name) => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.length > 40)) throw new RefineryError(`${name} must be a list of ids`);
  return [...new Set(v)];
};
const event = (f, who, what) => { f.events.push({ at: new Date().toISOString(), who: who || 'someone', what }); };
const find = (data, n) => {
  const f = data.features.find((x) => x.n === Number(n));
  if (!f) throw new RefineryError('No such feature', 404);
  return f;
};
const modeOf = (mode) => {
  if (mode !== 'po' && mode !== 'dev') throw new RefineryError('mode must be po or dev');
  return mode;
};
const taskOf = (f, id) => {
  const t = f.tasks.find((x) => x.id === id);
  if (!t) throw new RefineryError('No such task', 404);
  return t;
};
const devOnly = (mode, message) => { if (modeOf(mode) !== 'dev') throw new RefineryError(message, 403); };

export function listFeatures() { return read().features; }

/** Put the sample cards that are not on the board back, as new. Every card that is there stays as it is. */
export function addSample() {
  return mutate((data) => {
    const missing = seedFeatures().filter((s) => !data.features.some((f) => f.n === s.n));
    if (!missing.length) return unchanged(data.features);
    data.features = [...missing, ...data.features];
    data.next = Math.max(data.next, ...data.features.map((f) => f.n + 1));
    return data.features;
  });
}

/** Take the sample cards off the board, whatever was done with them. The cards people added stay, and so does `next`. */
export function removeSample() {
  refuseHeld(SAMPLE_CARDS.some((n) => held.has(n)));
  return mutate((data) => {
    const own = data.features.filter((f) => !isSample(f));
    if (own.length === data.features.length) return unchanged(data.features);
    data.features = own;
    return data.features;
  });
}

export function createFeature({ title, need, who }) {
  const t = text(title ?? '', 'title');
  if (!t) throw new RefineryError('Give the need a title');
  return mutate((data) => {
    const f = { n: data.next++, title: t, need: text(need ?? '', 'need'), stage: 'need', poOwner: who || '', devOwner: '', seq: {}, requirements: [], tasks: [], events: [] };
    event(f, who, 'Need added');
    data.features.push(f);
    return f;
  });
}

export function updateFeature(n, { title, need, mode, who }) {
  if (modeOf(mode) !== 'po') throw new RefineryError('Only the PO edits the need', 403);
  return mutate((data) => {
    const f = find(data, n);
    if (!editableLevels('po', f.stage).length) throw new RefineryError('The need is agreed and closed in the proof of concept', 409);
    if (title !== undefined) { const t = text(title, 'title'); if (!t) throw new RefineryError('Give the need a title'); f.title = t; }
    if (need !== undefined) f.need = text(need, 'need');
    return f;
  });
}

/** Write the given fields; answers whether anything changed. */
function applyRequirement(r, body) {
  const before = JSON.stringify([...REQ_FIELDS, ...LIST_FIELDS].map((k) => r[k]));
  for (const k of REQ_FIELDS) if (body[k] !== undefined) r[k] = text(body[k], k);
  for (const k of LIST_FIELDS) if (body[k] !== undefined) r[k] = idList(body[k], k);
  return JSON.stringify([...REQ_FIELDS, ...LIST_FIELDS].map((k) => r[k])) !== before;
}

/** What traces directly to `r` may no longer hold: the requirements derived from it and the tasks that satisfy it. */
function markSuspect(f, r) {
  for (const x of f.requirements) if (x !== r && x.status !== 'dropped' && (x.derivesFrom || []).includes(r.id)) x.suspect = true;
  for (const t of f.tasks) if ((t.satisfies || []).includes(r.id)) t.suspect = true;
}

/**
 * Where a card lands after a gate that would put it in `to`. A reopened card goes forward again to the stage it was
 * reopened from, and stops at the first stage whose own gate would not pass now, so the work that needs a second
 * look is the next thing somebody sees.
 */
function landing(f, to) {
  const from = f.reopened && f.reopened.from;
  if (!from) return to;
  let stage = to;
  while (stageBefore(stage, from)) {
    if (stage === 'ready') { if (!f.devOwner) break; stage = 'software'; continue; }
    if (stage === 'software') {
      const draft = f.requirements.some((r) => levelOf(r.level).mode === 'dev' && r.status === 'draft');
      if (draft || checkGate('agree-software', f).some((c) => !c.ok)) break;
      stage = 'plan'; continue;
    }
    if (stage === 'plan') { if (checkGate('create-tasks', f).some((c) => !c.ok)) break; stage = 'build'; continue; }
    if (stage === 'build') { if (checkGate('finish-build', f).some((c) => !c.ok)) break; stage = 'verify'; continue; }
    if (stage === 'verify') { if (checkGate('finish-verify', f).some((c) => !c.ok)) break; stage = 'validate'; continue; }
    stage = from;   // validate and later: nothing in the proof of concept holds a card there
  }
  return stage;
}

function openLevel(f, level, mode) {
  if (!levelOf(level)) throw new RefineryError('Unknown level');
  if (!editableLevels(modeOf(mode), f.stage).includes(level)) {
    throw new RefineryError(`${levelOf(level).label}s cannot be changed by this mode at this stage`, 409);
  }
}

export function addRequirement(n, { level, mode, who, ...body }) {
  return mutate((data) => {
    const f = find(data, n);
    openLevel(f, level, mode);
    f.seq[level] = (f.seq[level] || 0) + 1;
    const r = { id: `${levelOf(level).prefix}-${f.n}-${f.seq[level]}`, level, statement: '', type: 'Functional', version: 1, owner: who || '', source: '', priority: 'Medium',
      rationale: '', risk: '', difficulty: '', acceptance: '', method: '', criterion: '', status: 'draft', derivesFrom: [], dependsOn: [] };
    applyRequirement(r, body);
    f.requirements.push(r);
    if (f.stage === 'need') f.stage = 'stakeholder';
    event(f, who, `${r.id} added`);
    return f;
  });
}

export function updateRequirement(n, id, { mode, who, ...body }) {
  return mutate((data) => {
    const f = find(data, n);
    const r = f.requirements.find((x) => x.id === id);
    if (!r) throw new RefineryError('No such requirement', 404);
    openLevel(f, r.level, mode);
    if (body.confirm === true) {   // "still holds": the parent changed and this one needs no change
      if (r.suspect) { delete r.suspect; event(f, who, `${r.id} confirmed: still holds`); }
      return f;
    }
    const agreed = r.status !== 'draft';
    if (!applyRequirement(r, body)) return f;
    delete r.suspect;
    if (agreed) {   // a change to an agreed requirement is a new version, back in draft until the next agreement
      if (r.agreedVersion === undefined) r.agreedVersion = r.version;
      r.version += 1;
      r.status = STATUSES[0];
      retireResult(r);
      markSuspect(f, r);
      event(f, who, `${r.id} changed: version ${r.version}`);
    } else event(f, who, `${r.id} changed`);
    return f;
  });
}

export function removeRequirement(n, id, { mode, who }) {
  return mutate((data) => {
    const f = find(data, n);
    const r = f.requirements.find((x) => x.id === id);
    if (!r) throw new RefineryError('No such requirement', 404);
    openLevel(f, r.level, mode);
    if (wasAgreed(r)) throw new RefineryError('Dropping an agreed requirement is not in the proof of concept', 409);
    f.requirements = f.requirements.filter((x) => x !== r);
    for (const x of f.requirements) x.derivesFrom = (x.derivesFrom || []).filter((p) => p !== id);
    event(f, who, `${id} removed`);
    return f;
  });
}

function applyTask(t, body) {
  if (body.title !== undefined) t.title = text(body.title, 'title');
  if (body.description !== undefined) t.description = text(body.description, 'description');
  if (body.size !== undefined) { if (!SIZES.includes(body.size)) throw new RefineryError('size must be S, M or L'); t.size = body.size; }
  if (body.satisfies !== undefined) t.satisfies = idList(body.satisfies, 'satisfies');
}

export function saveTask(n, id, { mode, who, remove, confirm, rebuild, ...body }) {
  return mutate((data) => {
    const f = find(data, n);
    const plainEdit = !!id && !remove && confirm !== true && rebuild !== true;
    const notPlan = new RefineryError('Tasks are written by the developer while the card is in Plan', 409);
    if (!plainEdit && !tasksEditable(modeOf(mode), f.stage)) throw notPlan;
    if (id) {
      const t = taskOf(f, id);
      if (plainEdit) {
        refuseHeld(held.has(f.n));
        if (f.stage === 'build' && (t.run || t.runs?.length || t.done)) throw new RefineryError(`${id} has started: a task is edited before its work starts.`, 409);
        if (!taskEditable(modeOf(mode), f.stage, t)) throw notPlan;
      }
      if (remove) {
        refuseHeld(held.has(f.n));
        if (t.run || t.runs?.length) throw new RefineryError('A task that has a run is not removed.', 409);
        f.tasks = f.tasks.filter((x) => x !== t);
        event(f, who, `${id} removed`);
        return f;
      }
      if (rebuild === true) {
        refuseHeld(held.has(f.n));
        if (!t.done) throw new RefineryError('Only a done task can be built again.', 409);
        if (t.run) { t.runs = [...(t.runs || []), t.run]; delete t.run; }
        delete t.done;
        delete t.suspect;
        event(f, who, `${id}: to be built again`);
        return f;
      }
      if (confirm === true) { if (t.suspect) { delete t.suspect; event(f, who, `${id} confirmed: still holds`); } return f; }
      const before = { ...t };
      const tasksBefore = f.tasks.map((x) => ({ ...x }));
      applyTask(t, body);
      if (f.stage === 'build') {
        if (!t.satisfies.length) throw new RefineryError('A task has to satisfy a software requirement.', 409);
        const bare = untaskedBy(f.requirements, tasksBefore, f.tasks);
        if (bare.length) throw new RefineryError(`Every software requirement needs a task: ${bare.join(', ')} would have none.`, 409);
      }
      if (unsettledBy(before, t)) t.suspect = true;
      return f;
    }
    f.seq.task = (f.seq.task || 0) + 1;
    const t = { id: `T-${f.n}-${f.seq.task}`, title: '', description: '', size: 'M', satisfies: [] };
    applyTask(t, body);
    if (!t.title) throw new RefineryError('Give the task a title');
    f.tasks.push(t);
    event(f, who, `${t.id} added`);
    return f;
  });
}

/** Pass a gate: refused with the failing checks while one fails. Agreeing marks that mode's draft requirements agreed. */
export function passGate(n, gate, { mode, who }) {
  const g = GATES[gate];
  if (!g) throw new RefineryError('Unknown gate');
  if (modeOf(mode) !== g.mode) throw new RefineryError(`"${g.label}" belongs to the ${g.mode === 'po' ? 'PO' : 'developer'}`, 403);
  return mutate((data) => {
    const f = find(data, n);
    if (!g.from.includes(f.stage)) throw new RefineryError(`"${g.label}" is not open at this stage`, 409);
    const open = checkGate(gate, f).filter((c) => !c.ok);
    if (open.length) {
      const err = new RefineryError(`Not yet: ${open.map((c) => c.label).join('; ')}`, 422);
      err.checks = open;
      throw err;
    }
    if (gate === 'agree-stakeholder' || gate === 'agree-software') {
      const levels = LEVELS.filter((l) => l.mode === g.mode).map((l) => l.key);
      for (const r of f.requirements) if (levels.includes(r.level) && r.status === 'draft') { r.status = STATUSES[1]; r.agreedVersion = r.version; }
    }
    if (gate === 'pick-up') f.devOwner = who || 'Developer';
    f.stage = landing(f, g.to);
    if (gate === 'finish-build' || f.stage !== 'build') delete f.auto;
    if (f.reopened && !stageBefore(f.stage, f.reopened.from)) delete f.reopened;   // back where it was
    event(f, who, g.label);
    return f;
  });
}

/**
 * Send a card back so an agreed level can be changed or added to. Nothing is thrown away: the requirements and
 * tasks stay, and the card remembers the stage it came from so the next agreement can return it there.
 */
export function reopen(n, { mode, who, why }) {
  const reason = text(why ?? '', 'why');
  if (!reason) throw new RefineryError('Say why it is reopened');
  return mutate((data) => {
    const f = find(data, n);
    const to = reopenTarget(modeOf(mode), f.stage);
    if (!to) throw new RefineryError('There is nothing agreed for this mode to reopen at this stage', 409);
    refuseHeld(held.has(f.n));
    const from = f.reopened && stageBefore(f.stage, f.reopened.from) ? f.reopened.from : f.stage;
    const leftBuild = f.stage === 'build';
    f.reopened = { from, to, who: who || '', why: reason, at: new Date().toISOString() };
    f.stage = to;
    event(f, who, `Reopened from ${stageOf(from).label}: ${reason}`);
    if (leftBuild && f.auto) autoTurnedOff(f, who, 'The card left Build.', 'The card left Build');
    return f;
  });
}

/** Run in order stops by itself: the card keeps why, the timeline says it. */
function autoTurnedOff(f, who, why, said, at = new Date().toISOString()) {
  delete f.auto;
  f.autoOff = { why, at };
  event(f, who, `Tasks run in order: off (${said})`);
}

export function setProject(n, { project, startBranch, mode, who }, { lookup }) {
  devOnly(mode, 'Only the developer picks the project');
  return mutate((data) => {
    const f = find(data, n);
    refuseHeld(held.has(f.n));
    if (f.stage !== 'plan' && f.stage !== 'build') throw new RefineryError('The project is picked in Plan or Build.', 409);
    if (projectLockedByRuns(f)) throw new RefineryError('The project cannot change after work has started.', 409);
    const found = typeof project === 'string' ? lookup(project) : null;
    if (!found) throw new RefineryError('No such project in Worca.');
    if (found.vcs !== 'git') throw new RefineryError('Refinery needs a git project.');
    const branch = startBranch ?? '';
    if (typeof branch !== 'string' || branch.trim().length > BRANCH_MAX) throw new RefineryError(`The start branch must be text of at most ${BRANCH_MAX} characters.`);
    const said = f.project && f.project.key !== found.key ? `Project changed: ${f.project.name} → ${found.name}` : `Project set: ${found.name}`;
    f.project = { key: found.key, name: found.name };
    if (branch.trim()) f.startBranch = branch.trim(); else delete f.startBranch;
    event(f, who, said);
    return f;
  });
}

/** A new run of a task, in one write: the run before it moves to the history. The rules are work.mjs's, under its hold. */
export function recordStart(n, taskId, run, { who } = {}) {
  return mutate((data) => {
    const f = find(data, n);
    const t = taskOf(f, taskId);
    if (t.run) t.runs = [...(t.runs || []), t.run];
    t.run = run;
    event(f, who, `${taskId}: work started`);
    return f;
  });
}

const ENDED = new Set(['done', 'error', 'stopped']);
const ENDING_SAYS = Object.freeze({ done: 'run done', error: 'run failed', stopped: 'run stopped', paused: 'run paused', interrupted: 'run paused' });

/**
 * News of a task's newest run, matched by run id or pipeline id (a resumed run has a new run id). Writes only what
 * differs and never throws for a card, task or run it does not know.
 * @returns {{changed: boolean, became: string|null, autoOn: boolean, gone: boolean}} `became`: the status it moved to
 */
export function recordRunEvent(n, taskId, key, patch) {
  return mutate((data) => {
    const f = data.features.find((x) => x.n === Number(n));
    const t = f?.tasks.find((x) => x.id === taskId);
    const none = () => unchanged({ changed: false, became: null, autoOn: !!f?.auto, gone: !t });
    const run = t?.run;
    if (!run || !((key.runId && run.runId === key.runId) || (key.pipelineId && run.pipelineId === key.pipelineId))) return none();
    // A stray launch error does not end a paused run (ui/server.mjs keeps it paused too).
    const ignored = patch.launchError && (run.status === 'paused' || run.status === 'pausing');
    const became = patch.status && !ignored && patch.status !== run.status ? patch.status : null;
    const facts = ['pipelineId', 'branch', 'runId'].filter((k) => patch[k] && patch[k] !== run[k]);
    if (!became && !facts.length) return none();
    for (const k of facts) run[k] = patch[k];
    if (became) {
      const at = patch.at || new Date().toISOString();
      run.status = became;
      if (ENDED.has(became)) run.endedAt = at; else delete run.endedAt;
      if (became === 'done') t.done ||= { how: 'run', by: run.startedBy, at };
      if (Object.hasOwn(ENDING_SAYS, became)) event(f, run.startedBy, `${taskId}: ${ENDING_SAYS[became]}`);
      if (Object.hasOwn(ENDING_SAYS, became) && became !== 'done' && f.auto) autoTurnedOff(f, run.startedBy, `${taskId} did not finish.`, `${taskId} did not finish`, at);
    }
    return { changed: true, became, autoOn: !!f.auto, gone: false };
  });
}

export function markDone(n, taskId, { note, undo, mode, who }) {
  devOnly(mode, 'Only the developer marks a task done');
  return mutate((data) => {
    const f = find(data, n);
    refuseHeld(held.has(f.n));
    if (f.stage !== 'build') throw new RefineryError('Tasks are marked done in Build.', 409);
    const t = taskOf(f, taskId);
    if (undo === true) {
      if (t.done?.how !== 'hand') throw new RefineryError('Only a task done by hand can be undone.', 409);
      delete t.done;
      event(f, who, `${taskId}: not done after all`);
      return f;
    }
    if (!['todo', 'failed'].includes(taskState(t))) throw new RefineryError(`${taskId} is ${taskStateLabel(t, 'dev').toLowerCase()}.`, 409);
    const said = typeof note === 'string' ? note.trim() : '';
    if (!said || said.length > NOTE_MAX) throw new RefineryError(`Say what was done and where (up to ${NOTE_MAX} characters).`);
    t.done = { how: 'hand', by: who || 'someone', at: new Date().toISOString(), note: said };
    event(f, who, `${taskId}: done by hand`);
    return f;
  });
}

/** "Run the tasks in order": the switch alone. `why` is given when it turns itself off. */
export function setAuto(n, { on, mode, who, actor, why }) {
  devOnly(mode, 'Only the developer runs the tasks in order');
  return mutate((data) => {
    const f = find(data, n);
    if (f.stage !== 'build') throw new RefineryError('Tasks run in order only in Build.', 409);
    if (on) {
      if (!f.project) throw new RefineryError('Pick the project first.', 409);
      f.auto = { by: who || 'someone', actor: actor ?? null, at: new Date().toISOString() };
      delete f.autoOff;
      event(f, who, 'Tasks run in order: on');
      return f;
    }
    if (!f.auto) return unchanged(f);
    if (why) autoTurnedOff(f, who, why, why);
    else { delete f.auto; event(f, who, 'Tasks run in order: off'); }
    return f;
  });
}

/** Every task's newest run, for following it. Reads only. */
export function workIndex() {
  return read().features.flatMap((f) => f.tasks.filter((t) => t.run)
    .map((t) => ({ n: f.n, taskId: t.id, runId: t.run.runId, pipelineId: t.run.pipelineId || null, status: t.run.status })));
}

/**
 * Apply a Chat proposal (the stored card's `feature`, `summary`, `changes` and `warnings`): all of it in one write, or nothing.
 * It is validated again against the card as it is now. It never passes a gate or reopens; the one removal it writes is
 * a remove_requirement the person applied. Synchronous: there is no await between the check and the write.
 * @param {number} n @param {object} stored @param {{who: string | ((mode: 'po'|'dev') => string)}} opts
 * @returns {{feature: object, written: string[]}}
 */
export function applyProposal(n, stored, { who } = {}) {
  const whoOf = typeof who === 'function' ? who : (mode) => who || MODE_LABELS[mode];
  return mutate((data) => {
    const f = find(data, n);
    refuseHeld(held.has(f.n));
    const { reasons, result } = checkStored(f, stored, { who: whoOf });
    if (reasons.length) throw refused(reasons);
    const versioned = new Set(f.requirements.filter((r) => r.status !== 'draft').map((r) => r.id));
    const { requirements, tasks, seq, stage, title, need } = result.next;
    Object.assign(f, { requirements, tasks, seq, stage, title, need });
    if (Array.isArray(result.next.questions)) {
      const known = new Set((f.questions || []).map((q) => q.id));
      const now = new Date().toISOString();
      const before = new Map((f.questions || []).map((q) => [q.id, q.answer?.text ?? '']));
      f.questions = result.next.questions.map((q) => {
        if (!known.has(q.id)) return { ...q, at: now };
        return q.answer && q.answer.text !== before.get(q.id) ? { ...q, answer: { ...q.answer, at: now } } : q;
      });
    }
    const written = result.changes.map((c) => {
      const by = whoOf(c.mode);
      if (c.op === 'edit_need') { event(f, by, 'Need changed (proposed in Chat)'); return 'need'; }
      if (c.op === 'add_question') { event(f, by, `${c.id} passed to the developer`); return c.id; }
      if (c.op === 'answer_question') { event(f, by, `${c.id} answered (proposed in Chat)`); return c.id; }
      if (c.op === 'remove_requirement') { event(f, by, `${c.id} removed (proposed in Chat)`); return c.id; }
      if (c.op === 'record_result') {   // `at` was null in the preview: stamped here, one after the other, so no two tie
        const r = f.requirements.find((x) => x.id === c.id);
        r.result.at = stamp(f);
        event(f, by, `${c.id} ${resultWhat(c.outcome, r.result.gaps || [])} (proposed in Chat)`);
        return c.id;
      }
      let what = c.op.startsWith('add_') ? 'added' : 'changed';
      if (c.op === 'edit_requirement' && versioned.delete(c.id)) what = `changed: version ${f.requirements.find((r) => r.id === c.id).version}`;
      event(f, by, `${c.id} ${what} (proposed in Chat)`);
      return c.id;
    });
    return { feature: f, written };
  });
}

const refused = (reasons, code = null) => {
  const err = new RefineryError(reasons.join(' '), 409, code);
  err.reasons = reasons;
  return err;
};

/**
 * The card a person's edit of one proposed change makes: checked like Apply (on the unedited card first, so a row that
 * moved on the board is still noticed), edited, validated again and previewed. Writes nothing.
 * @returns {object} the new stored card: `edited: true`, `result: null`, `then` kept
 */
export function reviseProposal(n, stored, { index, set } = {}) {
  const f = find(read(), n);
  const stop = (reasons) => refused(reasons, 'REFINERY_EDIT_REFUSED');
  const first = checkStored(f, stored);
  if (first.reasons.length) throw stop(first.reasons);
  const edit = editStoredChange(stored, index, set);
  if (!edit.ok) throw stop(edit.errors);
  const { raw } = splitStored(edit.stored);
  const result = validateProposal(f, { ...raw, feature: f.n });
  if (!result.ok) throw stop(result.errors);
  return { ...previewProposal(f, result), ...(stored.then ? { then: stored.then } : {}), edited: true, result: null };
}

/**
 * Pass a question to the developer: an open question stored on the feature. It blocks no gate.
 * @returns {{feature: object, question: object}}
 */
export function addQuestion(n, { text: raw, about = null, who } = {}) {
  return mutate((data) => {
    const f = find(data, n);
    if (f.stage === 'done') throw new RefineryError('A done card takes no new question.', 409, 'FEATURE_DONE');
    const t = typeof raw === 'string' ? raw.trim() : '';
    if (!t || t.length > QUESTION_TEXT_MAX) throw new RefineryError(`Write the question in 1–${QUESTION_TEXT_MAX} characters.`);
    if (openQuestions(f).length >= QUESTIONS_MAX) throw new RefineryError(`Card #${f.n} already has ${QUESTIONS_MAX} open questions for the developer.`, 409, 'QUESTIONS_FULL');
    f.seq = f.seq || {};
    f.seq.question = (f.seq.question || 0) + 1;
    const question = { id: `Q-${f.n}-${f.seq.question}`, text: t, about: about || null, by: who || 'PO', at: new Date().toISOString(), answer: null };
    f.questions = [...(Array.isArray(f.questions) ? f.questions : []), question];
    event(f, who, `${question.id} passed to the developer`);
    return { feature: f, question };
  });
}

/** The developer answers a question, from Ready for development to Validate. Answering again replaces the answer. */
export function answerQuestion(n, id, { text: raw, mode, who } = {}) {
  return mutate((data) => {
    const f = find(data, n);
    devOnly(mode, 'Only the developer answers a question.');
    if (stageBefore(f.stage, 'ready') || f.stage === 'done') throw new RefineryError('Questions are answered from Ready for development to Validate.', 409);
    const q = (Array.isArray(f.questions) ? f.questions : []).find((x) => x.id === id);
    if (!q) throw new RefineryError('No such question', 404);
    const t = typeof raw === 'string' ? raw.trim() : '';
    if (!t || t.length > ANSWER_MAX) throw new RefineryError(`Write an answer (up to ${ANSWER_MAX} characters).`);
    if (q.answer && q.answer.text === t) return unchanged(f);
    q.answer = { text: t, by: who || 'Developer', at: new Date().toISOString() };
    event(f, who, `${q.id} answered`);
    return f;
  });
}

/** A result stamp later than every result already on the card, so "newer" is never a tie. */
function stamp(f) {
  const latest = Math.max(0, ...f.requirements.map((r) => (r.result ? Date.parse(r.result.at) || 0 : 0)));
  return new Date(Math.max(Date.now(), latest + 1)).toISOString();
}

const OWNER_WORDS = { dev: 'Developer', po: 'PO' };
/** What History says happened: `outcome`, and for an accept the gaps it accepted. */
const resultWhat = (outcome, gaps) => ({ passed: 'verified', failed: 'failed verification', gap: 'recorded as a gap', accepted: gaps.length ? `accepted with a gap: ${gaps.join(', ')}` : 'accepted', rejected: 'not accepted' }[outcome]);

/** The developer (system, software) or the PO (stakeholder) records what they saw on one requirement. */
export function recordResult(n, id, { outcome, evidence, gaps, mode, who }) {
  modeOf(mode);
  return mutate((data) => {
    const f = find(data, n);
    const r = f.requirements.find((x) => x.id === id);
    if (!r) throw new RefineryError('No such requirement', 404);
    const owner = resultLevel(r);
    if (!owner) throw new RefineryError(resultProblem(f, r, { outcome, evidence }), 400);
    if (mode !== owner) throw new RefineryError(`Results on ${levelOf(r.level).label.toLowerCase()}s are recorded by the ${OWNER_WORDS[owner]}.`, 403);
    if (f.stage !== RESULT_STAGE[owner]) throw new RefineryError(`Results on ${levelOf(r.level).label.toLowerCase()}s are recorded in ${owner === 'dev' ? 'Verify' : 'Validate'}.`, 409);
    const problem = resultProblem(f, r, { outcome, evidence });
    if (problem) throw new RefineryError(problem, 400);
    let listed = [];
    if (outcome === 'accepted') {
      listed = gaps === undefined ? [] : idList(gaps, 'gaps');
      const now = gapsBelow(f, id).map((x) => x.id);
      if (listed.length !== now.length || listed.some((g) => !now.includes(g))) {
        throw new RefineryError(`The gaps below ${id} changed. Look at them again.`, 409, 'GAPS_CHANGED');
      }
    }
    const said = typeof evidence === 'string' ? evidence.trim() : '';
    const by = who || MODE_LABELS[mode];
    withResult(r, { outcome, evidence: said, ...(owner === 'dev' ? { method: r.method } : {}), version: r.version, by, at: stamp(f), ...(listed.length ? { gaps: listed } : {}) });
    event(f, who, `${id} ${resultWhat(outcome, listed)}`);
    return f;
  });
}

/** Fix in Build: one new task at the end for each failed requirement, and the card goes back to Build. */
export function fixInBuild(n, { ids, mode, who }) {
  devOnly(mode, 'Only the developer sends a fix to Build.');
  return mutate((data) => {
    const f = find(data, n);
    if (f.stage !== 'verify') throw new RefineryError('Fix in Build is pressed in Verify.', 409);
    if (!Array.isArray(ids) || !ids.length) throw new RefineryError('Name the failed requirements to fix.');
    const wanted = idList(ids, 'ids');
    const rows = wanted.map((id) => {
      const r = f.requirements.find((x) => x.id === id && x.status !== 'dropped');
      if (!r) throw new RefineryError('No such requirement', 404);
      if (resultLevel(r) !== 'dev') throw new RefineryError(`${id} is not a system or software requirement.`);
      return r;
    });
    const notFailed = rows.filter((r) => resultState(f, r) !== 'failed').map((r) => r.id);
    if (notFailed.length) {
      const err = new RefineryError(`${notFailed.join(', ')} ${notFailed.length === 1 ? 'has' : 'have'} not failed its verification.`, 409);
      err.ids = notFailed;
      throw err;
    }
    const plan = rows.map((r) => {
      const satisfies = r.level === 'software' ? [r.id] : below(f, r.id).requirements.filter((x) => x.level === 'software').map((x) => x.id);
      if (!satisfies.length) throw new RefineryError(`No software requirement derives from ${r.id}: reopen the software requirements.`, 409);
      return { r, satisfies };
    });
    for (const { r, satisfies } of plan) {
      f.seq.task = (f.seq.task || 0) + 1;
      const id = `T-${f.n}-${f.seq.task}`;
      f.tasks.push({ id, title: `Fix ${r.id}: ${r.statement}`.slice(0, 120), size: 'S', satisfies,
        description: `${r.id} failed its verification: ${r.result.evidence}\nKeep what the other tasks built.` });
      event(f, who, `Back to Build: ${id} fixes ${r.id}`);
    }
    f.stage = 'build';
    return f;
  });
}

/** The PO sends the feature back: every software requirement below a not accepted stakeholder requirement fails. */
export function sendBack(n, { mode, who }) {
  if (modeOf(mode) !== 'po') throw new RefineryError('Only the PO sends the feature back.', 403);
  return mutate((data) => {
    const f = find(data, n);
    if (f.stage !== 'validate') throw new RefineryError('The feature is sent back from Validate.', 409);
    const rejected = f.requirements.filter((r) => r.status !== 'dropped' && r.level === 'stakeholder' && resultState(f, r) === 'rejected');
    if (!rejected.length) throw new RefineryError('No stakeholder requirement is not accepted.', 409);
    const reasons = new Map();   // target -> [parts], in requirement order
    for (const s of rejected) {
      const under = below(f, s.id).requirements;
      const soft = under.filter((x) => x.level === 'software');
      for (const t of soft.length ? soft : under.filter((x) => x.level === 'system')) {
        reasons.set(t, [...(reasons.get(t) || []), { id: s.id, text: `${s.id} was not accepted: ${s.result.evidence}` }]);
      }
    }
    const at = stamp(f);
    const by = who || MODE_LABELS.po;
    for (const [t, parts] of reasons) {
      withResult(t, { outcome: 'failed', evidence: parts.map((p) => p.text).join('; ').slice(0, EVIDENCE_MAX), method: t.method, version: t.version, by, at, rejected: parts[0].id });
    }
    f.stage = 'verify';
    event(f, who, `Sent back to the developer: ${rejected.map((r) => r.id).join(', ')} not accepted`);
    return f;
  });
}
