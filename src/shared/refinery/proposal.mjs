// src/shared/refinery/proposal.mjs — Refinery (proof of concept): a change proposed in Chat, checked against one card.
// Pure and browser-safe: the chat's tool process, the parent turn and Apply run the same validation. The proposal is
// applied to a copy of the card, change by change, by the store's rules (store.mjs); nothing is written here.

import { GRADES, LEVELS, METHODS, MODE_LABELS, SIZES, STATUSES, TYPES, editableLevels, levelOf, stageBefore, taskEditable, tasksEditable, unsettledBy, untaskedBy, wasAgreed } from './model.mjs';
import { checkRequirement, failing } from './checks.mjs';
import { below as belowOf, gapsBelow, resultLevel, resultProblem, retireResult, withResult } from './verification.mjs';
import { ANSWER_MAX, QUESTIONS_MAX, QUESTION_TEXT_MAX, openQuestions } from './question.mjs';

export const PROPOSAL_LIMITS = Object.freeze({ summary: 200, changes: 20, text: 4000, ref: /^[a-z][a-z0-9_-]{0,15}$/i, id: 40 });

const ID_SHAPE = /^[A-Z]+-\d/;   // a ref is looked up before real ids: it must not be able to shadow one
const TEXT_FIELDS = ['statement', 'type', 'priority', 'source', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion'];
const REQUIREMENT_FIELDS = [...TEXT_FIELDS, 'derivesFrom'];
const TASK_FIELDS = ['title', 'description', 'size', 'satisfies'];
const NEED_FIELDS = ['title', 'need'];
const ENUMS = { type: [TYPES, false], priority: [GRADES, false], risk: [GRADES, true], difficulty: [GRADES, true], method: [METHODS, true], size: [SIZES, false] };
// The fields only some levels have; every other requirement field belongs to all of them.
const LEVEL_FIELDS = { acceptance: ['stakeholder'], difficulty: ['system', 'software'], method: ['system', 'software'], criterion: ['system', 'software'] };
const OPS = {
  add_requirement: ['op', 'ref', 'level', ...REQUIREMENT_FIELDS],
  edit_requirement: ['op', 'id', 'set'],
  add_task: ['op', 'ref', ...TASK_FIELDS],
  edit_task: ['op', 'id', 'set'],
  edit_need: ['op', 'set'],
  add_question: ['op', 'text', 'about'],
  answer_question: ['op', 'id', 'text'],
  remove_requirement: ['op', 'id'],
  record_result: ['op', 'id', 'outcome', 'evidence', 'task'],
};

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const article = (label) => `a ${label.toLowerCase()}`;
const levelOfId = (id) => LEVELS.find((l) => String(id).startsWith(`${l.prefix}-`)) || null;

/** The mode that owns the change's target. */
export function changeMode(change) {
  if (change.op === 'add_requirement') return levelOf(change.level)?.mode || 'po';
  if (change.op === 'edit_requirement' || change.op === 'remove_requirement' || change.op === 'record_result') return levelOfId(change.id)?.mode || 'po';
  if (change.op === 'answer_question') return 'dev';
  if (change.op === 'edit_need' || change.op === 'add_question') return 'po';
  return 'dev';
}

/** One field's value, trimmed; pushes what is wrong with it. */
function fieldValue(key, v, wrong) {
  if (key === 'derivesFrom' || key === 'satisfies') {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.length > PROPOSAL_LIMITS.id)) { wrong(`${key} must be a list of ids or refs`); return []; }
    return [...new Set(v.map((x) => x.trim()))];
  }
  if (typeof v !== 'string') { wrong(`${key} must be text`); return ''; }
  if (v.length > PROPOSAL_LIMITS.text) { wrong(`${key} is longer than ${PROPOSAL_LIMITS.text} characters`); return ''; }
  const t = v.trim();
  if (ENUMS[key]) {
    const [values, blank] = ENUMS[key];
    if (!values.includes(t) && !(blank && t === '')) wrong(`${key} must be one of ${values.join(', ')}`);
  }
  return t;
}

