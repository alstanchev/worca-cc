// Refinery: a Chat proposal checked against a card (src/shared/refinery/proposal.mjs). Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROPOSAL_LIMITS, changeMode, checkStored, editStoredChange, normalizeProposal, previewProposal, splitStored, staleChanges, validateProposal } from '../src/shared/refinery/proposal.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { checkRows } from './helpers/rows.mjs';

const card = (n) => seedFeatures().find((f) => f.n === n);
const BR = { op: 'add_requirement', ref: 'a', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' };
const STR = { op: 'add_requirement', ref: 'b', level: 'stakeholder', statement: 'A reviewer shall see the age of every waiting review.', rationale: 'Old reviews are picked first.',
  acceptance: 'The review list shows the age in hours.', derivesFrom: ['a'] };
const SWR = { op: 'add_requirement', level: 'software', statement: 'The diff service shall export the report as a CSV file.', rationale: 'Needed for the download.',
  difficulty: 'Low', risk: 'Low', method: 'Test', criterion: 'A download returns a CSV file.', derivesFrom: ['STR-10-3'] };
const TASK = { op: 'add_task', title: 'Answer unknown environments with 404', satisfies: ['SWR-9-2'] };
const prop = (feature, ...changes) => ({ feature, summary: 'Draft', changes });
const run = (n, ...changes) => validateProposal(card(n), prop(n, ...changes));

test('adds resolve refs, get would-be ids, a mode and the owner placeholder', () => {
  const f = card(15);
  const r = validateProposal(f, prop(15, BR, STR));
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
  assert.deepEqual(r.changes.map((c) => [c.id, c.mode]), [['BR-15-1', 'po'], ['STR-15-1', 'po']]);
  assert.deepEqual(r.changes[1].derivesFrom, ['a']);
  assert.deepEqual(r.changes[1].resolved, { derivesFrom: ['BR-15-1'] });
  assert.equal(r.next.stage, 'stakeholder');
  assert.deepEqual(r.next.requirements.map((x) => [x.owner, x.type, x.priority, x.status]), [['PO', 'Functional', 'Medium', 'draft'], ['PO', 'Functional', 'Medium', 'draft']]);
  assert.equal(f.stage, 'need', 'the input card is untouched');
  assert.equal(f.requirements.length, 0);
  assert.equal(validateProposal(f, prop(15, BR), { who: (m) => `x-${m}` }).next.requirements[0].owner, 'x-po');
});

test('each refusal names itself, and its twin without the refused part validates', async () => {
  const long = 'x'.repeat(PROPOSAL_LIMITS.text + 1);
  const row = (name, n, bad, good, expected) => ({ name, run: () => {
    const twin = run(n, ...good);
    assert.deepEqual(twin.errors, [], 'twin validates');
    const r = run(n, ...bad);
    assert.equal(r.ok, false);
    assert.equal(r.next, null);
    assert.ok(r.errors.includes(expected), `${expected} not in ${JSON.stringify(r.errors)}`);
  } });
  const editStr = (set, id = 'STR-12-3') => ({ op: 'edit_requirement', id, set });
  const fix = { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured in the test environment.' };
  const editTask = (set) => ({ op: 'edit_task', id: 'T-9-1', set });
  const stage = (n, stageKey) => ({ ...card(n), stage: stageKey });
  const closed = (name, f, change, openStage, expected) => ({ name, run: () => {
    assert.deepEqual(validateProposal({ ...f, stage: openStage }, prop(f.n, change)).errors, [], 'twin validates');
    assert.deepEqual(validateProposal(f, prop(f.n, change)).errors, [expected]);
  } });
  const swr9 = { ...SWR, derivesFrom: ['STR-9-1'] };
  await checkRows([
    closed('PO level agreed', stage(15, 'ready'), BR, 'need', 'The stakeholder requirements are agreed. The PO has to reopen them before they can change.'),
    closed('dev not picked up', stage(9, 'ready'), swr9, 'software', 'The software requirements are written once the developer has picked the card up.'),
    closed('dev agreed', stage(9, 'plan'), swr9, 'software', 'The software requirements are agreed. The developer has to reopen them before they can change.'),
    closed('tasks before plan', stage(9, 'software'), TASK, 'plan', 'Tasks are written once the software requirements are agreed.'),
    closed('tasks after plan', stage(9, 'build'), TASK, 'plan', 'The tasks are created. The developer has to reopen the software requirements before tasks can change.'),
    closed('need closed', stage(15, 'software'), { op: 'edit_need', set: { title: 'Shorter' } }, 'need', 'The need is agreed and closed.'),
    closed('edit of an agreed STR', stage(12, 'ready'), editStr(fix), 'stakeholder', 'The stakeholder requirements are agreed. The PO has to reopen them before they can change.'),
    closed('edit of a task after plan', stage(9, 'verify'), editTask({ title: 'n' }), 'plan', 'The tasks are created. The developer has to reopen the software requirements before tasks can change.'),
    row('no-op need', 15, [{ op: 'edit_need', set: { title: card(15).title } }], [{ op: 'edit_need', set: { title: 'T' } }], 'Change 1: the need sets nothing new.'),
    row('unknown field in set', 12, [editStr({ ...fix, status: 'agreed' })], [editStr(fix)], 'Change 1: unknown field "status".'),
    row('ref of a refused change', 15, [{ ...BR, priority: 'Urgent' }, STR], [BR, STR], 'Change 2: ref "a" names a change that was refused.'),
    row('ref shaped like an id', 15, [{ ...BR, ref: 'STR-15-9' }], [BR], 'Change 1: ref must be a short name such as "a" or "br1".'),
    row('unknown id', 12, [editStr(fix, 'STR-12-9')], [editStr(fix)], 'Change 1: unknown requirement STR-12-9.'),
    row('unknown parent id', 15, [BR, { ...STR, derivesFrom: ['BR-15-9'] }], [BR, STR], 'Change 2: unknown requirement BR-15-9.'),
    row('unknown ref', 15, [BR, { ...STR, derivesFrom: ['zz'] }], [BR, STR], 'Change 2: unknown ref "zz".'),
    row('ref twice', 15, [BR, { ...STR, ref: 'a' }], [BR, STR], 'Change 2: ref "a" is used twice.'),
    row('forward ref', 15, [{ ...STR, derivesFrom: ['a'] }, BR], [BR, STR], 'Change 1: ref "a" is named before it is added.'),
    row('wrong type', 15, [{ ...BR, statement: 7 }], [BR], 'Change 1: statement must be text.'),
    row('too long', 15, [{ ...BR, statement: long }], [BR], 'Change 1: statement is longer than 4000 characters.'),
    row('enum', 15, [{ ...BR, priority: 'Urgent' }], [BR], 'Change 1: priority must be one of High, Medium, Low.'),
    row('unknown op', 15, [{ op: 'pass_gate' }], [BR], 'Change 1: unknown op "pass_gate".'),
    row('remove of an id the card does not have', 12, [{ op: 'remove_requirement', id: 'STR-12-9' }], [editStr(fix)], 'Change 1: unknown requirement STR-12-9.'),
    row('unknown key', 15, [{ ...BR, status: 'agreed' }], [BR], 'Change 1: unknown field "status".'),
    row('field not of the level', 15, [{ ...BR, acceptance: 'x' }], [BR], 'Change 1: acceptance does not belong on a business requirement.'),
    row('business derives', 15, [BR, { ...BR, ref: 'c', derivesFrom: ['a'] }], [BR, { ...BR, ref: 'c' }], 'Change 2: a business requirement derives from nothing.'),
    row('failing add', 15, [{ ...BR, statement: 'The organisation shall see easy reviews.' }], [BR], 'BR (new, "a"): Unambiguous: "easy" (subjective)'),
    row('failing add without ref', 15, [{ ...BR, ref: undefined, statement: 'The organisation shall see easy reviews.' }], [BR], 'BR (new, change 1): Unambiguous: "easy" (subjective)'),
    row('failing edit', 12, [editStr({ ...fix, statement: 'The notification is sent.' })], [editStr(fix)], 'STR-12-3: Complete: Say what it shall do: use "shall".'),
    row('task without title', 9, [{ ...TASK, title: ' ' }], [TASK], 'Task (new, change 1): Give the task a title.'),
    row('task satisfies nothing', 9, [{ ...TASK, satisfies: [] }], [TASK], 'Task (new, change 1): It satisfies nothing.'),
    row('task with a non-software id', 9, [{ ...TASK, satisfies: ['STR-9-1'] }], [TASK], 'Task (new, change 1): STR-9-1 is not a live software requirement.'),
    row('edited task blank', 9, [editTask({ title: '' })], [editTask({ title: 'New title' })], 'Task T-9-1: Give the task a title.'),
    row('unknown task', 9, [{ ...editTask({ title: 'n' }), id: 'T-9-9' }], [editTask({ title: 'n' })], 'Change 1: unknown task T-9-9.'),
    row('empty edit', 12, [editStr({})], [editStr(fix)], 'Change 1: STR-12-3 sets nothing new.'),
    row('no-op edit', 9, [editTask({ title: 'Add the snapshot-version endpoint' })], [editTask({ title: 'n' })], 'Change 1: T-9-1 sets nothing new.'),
    row('blank need title', 15, [{ op: 'edit_need', set: { title: '  ' } }], [{ op: 'edit_need', set: { title: 'T' } }], 'Change 1: title is blank.'),
    { name: 'dropped requirement', run: () => {
      const f = card(12);
      assert.deepEqual(validateProposal(f, prop(12, editStr(fix))).errors, []);
      f.requirements.find((x) => x.id === 'STR-12-3').status = 'dropped';
      assert.deepEqual(validateProposal(f, prop(12, editStr(fix))).errors, ['Change 1: STR-12-3 is dropped.']);
    } },
    { name: 'summary and counts', run: () => {
      const ok = prop(15, BR);
      assert.equal(validateProposal(card(15), ok).ok, true);
      assert.deepEqual(validateProposal(card(15), { ...ok, summary: 'x'.repeat(201) }).errors, ['The summary is longer than 200 characters.']);
      assert.deepEqual(validateProposal(card(15), { ...ok, summary: ' ' }).errors, ['The summary is blank.']);
      assert.deepEqual(validateProposal(card(15), { ...ok, changes: [] }).errors, ['A proposal has 1 to 20 changes.']);
      const many = Array.from({ length: 21 }, (_, i) => ({ ...BR, ref: `r${i}` }));
      assert.deepEqual(validateProposal(card(15), { ...ok, changes: many }).errors, ['A proposal has 1 to 20 changes.']);
      assert.equal(validateProposal(card(15), { ...ok, changes: many.slice(1) }).ok, true);
    } },
    { name: 'no card, done card', run: () => {
      assert.deepEqual(validateProposal(null, prop(99, BR)).errors, ['No such Refinery card: #99.']);
      assert.deepEqual(validateProposal(card(5), prop(5, BR)).errors, ['Card #5 is done. A change to an accepted feature is a new need.']);
    } },
  ]);
});

test('every problem is collected, not only the first', () => {
  const r = run(15, { ...BR, statement: 'The organisation shall see easy reviews.' }, { op: 'pass_gate' }, TASK);
  assert.equal(r.errors.length, 3, JSON.stringify(r.errors));
});

test('an agreed edit warns, bumps the version, marks children and clears its own suspect', () => {
  const f = { ...card(9), stage: 'software' };
  f.requirements.find((x) => x.id === 'SWR-9-1').suspect = true;
  const r = validateProposal(f, prop(9, { op: 'edit_requirement', id: 'SWR-9-1', set: { criterion: 'A request returns the version.' } }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, ['SWR-9-1 is agreed: this makes it version 2, and T-9-1 becomes suspect.']);
  assert.deepEqual(r.changes[0].before, { criterion: 'A request for a known environment returns status 200 with the version.' });
  assert.equal(r.changes[0].mode, 'dev');
  const edited = r.next.requirements.find((x) => x.id === 'SWR-9-1');
  assert.deepEqual([edited.version, edited.agreedVersion, edited.status, edited.suspect], [2, 1, 'draft', undefined]);
  assert.equal(r.next.tasks[0].suspect, true);
  const po = { ...card(9), stage: 'stakeholder' };
  const p = validateProposal(po, prop(9, { op: 'edit_requirement', id: 'STR-9-1', set: { acceptance: 'Another try.' } }));
  assert.deepEqual(p.warnings, ['STR-9-1 is agreed: this makes it version 2, and SWR-9-1, SWR-9-2 become suspect.']);
});

test('the stored card splits back into input and re-validates to the same changes', () => {
  const f = card(12);
  const first = validateProposal(f, prop(12,
    { ...BR, ref: 'n', statement: 'The organisation shall record every failed snapshot.' },
    { ...STR, derivesFrom: ['n'] },
    { op: 'edit_requirement', id: 'STR-12-3', set: { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured.' } },
    { op: 'edit_need', set: { title: 'Failed snapshot notice' } }));
  assert.deepEqual(first.errors, []);
  const stored = previewProposal(f, first);
  assert.deepEqual(Object.keys(stored), ['type', 'feature', 'featureTitle', 'stage', 'summary', 'changes', 'warnings']);
  assert.deepEqual([stored.type, stored.feature, stored.featureTitle, stored.stage], ['refinery-change', 12, f.title, 'stakeholder']);
  const { raw, befores } = splitStored(stored);
  assert.equal(befores[0], null);
  assert.deepEqual(befores[3], { title: f.title });
  assert.equal(raw.changes[0].id, undefined);
  assert.equal(raw.changes[2].id, 'STR-12-3');
  assert.deepEqual(validateProposal(f, raw).changes, stored.changes);
  assert.equal(validateProposal(f, { feature: 12, summary: stored.summary, changes: stored.changes }).ok, false, 'derived keys are not input');
});

test('normalizeProposal trims; changeMode follows the target', () => {
  const r = normalizeProposal({ feature: 9, summary: '  s ', changes: [{ ...TASK, title: ' T ' }] });
  assert.equal(r.ok, true);
  assert.deepEqual([r.proposal.summary, r.proposal.changes[0].title, r.proposal.changes[0].size], ['s', 'T', 'M']);
  assert.equal(normalizeProposal({ feature: 0, summary: 's', changes: [TASK] }).ok, false);
  assert.deepEqual([changeMode(BR), changeMode(SWR), changeMode(TASK), changeMode({ op: 'edit_need' }), changeMode({ op: 'edit_requirement', id: 'SYR-1-1' })], ['po', 'dev', 'dev', 'po', 'dev']);
});

test('editing the text of a task that is done or has a run marks it suspect and says so', () => {
  const edit = (facts, set) => {
    const f = card(9);
    Object.assign(f.tasks[0], facts);
    const r = validateProposal(f, prop(9, { op: 'edit_task', id: 'T-9-1', set }));
    assert.deepEqual(r.errors, []);
    return [r.next.tasks[0].suspect, r.warnings];
  };
  const done = { done: { how: 'hand', by: 'Ivan', at: '2026-12-01T00:00:00.000Z' } };
  assert.deepEqual(edit(done, { title: 'Another' }), [true, ['T-9-1 is done: it will need confirming again.']]);
  for (const status of ['running', 'paused']) {
    assert.deepEqual(edit({ run: { runId: 'r', status } }, { description: 'More' }), [true, ['T-9-1 has a run: it will need confirming.']], status);
  }
  assert.deepEqual(edit(done, { size: 'L' }), [undefined, []]);
  assert.deepEqual(edit({ run: { runId: 'r', status: 'error' } }, { title: 'Another' }), [undefined, []]);
  assert.deepEqual(edit({}, { title: 'Another' }), [undefined, []]);
});

// ---- add_question ----

const Q = { op: 'add_question', text: 'Which format does the download use?' };
const withOpen = (n, k) => { const f = card(n); f.questions = Array.from({ length: k }, (_, i) => ({ id: `Q-${n}-${i + 1}`, text: 'q', about: null, by: 'x', at: null, answer: null })); f.seq.question = k; return f; };

test('add_question is valid with and without about, applies as PO, mints a Q id and stores resolved', () => {
  const r = run(10, Q, { ...Q, about: 'STR-10-1' }, { ...Q, about: null });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.changes.map((c) => [c.id, c.mode]), [['Q-10-3', 'po'], ['Q-10-4', 'po'], ['Q-10-5', 'po']]);
  assert.equal(r.changes[0].resolved, undefined);
  assert.deepEqual(r.changes[1].resolved, { about: 'STR-10-1' });
  assert.equal(r.changes[2].resolved, undefined);
  assert.equal(r.next.questions.length, 5);
  assert.equal(r.next.questions[4].at, null);
  assert.equal(changeMode(Q), 'po');
  assert.deepEqual(splitStored({ feature: 10, summary: 's', changes: r.changes }).raw.changes[1], { op: 'add_question', text: Q.text, about: 'STR-10-1' });
});

test('add_question about: a ref of an earlier add_requirement resolves; a task, a later or refused ref, a predicted id, an unknown id and a dropped requirement are refused', () => {
  const ok = run(15, BR, { ...Q, about: 'a' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.changes[1].resolved, { about: 'BR-15-1' });
  const refusal = (bad, re) => { const r = run(...bad); assert.equal(r.ok, false); assert.match(r.errors.join('\n'), re); };
  refusal([15, BR, { ...Q, about: 'BR-15-1' }], /unknown requirement BR-15-1/);
  refusal([15, { ...Q, about: 'a' }, BR], /named before it is added/);
  refusal([9, { op: 'add_task', ref: 't', title: 'x', satisfies: ['SWR-9-1'] }, { ...Q, about: 't' }], /is not a requirement/);
  refusal([9, { ...Q, about: 'T-9-1' }], /unknown/);
  refusal([9, { ...Q, about: 'STR-9-9' }], /unknown requirement STR-9-9/);
  refusal([15, { ...BR, level: 'nope' }, { ...Q, about: 'a' }], /refused/);
  const f = card(10);
  f.requirements.find((r) => r.id === 'STR-10-1').status = 'dropped';
  const r = validateProposal(f, prop(10, { ...Q, about: 'STR-10-1' }));
  assert.match(r.errors.join('\n'), /about names no live requirement: STR-10-1/);
});

test('add_question refuses a bad text one fault at a time, a done card and the cap', () => {
  for (const [text, re] of [['', /text must be one line/], ['x'.repeat(301), /text must be one line/], ['two\nlines', /text must be one line/]]) {
    const r = run(10, { ...Q, text });
    assert.match(r.errors.join('\n'), re);
  }
  assert.equal(run(10, { ...Q, text: 'x'.repeat(300) }).ok, true);
  assert.equal(validateProposal(card(5), prop(5, Q)).ok, false);
  assert.equal(validateProposal(withOpen(15, 19), prop(15, Q)).ok, true);
  const full = validateProposal(withOpen(15, 20), prop(15, Q, Q));
  assert.equal(full.ok, false);
  assert.deepEqual(full.errors, ['Card #15 already has 20 open questions for the developer.']);
});

test('a proposal with a then key is still refused by normalizeProposal', () => {
  const r = normalizeProposal({ ...prop(15, BR), then: 'continue' });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /Unknown field "then"/);
});

// ---- remove_requirement, answer_question, edit_task in Build, editStoredChange ----
/** Card #10 with a software requirement that derives from nothing (the only kind Chat may propose to remove). */
const withLoose = (over = {}, extra = {}) => {
  const f = card(10);
  f.requirements.push({ ...f.requirements.find((r) => r.id === 'SWR-10-2'), id: 'SWR-10-3', derivesFrom: [], statement: 'The service shall keep a loose row.', ...over });
  Object.assign(f, extra);
  return f;
};
const RM = { op: 'remove_requirement', id: 'SWR-10-3' };
const errorsOf = (f, ...changes) => validateProposal(f, prop(f.n, ...changes)).errors;

test('remove_requirement: valid for a loose draft, with before and the row gone; every refusal beside its twin', () => {
  const f = withLoose();
  const ok = validateProposal(f, prop(10, RM));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.next.requirements.some((r) => r.id === 'SWR-10-3'), false);
  assert.equal(f.requirements.some((r) => r.id === 'SWR-10-3'), true, 'the input is untouched');
  assert.deepEqual(ok.changes[0].before, { statement: 'The service shall keep a loose row.', derivesFrom: [] });
  assert.equal(ok.changes[0].mode, 'dev');
  const refusals = [
    ['a business requirement', card(10), { op: 'remove_requirement', id: 'BR-10-1' }, 'Change 1: BR-10-1 is a business requirement: only the person removes it.'],
    ['a live parent', card(10), { op: 'remove_requirement', id: 'SWR-10-2' }, 'Change 1: SWR-10-2 derives from STR-10-1: only a requirement that derives from nothing is removed.'],
    ['a child', withLoose(), { op: 'remove_requirement', id: 'SWR-10-3' }, 'Change 1: SWR-10-3 has SWR-10-9 below it.'],
    ['a task', withLoose(), { op: 'remove_requirement', id: 'SWR-10-3' }, 'Change 1: SWR-10-3 has T-10-1 below it.'],
    ['agreed', withLoose({ status: 'agreed' }), RM, 'Change 1: SWR-10-3 was agreed: only the person removes it.'],
    ['agreed once', withLoose({ agreedVersion: 1 }), RM, 'Change 1: SWR-10-3 was agreed: only the person removes it.'],
    ['dropped', withLoose({ status: 'dropped' }), RM, 'Change 1: SWR-10-3 is dropped.'],
    ['unknown', withLoose(), { op: 'remove_requirement', id: 'SWR-10-8' }, 'Change 1: unknown requirement SWR-10-8.'],
  ];
  refusals[2][1].requirements.push({ ...refusals[2][1].requirements.find((r) => r.id === 'SWR-10-2'), id: 'SWR-10-9', derivesFrom: ['SWR-10-3'] });
  refusals[3][1].tasks.push({ id: 'T-10-1', title: 'T', size: 'M', satisfies: ['SWR-10-3'] });
  for (const [name, f, change, expected] of refusals) {
    assert.deepEqual(validateProposal(f, prop(10, change)).errors, [expected], name);
  }
  // A row added earlier in the same proposal that derives from the removed one is below it too (and its twin: the add alone is fine).
  const sys = () => { const f = withLoose({ level: 'system', id: 'SWR-10-7' }); return f; };
  const kid = { ...SWR, derivesFrom: ['SWR-10-7'] };
  assert.deepEqual(errorsOf(sys(), kid), [], 'the twin: the added row alone');
  assert.deepEqual(errorsOf(sys(), kid, { op: 'remove_requirement', id: 'SWR-10-7' }), ['Change 2: SWR-10-7 has SWR-10-3 below it.'], 'a row added earlier');
  const closedCard = withLoose({}, { stage: 'plan' });
  assert.deepEqual(errorsOf(closedCard, RM), ['The software requirements are agreed. The developer has to reopen them before they can change.']);
  assert.deepEqual(errorsOf(withLoose(), RM), []);
  assert.equal(changeMode({ op: 'remove_requirement', id: 'STR-12-3' }), 'po');
  assert.deepEqual(errorsOf(card(12), { op: 'remove_requirement', id: 'STR-12-3' }), ['Change 1: STR-12-3 is a business requirement: only the person removes it.'].slice(1).concat(errorsOf(card(12), { op: 'remove_requirement', id: 'STR-12-3' })).slice(0, 1));
});

test('remove_requirement: a later change naming the removed id is unknown, in a derivesFrom, a set and a second removal', () => {
  const f = withLoose();
  const edit = (set) => ({ op: 'edit_requirement', id: 'SWR-10-1', set });
  assert.deepEqual(errorsOf(f, RM, edit({ derivesFrom: ['STR-10-1', 'SWR-10-3'] })), ['Change 2: unknown requirement SWR-10-3.']);
  assert.deepEqual(errorsOf(f, RM, { op: 'edit_requirement', id: 'SWR-10-3', set: { rationale: 'x' } }), ['Change 2: unknown requirement SWR-10-3.']);
  assert.deepEqual(errorsOf(f, RM, RM), ['Change 2: unknown requirement SWR-10-3.']);
});

test('answer_question: valid, replaces an answer, and refuses one fault at a time', () => {
  const ans = (id, text) => ({ op: 'answer_question', id, text });
  const ok = validateProposal(card(10), prop(10, ans('Q-10-1', ' Both parts. ')));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual([ok.changes[0].mode, ok.changes[0].before, ok.changes[0].text], ['dev', { answer: '' }, 'Both parts.']);
  assert.equal(ok.changes[0].shown.question, card(10).questions[0].text);
  assert.equal(ok.next.questions[0].answer.text, 'Both parts.');
  assert.equal(card(10).questions[0].answer, null, 'the input is untouched');
  const old = card(10).questions[1].answer.text;
  assert.deepEqual(validateProposal(card(10), prop(10, ans('Q-10-2', 'A new answer'))).changes[0].before, { answer: old });
  assert.deepEqual(errorsOf(card(10), ans('Q-10-2', old)), ['Change 1: Q-10-2 sets nothing new.']);
  assert.deepEqual(errorsOf(card(10), ans('Q-10-7', 'x')), ['Change 1: unknown question Q-10-7.']);
  assert.deepEqual(errorsOf(card(10), ans('Q-10-1', '  ')), ['Change 1: Write an answer (up to 2000 characters).']);
  assert.deepEqual(errorsOf(card(10), ans('Q-10-1', 'x'.repeat(2001))), ['Change 1: Write an answer (up to 2000 characters).']);
  assert.deepEqual(errorsOf(card(10), ans('Q-10-1', 'x'.repeat(2000))), []);
  const early = { ...card(10), stage: 'stakeholder' };
  assert.deepEqual(errorsOf(early, ans('Q-10-1', 'x')), ['Questions are answered from Ready for development to Validate.']);
  assert.deepEqual(errorsOf({ ...card(10), stage: 'done' }, ans('Q-10-1', 'x')), ['Card #10 is done. A change to an accepted feature is a new need.']);
  assert.deepEqual(normalizeProposal(prop(10, { op: 'answer_question', id: 'Q-10-1', text: 'x', set: {} })).errors, ['Change 1: unknown field "set".']);
});

test('staleChanges: an answer that moved since the proposal; an unchanged one is not stale', () => {
  const ch = [{ op: 'answer_question', id: 'Q-10-2', text: 'n' }];
  assert.deepEqual(staleChanges(card(10), ch, [{ answer: card(10).questions[1].answer.text }]), []);
  assert.deepEqual(staleChanges(card(10), ch, [{ answer: 'something else' }]), ['Q-10-2']);
  assert.deepEqual(staleChanges(card(10), [{ op: 'edit_need', set: {} }, { op: 'edit_need', set: {} }], [{ title: 'x' }, { title: 'y' }]), ['need']);
});

test('edit_task in Build: allowed before work starts, refused for a run, earlier runs or done, and when it leaves a requirement untasked', () => {
  const build = (mark) => { const f = card(8); if (mark) mark(f.tasks[0]); return f; };
  const edit = (set, id = 'T-8-1') => ({ op: 'edit_task', id, set });
  assert.deepEqual(validateProposal(build(), prop(8, edit({ title: 'Renamed' }))).errors, []);
  for (const mark of [(t) => { t.run = { status: 'error' }; }, (t) => { t.runs = [{ status: 'error' }]; }, (t) => { t.done = { how: 'hand' }; }]) {
    assert.deepEqual(validateProposal(build(mark), prop(8, edit({ title: 'Renamed' }))).errors, ['Change 1: T-8-1 has started: a task is edited before its work starts.']);
  }
  assert.deepEqual(validateProposal(build((t) => { t.run = { status: 'error' }; }), prop(8, edit({ title: 'Renamed' }, 'T-8-2'))).errors, [], 'the twin without a run');
  assert.deepEqual(errorsOf(build(), edit({ satisfies: ['SWR-8-2'] })), ['Every software requirement needs a task: SWR-8-1 would have none.']);
  const two = build();
  two.tasks[1].satisfies = ['SWR-8-1', 'SWR-8-2'];
  assert.deepEqual(errorsOf(two, edit({ satisfies: ['SWR-8-2'] })), []);
  assert.deepEqual(errorsOf(build(), { op: 'add_task', title: 'New', satisfies: ['SWR-8-1'] }), ['The tasks are created. The developer has to reopen the software requirements before tasks can change.']);
});

test('editStoredChange: an add, an edit and a task take the fields; every refusal is one sentence', () => {
  const f = card(15);
  const stored = previewProposal(f, validateProposal(f, prop(15, BR, STR)));
  const added = editStoredChange(stored, 0, { statement: 'The organisation shall see every waiting review in one list.' });
  assert.equal(added.ok, true);
  assert.equal(added.stored.changes[0].statement, 'The organisation shall see every waiting review in one list.');
  assert.equal(stored.changes[0].statement, BR.statement, 'the input is not mutated');
  assert.deepEqual(Object.keys(added.stored.changes[1]).sort(), Object.keys(stored.changes[1]).sort(), 'no new field');
  const g = card(12);
  const fix = { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured in the test environment.' };
  const es = previewProposal(g, validateProposal(g, prop(12, { op: 'edit_requirement', id: 'STR-12-3', set: fix, })));
  const edited = editStoredChange(es, 0, { rationale: 'Because.' });
  assert.deepEqual(edited.stored.changes[0].set, { ...fix, rationale: 'Because.' });
  const t = card(9);
  const ts = previewProposal(t, validateProposal(t, prop(9, { op: 'edit_task', id: 'T-9-1', set: { title: 'A' } })));
  assert.deepEqual(editStoredChange(ts, 0, { size: 'L' }).stored.changes[0].set, { title: 'A', size: 'L' });
  const no = (...args) => editStoredChange(...args).errors;
  assert.deepEqual(no(stored, 0, { level: 'system' }), ['Change 1: unknown field "level".']);
  assert.deepEqual(no(stored, 0, { ref: 'z' }), ['Change 1: unknown field "ref".']);
  assert.deepEqual(no(ts, 0, { satisfies: ['SWR-9-1'], derivesFrom: [] }), ['Change 1: unknown field "derivesFrom".']);
  assert.deepEqual(no(stored, 5, { statement: 'x' }), ['There is no change 6 on this card.']);
  assert.deepEqual(no(stored, 0, {}), ['Change 1: nothing to change.']);
  assert.deepEqual(no(stored, 0, [1]), ['Change 1: nothing to change.']);
  const q = { ...stored, changes: [{ op: 'add_question', text: 'x', id: 'Q-1' }] };
  assert.deepEqual(no(q, 0, { text: 'y' }), ['Change 1: a add_question change is not edited on the page.']);
});

test('a real card re-validates after editStoredChange, and checkStored notices a row that moved or warnings that differ', () => {
  const g = card(12);
  const stored = previewProposal(g, validateProposal(g, prop(12, { op: 'edit_requirement', id: 'STR-12-3', set: { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured in the test environment.' } })));
  assert.deepEqual(checkStored(g, stored).reasons, []);
  const moved = card(12);
  moved.requirements.find((r) => r.id === 'STR-12-3').statement = 'The notification shall be sent now.';
  assert.deepEqual(checkStored(moved, stored).reasons, ['STR-12-3 changed since this was proposed.']);
  const edited = editStoredChange(stored, 0, { acceptance: 'Measured twice.' }).stored;
  assert.deepEqual(checkStored(moved, edited).reasons.length, 1, 'still noticed after an edit of the stored card');
  assert.deepEqual(checkStored(g, { ...stored, warnings: ['x'] }).reasons, ['What applying this would change is different now. Ask in Chat to propose it again.']);
  assert.deepEqual(splitStored({ changes: [{ op: 'answer_question', id: 'Q', text: 't', mode: 'dev', before: { answer: '' }, shown: { question: 'q' } }] }).raw.changes, [{ op: 'answer_question', id: 'Q', text: 't' }]);
});

// ---- record_result (Verify and Validate) ----
const rr = (id, outcome, extra = {}) => ({ op: 'record_result', id, outcome, evidence: 'I read test/x.test.mjs.', ...extra });
const RUN = { runId: 'run-abc', pipelineId: 'pipe-1', branch: 'worca-cc/x', status: 'done' };
/** #7 (Verify) with a run on T-7-1 and, beside it, a second software requirement with a task of its own that has a run. */
function card7() {
  const f = structuredClone(card(7));
  f.tasks[0].run = { ...RUN };
  const other = { ...structuredClone(f.requirements.find((r) => r.id === 'SWR-7-1')), id: 'SWR-7-9' };
  f.requirements.push(other);
  f.tasks.push({ ...structuredClone(f.tasks[0]), id: 'T-7-9', satisfies: ['SWR-7-9'], run: { ...RUN, runId: 'run-other' } });
  return f;
}
const on = (f, ...changes) => validateProposal(f, prop(f.n, ...changes));

test('record_result: passed on SWR-7-1 in Verify is valid, its mode is dev, before is { version: 1, resultAt: \'\' }', () => {
  const r = on(card(7), rr('SWR-7-1', 'passed'));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.changes, [{ op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: 'I read test/x.test.mjs.', mode: 'dev', before: { version: 1, resultAt: '' } }]);
  assert.deepEqual(r.warnings, []);
});

test('record_result: accepted on STR-6-1 in Validate is valid with blank evidence, its mode is po', () => {
  const r = on(card(6), { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.changes[0].mode, 'po');
  assert.equal(r.changes[0].evidence, '');
});

test('record_result: each refusal beside its twin, changed in one key', () => {
  const dropped = card7();
  dropped.requirements.find((r) => r.id === 'SWR-7-9').status = 'dropped';
  const noRun = card7();
  delete noRun.tasks[0].run;
  const business = (f) => f.requirements.find((r) => r.level === 'business').id;
  const cases = [
    ['SWR in Validate', [{ ...card7(), stage: 'validate' }, rr('SWR-7-1', 'passed')], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: Results on software requirements are recorded in Verify.'],
    ['STR in Verify', [card7(), rr('STR-7-1', 'accepted')], [{ ...card7(), stage: 'validate' }, rr('STR-7-1', 'accepted')], 'Change 1: Results on stakeholder requirements are recorded in Validate.'],
    ['accepted on SWR', [card7(), rr('SWR-7-1', 'accepted')], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: The outcome must be one of: passed, failed, gap.'],
    ['passed on STR', [{ ...card7(), stage: 'validate' }, rr('STR-7-1', 'passed')], [{ ...card7(), stage: 'validate' }, rr('STR-7-1', 'accepted')], 'Change 1: The outcome must be one of: accepted, rejected.'],
    ...['passed', 'failed', 'gap'].map((o) => [`blank on ${o}`, [card7(), rr('SWR-7-1', o, { evidence: '   ' })], [card7(), rr('SWR-7-1', o)], 'Change 1: Say what you saw, in 1 to 1000 characters.']),
    ['blank on rejected', [{ ...card7(), stage: 'validate' }, rr('STR-7-1', 'rejected', { evidence: '' })], [{ ...card7(), stage: 'validate' }, rr('STR-7-1', 'rejected')], 'Change 1: Say what you saw, in 1 to 1000 characters.'],
    ['too long', [card7(), rr('SWR-7-1', 'passed', { evidence: 'x'.repeat(1001) })], [card7(), rr('SWR-7-1', 'passed', { evidence: ` ${'x'.repeat(1000)} ` })], 'Change 1: Say what you saw, in 1 to 1000 characters.'],
    ['unknown id', [card7(), rr('SWR-7-77', 'passed')], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: unknown requirement SWR-7-77.'],
    ['business', [card7(), rr(business(card7()), 'passed')], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: Business requirements get no result.'],
    ['dropped', [dropped, rr('SWR-7-9', 'passed')], [card7(), rr('SWR-7-9', 'passed')], 'Change 1: SWR-7-9 is dropped.'],
    ['task of another requirement', [card7(), rr('SWR-7-1', 'passed', { task: 'T-7-9' })], [card7(), rr('SWR-7-1', 'passed', { task: 'T-7-1' })], 'Change 1: T-7-9 is not a task below SWR-7-1.'],
    ['task with no run', [noRun, rr('SWR-7-1', 'passed', { task: 'T-7-1' })], [card7(), rr('SWR-7-1', 'passed', { task: 'T-7-1' })], 'Change 1: T-7-1 has no run.'],
    ['bad evidence type', [card7(), rr('SWR-7-1', 'passed', { evidence: 3 })], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: evidence must be text.'],
    ['bad outcome type', [card7(), rr('SWR-7-1', 3)], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: outcome must be text.'],
    ['bad id type', [card7(), rr(3, 'passed')], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: id must name the requirement.'],
    ['bad task type', [card7(), rr('SWR-7-1', 'passed', { task: 3 })], [card7(), rr('SWR-7-1', 'passed')], 'Change 1: task must name a task.'],
  ];
  for (const [name, [bf, bad], [gf, good], expected] of cases) {
    assert.deepEqual(on(gf, good).errors, [], `${name}: twin validates`);
    const r = on(bf, bad);
    assert.equal(r.ok, false, name);
    assert.deepEqual(r.errors, [expected], name);
  }
});

test('record_result: task null is no task', () => {
  const r = on(card(7), rr('SWR-7-1', 'passed', { task: null }));
  assert.equal(r.ok, true);
  assert.equal('task' in r.changes[0], false);
});

test('record_result: the same id twice is refused', () => {
  assert.deepEqual(on(card7(), rr('SWR-7-1', 'passed'), rr('SWR-7-9', 'passed')).errors, []);
  assert.deepEqual(on(card7(), rr('SWR-7-1', 'passed'), rr('SWR-7-1', 'failed')).errors, ['Change 2: SWR-7-1 is named twice.']);
});

test('record_result: a PO accept card has mode po', () => {
  assert.equal(changeMode({ op: 'record_result', id: 'STR-6-1' }), 'po');
  assert.equal(changeMode({ op: 'record_result', id: 'SWR-6-1' }), 'dev');
  assert.equal(changeMode({ op: 'record_result', id: 'SYR-6-1' }), 'dev');
});

test('record_result: accepting STR-6-1 warns about the recorded gap below it', () => {
  const accept = { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' };
  assert.deepEqual(on(card(6), accept).warnings, ['SWR-6-2 is a recorded gap: accepting STR-6-1 accepts it.']);
  assert.deepEqual(on(card(6), { op: 'record_result', id: 'STR-6-1', outcome: 'rejected', evidence: 'No.' }).warnings, []);
  const two = structuredClone(card(6));
  const gap = two.requirements.find((r) => r.id === 'SWR-6-2');
  two.requirements.push({ ...structuredClone(gap), id: 'SWR-6-3' });
  assert.deepEqual(on(two, accept).warnings, ['SWR-6-2, SWR-6-3 are recorded gaps: accepting STR-6-1 accepts them.']);
});

test('record_result: next holds the result with at null, by, method, version, task and run copied from the task', () => {
  const f = card7();
  const r = validateProposal(f, prop(7, rr('SWR-7-1', 'passed', { task: 'T-7-1' })), { who: (m) => `x-${m}` });
  const row = r.next.requirements.find((x) => x.id === 'SWR-7-1');
  assert.deepEqual(row.result, { outcome: 'passed', evidence: 'I read test/x.test.mjs.', method: row.method, version: 1, by: 'x-dev', at: null, task: 'T-7-1',
    run: { runId: 'run-abc', pipelineId: 'pipe-1', branch: 'worca-cc/x' } });
  assert.equal(row.status, 'verified');
  assert.equal(f.requirements.find((x) => x.id === 'SWR-7-1').result, undefined, 'the input card is untouched');
  const po = validateProposal(card(6), prop(6, { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' }), { who: (m) => `x-${m}` });
  assert.deepEqual(po.next.requirements.find((x) => x.id === 'STR-6-1').result, { outcome: 'accepted', evidence: '', version: card(6).requirements.find((x) => x.id === 'STR-6-1').version, by: 'x-po', at: null, gaps: ['SWR-6-2'] });
});

test('record_result: on a done card the proposal is refused as today', () => {
  assert.deepEqual(on(card(5), rr('SWR-5-1', 'passed')).errors, ['Card #5 is done. A change to an accepted feature is a new need.']);
});

test('staleChanges: record_result is stale when the version moved, when a result was recorded since, and not when unchanged', () => {
  const f = card(7);
  const stored = previewProposal(f, on(f, rr('SWR-7-1', 'passed')));
  const { raw, befores } = splitStored(stored);
  assert.deepEqual(staleChanges(f, raw.changes, befores), []);
  const moved = structuredClone(f);
  moved.requirements.find((r) => r.id === 'SWR-7-1').version = 2;
  assert.deepEqual(staleChanges(moved, raw.changes, befores), ['SWR-7-1']);
  const recorded = structuredClone(f);
  recorded.requirements.find((r) => r.id === 'SWR-7-1').result = { outcome: 'failed', evidence: 'No.', version: 1, at: '2026-12-10T10:00:00.000Z' };
  assert.deepEqual(staleChanges(recorded, raw.changes, befores), ['SWR-7-1']);
});

test('record_result: splitStored gives back exactly the input keys, and they validate again', () => {
  const f = card7();
  const input = rr('SWR-7-1', 'passed', { task: 'T-7-1' });
  const stored = previewProposal(f, on(f, input));
  const { raw } = splitStored(stored);
  assert.deepEqual(raw.changes, [input]);
  assert.equal(normalizeProposal(raw).ok, true);
});

test('checkStored: an accept whose gaps below changed since the proposal is refused', () => {
  const f = card(6);
  const stored = previewProposal(f, on(f, { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' }));
  assert.deepEqual(checkStored(f, stored).reasons, []);
  const moved = structuredClone(f);
  const swr = moved.requirements.find((r) => r.id === 'SWR-6-1');
  swr.result = { ...swr.result, outcome: 'gap', evidence: 'Not tried.', at: '2026-12-11T10:00:00.000Z' };
  swr.status = 'agreed';
  assert.deepEqual(checkStored(moved, stored).reasons, ['What applying this would change is different now. Ask in Chat to propose it again.']);
});
