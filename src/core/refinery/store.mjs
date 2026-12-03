// src/core/refinery/store.mjs — Refinery (proof of concept): features, their requirements and tasks in one JSON file,
// <worca home>/refinery.json. A throwaway store: the real one is tables in the database. Every write re-reads the
// file (reading never writes: until the first write the sample board lives in memory only), so two tabs do not lose each other's edits; nothing here is safe against two server processes.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { worcaHome } from '../projects.mjs';
import { writeJsonAtomic } from '../json-atomic.mjs';
import { GATES, LEVELS, MODE_LABELS, SIZES, STATUSES, editableLevels, levelOf, reopenTarget, stageBefore, stageOf, tasksEditable } from '../../shared/refinery/model.mjs';
import { checkGate } from '../../shared/refinery/checks.mjs';
import { splitStored, validateProposal } from '../../shared/refinery/proposal.mjs';
import { seedFeatures } from './seed.mjs';

export class RefineryError extends Error {
  constructor(message, status = 400) { super(message); this.name = 'RefineryError'; this.status = status; }
}

const file = () => join(worcaHome(), 'refinery.json');
const REQ_FIELDS = ['statement', 'type', 'owner', 'source', 'priority', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion'];
const LIST_FIELDS = ['derivesFrom', 'dependsOn'];
const TEXT_MAX = 4000;

function read() {
  try {
    const data = JSON.parse(readFileSync(file(), 'utf8'));
    if (data && Array.isArray(data.features)) return data;
  } catch { /* first use, or unreadable: start from the sample */ }
  const data = { version: 1, next: 0, features: seedFeatures() };
  data.next = Math.max(0, ...data.features.map((f) => f.n)) + 1;
  return data;
}

function mutate(fn) {
  const data = read();
  const result = fn(data);
  writeJsonAtomic(file(), data);
  return result;
}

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

export function listFeatures() { return read().features; }

export function resetSample() {
  return mutate((data) => {
    data.features = seedFeatures();
    data.next = Math.max(0, ...data.features.map((f) => f.n)) + 1;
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

/** A requirement that has been agreed at least once: it is changed by version, never removed. */
const wasAgreed = (r) => r.status !== 'draft' || r.agreedVersion !== undefined;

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
    stage = from;   // build and later: nothing in the proof of concept holds a card there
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

export function saveTask(n, id, { mode, who, remove, confirm, ...body }) {
  return mutate((data) => {
    const f = find(data, n);
    if (!tasksEditable(modeOf(mode), f.stage)) throw new RefineryError('Tasks are written by the developer while the card is in Plan', 409);
    if (id) {
      const t = f.tasks.find((x) => x.id === id);
      if (!t) throw new RefineryError('No such task', 404);
      if (remove) { f.tasks = f.tasks.filter((x) => x !== t); event(f, who, `${id} removed`); return f; }
      if (confirm === true) { if (t.suspect) { delete t.suspect; event(f, who, `${id} confirmed: still holds`); } return f; }
      applyTask(t, body);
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
    const from = f.reopened && stageBefore(f.stage, f.reopened.from) ? f.reopened.from : f.stage;
    f.reopened = { from, to, who: who || '', why: reason, at: new Date().toISOString() };
    f.stage = to;
    event(f, who, `Reopened from ${stageOf(from).label}: ${reason}`);
    return f;
  });
}

/** The reasons a stored `before` no longer matches the card: somebody changed the row since the proposal was made. */
function staleReasons(f, changes, befores) {
  const out = [];
  changes.forEach((c, i) => {
    const before = befores[i];
    if (!before) return;
    const target = c.op === 'edit_need' ? f : (c.op === 'edit_task' ? f.tasks : f.requirements).find((x) => x.id === c.id);
    if (!target) return;   // gone: the validation names it
    if (Object.entries(before).some(([k, v]) => JSON.stringify(target[k] ?? (Array.isArray(v) ? [] : '')) !== JSON.stringify(v))) {
      out.push(`${c.op === 'edit_need' ? 'The need' : c.id} changed since this was proposed.`);
    }
  });
  return [...new Set(out)];
}

/**
 * Apply a Chat proposal (the stored card's `feature`, `summary`, `changes` and `warnings`): all of it in one write, or nothing.
 * It is validated again against the card as it is now. It never passes a gate, reopens or removes. Synchronous: there
 * is no await between the check and the write.
 * @param {number} n @param {object} stored @param {{who: string | ((mode: 'po'|'dev') => string)}} opts
 * @returns {{feature: object, written: string[]}}
 */
export function applyProposal(n, stored, { who } = {}) {
  const whoOf = typeof who === 'function' ? who : (mode) => who || MODE_LABELS[mode];
  return mutate((data) => {
    const f = find(data, n);
    const { raw, befores } = splitStored(stored);
    const result = validateProposal(f, { ...raw, feature: f.n }, { who: whoOf });
    const reasons = [...staleReasons(f, raw.changes, befores), ...result.errors];
    // The person pressed Apply on a preview: its stated consequences (a new version, what becomes suspect) must still hold.
    if (!reasons.length && JSON.stringify(result.warnings) !== JSON.stringify(stored?.warnings || [])) {
      reasons.push('What applying this would change is different now. Ask Chat to propose it again.');
    }
    if (reasons.length) {
      const err = new RefineryError(reasons.join(' '), 409);
      err.reasons = reasons;
      throw err;
    }
    const versioned = new Set(f.requirements.filter((r) => r.status !== 'draft').map((r) => r.id));
    const { requirements, tasks, seq, stage, title, need } = result.next;
    Object.assign(f, { requirements, tasks, seq, stage, title, need });
    const written = result.changes.map((c) => {
      const by = whoOf(c.mode);
      if (c.op === 'edit_need') { event(f, by, 'Need changed (proposed in Chat)'); return 'need'; }
      let what = c.op.startsWith('add_') ? 'added' : 'changed';
      if (c.op === 'edit_requirement' && versioned.delete(c.id)) what = `changed: version ${f.requirements.find((r) => r.id === c.id).version}`;
      event(f, by, `${c.id} ${what} (proposed in Chat)`);
      return c.id;
    });
    return { feature: f, written };
  });
}