/** Why `key` does not fit a requirement of `level`, or ''. */
function misfit(key, value, level) {
  if (LEVEL_FIELDS[key] && !LEVEL_FIELDS[key].includes(level.key)) return `${key} does not belong on ${article(level.label)}`;
  if (key === 'derivesFrom' && level.key === 'business' && value.length) return 'a business requirement derives from nothing';
  return '';
}

/** One change, trimmed and with its defaults: { change } (null when it cannot be applied at all) and { errors }. */
function normalizeChange(raw, i) {
  const errors = [];
  const wrong = (what) => errors.push(`Change ${i + 1}: ${what}.`);
  const done = (change) => ({ change: errors.length ? null : change, errors });
  if (!isObject(raw)) { wrong('a change must be an object'); return done(null); }
  const allowed = typeof raw.op === 'string' && Object.hasOwn(OPS, raw.op) ? OPS[raw.op] : null;
  if (!allowed) { wrong(`unknown op "${String(raw.op)}"`); return done(null); }
  for (const k of Object.keys(raw)) if (!allowed.includes(k) && raw[k] !== undefined) wrong(`unknown field "${k}"`);
  const out = { op: raw.op };
  if (raw.ref !== undefined && allowed.includes('ref')) {
    if (typeof raw.ref !== 'string' || !PROPOSAL_LIMITS.ref.test(raw.ref.trim()) || ID_SHAPE.test(raw.ref.trim())) wrong('ref must be a short name such as "a" or "br1"');
    else out.ref = raw.ref.trim();
  }
  const copyFields = (from, to, keys, level) => {
    for (const k of keys) {
      if (from[k] === undefined) continue;
      to[k] = fieldValue(k, from[k], wrong);
      const why = level ? misfit(k, to[k], level) : '';
      if (why) wrong(why);
    }
  };

  if (raw.op === 'add_requirement') {
    const level = levelOf(raw.level);
    if (!level) { wrong(`level must be one of ${LEVELS.map((l) => l.key).join(', ')}`); return done(null); }
    out.level = level.key;
    copyFields({ ...raw, statement: raw.statement ?? '', type: raw.type ?? 'Functional', priority: raw.priority ?? 'Medium' }, out, REQUIREMENT_FIELDS, level);
  } else if (raw.op === 'add_question') {
    const t = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!t || t.length > QUESTION_TEXT_MAX || /[\u0000-\u001f\u007f]/.test(t)) wrong(`text must be one line of 1–${QUESTION_TEXT_MAX} characters`);
    else out.text = t;
    if (raw.about !== undefined && raw.about !== null) {
      if (typeof raw.about !== 'string' || !raw.about.trim() || raw.about.length > PROPOSAL_LIMITS.id) wrong('about must name a requirement');
      else out.about = raw.about.trim();
    }
  } else if (raw.op === 'answer_question') {
    if (typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > PROPOSAL_LIMITS.id) { wrong('id must name the question'); return done(null); }
    out.id = raw.id.trim();
    const t = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!t || t.length > ANSWER_MAX) wrong(`Write an answer (up to ${ANSWER_MAX} characters)`);
    else out.text = t;
  } else if (raw.op === 'remove_requirement') {
    if (typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > PROPOSAL_LIMITS.id) { wrong('id must name what is removed'); return done(null); }
    out.id = raw.id.trim();
  } else if (raw.op === 'record_result') {
    if (typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > PROPOSAL_LIMITS.id) { wrong('id must name the requirement'); return done(null); }
    out.id = raw.id.trim();
    if (typeof raw.outcome !== 'string') wrong('outcome must be text');
    else out.outcome = raw.outcome.trim();
    const evidence = raw.evidence ?? '';
    if (typeof evidence !== 'string' || evidence.length > PROPOSAL_LIMITS.text) wrong('evidence must be text');
    else out.evidence = evidence.trim();
    if (raw.task !== undefined && raw.task !== null) {
      if (typeof raw.task !== 'string' || !raw.task.trim() || raw.task.length > PROPOSAL_LIMITS.id) wrong('task must name a task');
      else out.task = raw.task.trim();
    }
  } else if (raw.op === 'add_task') {
    copyFields({ ...raw, title: raw.title ?? '', size: raw.size ?? 'M', satisfies: raw.satisfies ?? [] }, out, TASK_FIELDS);
  } else {
    if (raw.op !== 'edit_need') {
      if (typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > PROPOSAL_LIMITS.id) { wrong('id must name what is edited'); return done(null); }
      out.id = raw.id.trim();
    }
    if (!isObject(raw.set)) { wrong('set must be an object'); return done(null); }
    const fields = raw.op === 'edit_requirement' ? REQUIREMENT_FIELDS : raw.op === 'edit_task' ? TASK_FIELDS : NEED_FIELDS;
    for (const k of Object.keys(raw.set)) if (!fields.includes(k) && raw.set[k] !== undefined) wrong(`unknown field "${k}"`);
    out.set = {};
    copyFields(raw.set, out.set, fields, raw.op === 'edit_requirement' ? levelOfId(out.id) : null);
    if (raw.op === 'edit_need' && out.set.title === '') wrong('title is blank');
  }
  return done(out);
}

