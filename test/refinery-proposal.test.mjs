// Refinery: a Chat proposal checked against a card (src/shared/refinery/proposal.mjs). Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROPOSAL_LIMITS, changeMode, normalizeProposal, previewProposal, splitStored, validateProposal } from '../src/shared/refinery/proposal.mjs';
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
    closed('edit of a task after plan', stage(9, 'build'), editTask({ title: 'n' }), 'plan', 'The tasks are created. The developer has to reopen the software requirements before tasks can change.'),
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
    row('remove op', 12, [{ op: 'remove_requirement', id: 'STR-12-3' }], [editStr(fix)], 'Change 1: unknown op "remove_requirement".'),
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