/** The proposal's own fields; the changes come back one by one so that every problem can be collected. */
function normalizeParts(raw) {
  const errors = [];
  const p = isObject(raw) ? raw : {};
  for (const k of Object.keys(p)) if (!['feature', 'summary', 'changes'].includes(k)) errors.push(`Unknown field "${k}" in the proposal.`);
  if (!Number.isSafeInteger(p.feature) || p.feature < 1) errors.push('feature must be a card number.');
  const summary = typeof p.summary === 'string' ? p.summary.trim() : '';
  if (!summary) errors.push('The summary is blank.');
  else if (summary.length > PROPOSAL_LIMITS.summary) errors.push(`The summary is longer than ${PROPOSAL_LIMITS.summary} characters.`);
  const count = list(p.changes).length;
  const sized = count >= 1 && count <= PROPOSAL_LIMITS.changes;
  if (!sized) errors.push(`A proposal has 1 to ${PROPOSAL_LIMITS.changes} changes.`);
  const parts = sized ? p.changes.map(normalizeChange) : [];
  return { errors, parts, feature: p.feature, summary };
}

export function normalizeProposal(raw) {
  const { errors, parts, feature, summary } = normalizeParts(raw);
  const all = [...errors, ...parts.flatMap((x) => x.errors)];
  return all.length ? { ok: false, errors: all } : { ok: true, proposal: { feature, summary, changes: parts.map((x) => x.change) } };
}

/** What a person has to do before `mode`'s closed target can change. */
function closedText(target, mode, stage) {
  if (target === 'need') return 'The need is agreed and closed.';
  if (target === 'task') {
    return stageBefore(stage, 'plan') ? 'Tasks are written once the software requirements are agreed.'
      : 'The tasks are created. The developer has to reopen the software requirements before tasks can change.';
  }
  if (mode === 'po') return 'The stakeholder requirements are agreed. The PO has to reopen them before they can change.';
  return stageBefore(stage, 'software') ? 'The software requirements are written once the developer has picked the card up.'
    : 'The software requirements are agreed. The developer has to reopen them before they can change.';
}

/** What traces directly to `id`: the requirements derived from it and the tasks that satisfy it. */
const dependants = (f, id) => [
  ...f.requirements.filter((x) => x.id !== id && x.status !== 'dropped' && list(x.derivesFrom).includes(id)),
  ...f.tasks.filter((t) => list(t.satisfies).includes(id)),
];

/**
 * Check `raw` against `feature` as it is. `who` names the owner of an added requirement: a name, or (mode) => name.
 * Answers every problem. `next` is the card with the changes applied (null on a refusal).
 * @returns {{ok: boolean, errors: string[], changes: object[], warnings: string[], next: object|null, summary: string}}
 */
export function validateProposal(feature, raw, { who } = {}) {
  const refuse = (errors) => ({ ok: false, errors, changes: [], warnings: [], next: null, summary: '' });
  if (!feature) return refuse([`No such Refinery card: #${raw?.feature}.`]);
  if (feature.stage === 'done') return refuse([`Card #${feature.n} is done. A change to an accepted feature is a new need.`]);
  const { errors, parts, summary } = normalizeParts(raw);
  const whoOf = typeof who === 'function' ? who : (mode) => who || MODE_LABELS[mode];
  const copy = structuredClone(feature);
  copy.seq ||= {};
  const warnings = [];
  const changes = [];
  const originals = new Set(feature.requirements.map((r) => r.id));
  const named = list(raw?.changes).map((c) => (typeof c?.ref === 'string' && String(c.op).startsWith('add_') ? c.ref.trim() : null));
  const judged = new Set();   // ids a record_result of this proposal already names
  const refs = new Map();   // ref -> { id, task } of the earlier add that defines it (id null: that change was refused)
  const closed = (text) => { if (!errors.includes(text)) errors.push(text); };

  parts.forEach((part, i) => {
    errors.push(...part.errors);
    const ref = named[i];
    const twice = ref !== null && named.indexOf(ref) < i;
    const define = (id, task) => { if (ref !== null && !twice) refs.set(ref, { id, task }); };
    const wrong = (what) => errors.push(`Change ${i + 1}: ${what}.`);
    if (twice) wrong(`ref "${ref}" is used twice`);
    const c = part.change;
    if (!c) { define(null, false); return; }

    // Refs and ids of a derivesFrom / satisfies list -> ids; null when one cannot be resolved.
    const resolve = (key, entries) => {
      let ok = true;
      const ids = [];
      for (const entry of entries) {
        const hit = refs.get(entry);
        if (hit) {
          if (!hit.id) { wrong(`ref "${entry}" names a change that was refused`); ok = false; }
          else if (hit.task && key === 'derivesFrom') { wrong(`ref "${entry}" is not a requirement`); ok = false; }
          else ids.push(hit.id);
        } else if (originals.has(entry)) ids.push(entry);
        else if (named.includes(entry)) { wrong(`ref "${entry}" is named before it is added`); ok = false; }
        else if (key === 'satisfies' && levelOfId(entry)) ids.push(entry);   // the task check names it
        else { wrong(levelOfId(entry) ? `unknown requirement ${entry}` : `unknown ref "${entry}"`); ok = false; }
      }
      return ok ? ids : null;
    };
    const resolvedOf = (fields) => {
      const out = {};
      for (const key of ['derivesFrom', 'satisfies']) {
        if (fields[key] === undefined) continue;
        const ids = resolve(key, fields[key]);
        if (!ids) return null;
        out[key] = ids;
      }
      return out;
    };
    const checkRow = (r, name) => {
      for (const row of failing(checkRequirement(r, copy.requirements))) errors.push(`${name}: ${row.label}: ${row.detail}`);
    };
    const checkTask = (t, name) => {
      if (!t.title) errors.push(`${name}: Give the task a title.`);
      if (!t.satisfies.length) errors.push(`${name}: It satisfies nothing.`);
      for (const id of t.satisfies) {
        const live = copy.requirements.some((r) => r.id === id && r.level === 'software' && r.status !== 'dropped');
        // A predicted id of an earlier add is not a name for it: ids can shift before Apply, a ref cannot.
        if (!live || !(originals.has(id) || [...refs.values()].some((x) => x.id === id))) errors.push(`${name}: ${id} is not a live software requirement.`);
      }
    };
    const keep = (extra, resolved) => changes.push({ ...c, mode: changeMode(c), ...extra, ...(resolved && Object.keys(resolved).length ? { resolved } : {}) });
    const newName = c.ref ? `new, "${c.ref}"` : `new, change ${i + 1}`;

    if (c.op === 'add_requirement') {
      const level = levelOf(c.level);
      if (!editableLevels(level.mode, copy.stage).includes(level.key)) { closed(closedText('requirement', level.mode, copy.stage)); define(null, false); return; }
      const resolved = resolvedOf(c);
      if (!resolved) { define(null, false); return; }
      copy.seq[level.key] = (copy.seq[level.key] || 0) + 1;
      const r = { id: `${level.prefix}-${copy.n}-${copy.seq[level.key]}`, level: level.key, statement: '', type: 'Functional', version: 1, owner: whoOf(level.mode), source: '', priority: 'Medium',
        rationale: '', risk: '', difficulty: '', acceptance: '', method: '', criterion: '', status: STATUSES[0], derivesFrom: [], dependsOn: [] };
      for (const k of TEXT_FIELDS) if (c[k] !== undefined) r[k] = c[k];
      r.derivesFrom = resolved.derivesFrom || [];
      copy.requirements.push(r);
      if (copy.stage === 'need') copy.stage = 'stakeholder';
      define(r.id, false);
      checkRow(r, `${level.prefix} (${newName})`);
      keep({ id: r.id }, resolved);
    } else if (c.op === 'add_task') {
      if (!tasksEditable('dev', copy.stage)) { closed(closedText('task', 'dev', copy.stage)); define(null, true); return; }
      const resolved = resolvedOf(c);
      if (!resolved) { define(null, true); return; }
      copy.seq.task = (copy.seq.task || 0) + 1;
      const t = { id: `T-${copy.n}-${copy.seq.task}`, title: c.title, description: c.description || '', size: c.size, satisfies: resolved.satisfies };
      checkTask(t, `Task (${newName})`);
      copy.tasks.push(t);
      define(t.id, true);
      keep({ id: t.id }, resolved);
    } else if (c.op === 'add_question') {
      let aboutId = null;
      if (c.about) {
        const ids = resolve('derivesFrom', [c.about]);
        if (!ids) return;
        aboutId = ids[0];
        if (!copy.requirements.some((r) => r.id === aboutId && r.status !== 'dropped')) { wrong(`about names no live requirement: ${c.about}`); return; }
      }
      if (openQuestions(copy).length >= QUESTIONS_MAX) { closed(`Card #${copy.n} already has ${QUESTIONS_MAX} open questions for the developer.`); return; }
      copy.seq.question = (copy.seq.question || 0) + 1;
      const q = { id: `Q-${copy.n}-${copy.seq.question}`, text: c.text, about: aboutId, by: whoOf('po'), at: null, answer: null };
      copy.questions = [...list(copy.questions), q];
      keep({ id: q.id }, aboutId ? { about: aboutId } : null);
    } else if (c.op === 'edit_requirement') {
      const r = originals.has(c.id) ? copy.requirements.find((x) => x.id === c.id) : null;
      if (!r) { wrong(`unknown requirement ${c.id}`); return; }
      if (r.status === 'dropped') { wrong(`${r.id} is dropped`); return; }
      const mode = levelOf(r.level).mode;
      if (!editableLevels(mode, copy.stage).includes(r.level)) { closed(closedText('requirement', mode, copy.stage)); return; }
      const resolved = resolvedOf(c.set);
      if (!resolved) return;
      const next = { ...c.set, ...resolved };
      const original = feature.requirements.find((x) => x.id === c.id);
      const before = Object.fromEntries(Object.keys(c.set).map((k) => [k, structuredClone(original[k] ?? (k === 'derivesFrom' ? [] : ''))]));
      if (Object.keys(next).every((k) => same(next[k], r[k] ?? (k === 'derivesFrom' ? [] : '')))) { wrong(`${r.id} sets nothing new`); return; }
      const agreed = r.status !== STATUSES[0];
      Object.assign(r, next);
      delete r.suspect;
      if (agreed) {   // as updateRequirement: a new version, back in draft, and what traces to it is suspect
        if (r.agreedVersion === undefined) r.agreedVersion = r.version;
        r.version += 1;
        r.status = STATUSES[0];
        retireResult(r);
        const hit = dependants(copy, r.id);
        for (const x of hit) x.suspect = true;
        const ids = hit.map((x) => x.id);
        warnings.push(`${r.id} is agreed: this makes it version ${r.version}${ids.length ? `, and ${ids.join(', ')} ${ids.length === 1 ? 'becomes' : 'become'} suspect` : ''}.`);
      }
      checkRow(r, r.id);
      keep({ before }, resolved);
    } else if (c.op === 'edit_task') {
      const t = feature.tasks.some((x) => x.id === c.id) ? copy.tasks.find((x) => x.id === c.id) : null;
      if (!t) { wrong(`unknown task ${c.id}`); return; }
      const original = feature.tasks.find((x) => x.id === c.id);
      if (copy.stage === 'build') {
        if (!taskEditable('dev', 'build', original)) { wrong(`${c.id} has started: a task is edited before its work starts`); return; }
      } else if (!tasksEditable('dev', copy.stage)) { closed(closedText('task', 'dev', copy.stage)); return; }
      const resolved = resolvedOf(c.set);
      if (!resolved) return;
      const next = { ...c.set, ...resolved };
      const before = Object.fromEntries(Object.keys(c.set).map((k) => [k, structuredClone(original[k] ?? (k === 'satisfies' ? [] : ''))]));
      if (Object.keys(next).every((k) => same(next[k], t[k] ?? (k === 'satisfies' ? [] : '')))) { wrong(`${t.id} sets nothing new`); return; }
      const unsettled = unsettledBy(t, { ...t, ...next });
      Object.assign(t, next);
      if (unsettled) {
        t.suspect = true;
        warnings.push(unsettled === 'done' ? `${t.id} is done: it will need confirming again.` : `${t.id} has a run: it will need confirming.`);
      }
      checkTask(t, `Task ${t.id}`);
      keep({ before }, resolved);
    } else if (c.op === 'answer_question') {
      const original = list(feature.questions).find((x) => x.id === c.id);
      const q = original ? list(copy.questions).find((x) => x.id === c.id) : null;
      if (!q) { wrong(`unknown question ${c.id}`); return; }
      if (stageBefore(copy.stage, 'ready')) { closed('Questions are answered from Ready for development to Validate.'); return; }
      if (q.answer?.text === c.text) { wrong(`${c.id} sets nothing new`); return; }
      q.answer = { text: c.text, by: whoOf('dev'), at: null };
      keep({ before: { answer: original.answer?.text ?? '' }, shown: { question: q.text } });
    } else if (c.op === 'record_result') {
      // Every requirement level is closed in Verify and Validate: the stage rule here is resultProblem's, not editableLevels.
      const r = originals.has(c.id) ? copy.requirements.find((x) => x.id === c.id) : null;
      if (!r) { wrong(`unknown requirement ${c.id}`); return; }
      if (judged.has(c.id)) { wrong(`${c.id} is named twice`); return; }
      judged.add(c.id);
      const problem = resultProblem(copy, r, { outcome: c.outcome, evidence: c.evidence, task: c.task });
      if (problem) { errors.push(`Change ${i + 1}: ${problem}`); return; }
      const gaps = c.outcome === 'accepted' ? gapsBelow(copy, r.id).map((x) => x.id) : [];
      if (gaps.length) warnings.push(gaps.length === 1 ? `${gaps[0]} is a recorded gap: accepting ${r.id} accepts it.` : `${gaps.join(', ')} are recorded gaps: accepting ${r.id} accepts them.`);
      const original = feature.requirements.find((x) => x.id === c.id);
      const owner = resultLevel(r);
      const run = c.task ? belowOf(copy, r.id).tasks.find((t) => t.id === c.task).run : null;
      withResult(r, { outcome: c.outcome, evidence: c.evidence, ...(owner === 'dev' ? { method: r.method } : {}), version: r.version, by: whoOf(owner), at: null,
        ...(c.task ? { task: c.task, run: { runId: run.runId, pipelineId: run.pipelineId ?? null, branch: run.branch ?? null } } : {}), ...(gaps.length ? { gaps } : {}) });
      keep({ before: { version: original.version, resultAt: original.result?.at ?? '' } });
    } else if (c.op === 'remove_requirement') {
      const original = originals.has(c.id) ? feature.requirements.find((x) => x.id === c.id) : null;
      const r = original ? copy.requirements.find((x) => x.id === c.id) : null;
      if (!r) { wrong(`unknown requirement ${c.id}`); return; }
      if (r.status === 'dropped' || original.status === 'dropped') { wrong(`${r.id} is dropped`); return; }
      if (r.level === 'business') { wrong(`${r.id} is a business requirement: only the person removes it`); return; }
      const liveIn = (f) => (id) => f.requirements.some((x) => x.id === id && x.status !== 'dropped');
      const parents = [...new Set([...list(original.derivesFrom).filter(liveIn(feature)), ...list(r.derivesFrom).filter(liveIn(copy))])];
      if (parents.length) { wrong(`${r.id} derives from ${parents.join(', ')}: only a requirement that derives from nothing is removed`); return; }
      const below = [...new Set([...dependants(feature, r.id), ...dependants(copy, r.id)].map((x) => x.id))];
      if (below.length) { wrong(`${r.id} has ${below.join(', ')} below it`); return; }
      if (wasAgreed(original) || wasAgreed(r)) { wrong(`${r.id} was agreed: only the person removes it`); return; }
      const mode = levelOf(r.level).mode;
      if (!editableLevels(mode, copy.stage).includes(r.level)) { closed(closedText('requirement', mode, copy.stage)); return; }
      copy.requirements = copy.requirements.filter((x) => x !== r);
      for (const x of copy.requirements) x.derivesFrom = list(x.derivesFrom).filter((p) => p !== r.id);
      originals.delete(r.id);
      keep({ before: { statement: original.statement, derivesFrom: structuredClone(list(original.derivesFrom)) } });
    } else {
      if (!editableLevels('po', copy.stage).length) { closed(closedText('need', 'po', copy.stage)); return; }
      const before = Object.fromEntries(Object.keys(c.set).map((k) => [k, feature[k] ?? '']));
      if (Object.keys(c.set).every((k) => same(c.set[k], copy[k] ?? ''))) { wrong('the need sets nothing new'); return; }
      Object.assign(copy, c.set);
      keep({ before });
    }
  });

  if (!errors.length && copy.stage === 'build') {
    const bare = untaskedBy(feature.requirements, feature.tasks, copy.tasks);
    if (bare.length) errors.push(`Every software requirement needs a task: ${bare.join(', ')} would have none.`);
  }
  if (errors.length) return refuse(errors);
  return { ok: true, errors, changes, warnings, next: copy, summary };
}

/** The card the chat shows for a validated proposal. */
export function previewProposal(feature, result) {
  return { type: 'refinery-change', feature: feature.n, featureTitle: feature.title, stage: feature.stage,
    summary: result.summary, changes: result.changes, warnings: result.warnings };
}

/** A card's stored changes back into a proposal (the input validateProposal takes) and each edit's stored `before`. */
export function splitStored(stored) {
  const changes = list(stored?.changes).map((c) => {
    const { mode, resolved, before, shown, ...input } = c;
    if (String(input.op).startsWith('add_')) delete input.id;
    return input;
  });
  return { raw: { feature: stored?.feature, summary: stored?.summary, changes }, befores: list(stored?.changes).map((c) => c.before || null) };
}

/**
 * The ids whose current value differs from what a change's stored `before` says: somebody changed the row since the
 * proposal was made. 'need' for edit_need. Deduplicated, in change order; a target that is gone is the validation's.
 */
export function staleChanges(f, changes, befores) {
  const out = [];
  list(changes).forEach((c, i) => {
    const before = befores[i];
    if (!before) return;
    let differs;
    if (c.op === 'answer_question') {
      const q = list(f.questions).find((x) => x.id === c.id);
      if (!q) return;
      differs = JSON.stringify(q.answer?.text ?? '') !== JSON.stringify(before.answer);
    } else if (c.op === 'record_result') {
      const target = f.requirements.find((x) => x.id === c.id);
      if (!target) return;
      differs = target.version !== before.version || (target.result?.at ?? '') !== before.resultAt;
    } else {
      const target = c.op === 'edit_need' ? f : (c.op === 'edit_task' ? f.tasks : f.requirements).find((x) => x.id === c.id);
      if (!target) return;
      differs = Object.entries(before).some(([k, v]) => JSON.stringify(target[k] ?? (Array.isArray(v) ? [] : '')) !== JSON.stringify(v));
    }
    if (differs) out.push(c.op === 'edit_need' ? 'need' : c.id);
  });
  return [...new Set(out)];
}
export const staleSentence = (id) => (id === 'need' ? 'The need changed since this was proposed.' : `${id} changed since this was proposed.`);

/**
 * Apply's whole check of a stored card against the card as it is now: stale `before`s, the validation errors and, when
 * neither, whether the preview's stated consequences (a new version, what becomes suspect) still hold.
 * @returns {{reasons: string[], result: object}}
 */
export function checkStored(f, stored, { who } = {}) {
  const { raw, befores } = splitStored(stored);
  const result = validateProposal(f, { ...raw, feature: f.n }, { who });
  const reasons = [...staleChanges(f, raw.changes, befores).map(staleSentence), ...result.errors];
  if (!reasons.length && JSON.stringify(result.warnings) !== JSON.stringify(stored?.warnings || [])) {
    reasons.push('What applying this would change is different now. Ask in Chat to propose it again.');
  }
  return { reasons, result };
}

const EDITABLE_OPS = { add_requirement: REQUIREMENT_FIELDS, add_task: TASK_FIELDS, edit_requirement: REQUIREMENT_FIELDS, edit_task: TASK_FIELDS };
/**
 * One stored change with `set` put into it (on the change for an add, into its `set` for an edit). Pure. The values are
 * not checked here: validateProposal does that next.
 * @returns {{ok: true, stored: object} | {ok: false, errors: string[]}}
 */
export function editStoredChange(stored, index, set) {
  const changes = list(stored?.changes);
  if (!Number.isInteger(index) || index < 0 || index >= changes.length) return { ok: false, errors: [`There is no change ${Number.isInteger(index) ? index + 1 : index} on this card.`] };
  const change = changes[index];
  const at = `Change ${index + 1}`;
  if (!Object.hasOwn(EDITABLE_OPS, change?.op)) return { ok: false, errors: [`${at}: a ${change?.op} change is not edited on the page.`] };
  if (!isObject(set) || !Object.keys(set).length) return { ok: false, errors: [`${at}: nothing to change.`] };
  const bad = Object.keys(set).filter((k) => !EDITABLE_OPS[change.op].includes(k));
  if (bad.length) return { ok: false, errors: bad.map((k) => `${at}: unknown field "${k}".`) };
  const edited = change.op.startsWith('add_') ? { ...change, ...set } : { ...change, set: { ...change.set, ...set } };
  return { ok: true, stored: { ...stored, changes: changes.map((c, i) => (i === index ? edited : c)) } };
}
