// Refinery: applying a Chat proposal to the stored board (src/core/refinery/store.mjs applyProposal).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { RefineryError, applyProposal, listFeatures, passGate, reopen, updateRequirement } from '../src/core/refinery/store.mjs';
import { resetSample } from './helpers/refinery-board.mjs';
import { previewProposal, validateProposal } from '../src/shared/refinery/proposal.mjs';

useTempHome(after);
const file = () => join(worcaHome(), 'refinery.json');
beforeEach(() => rmSync(file(), { force: true }));
const card = (n) => listFeatures().find((f) => f.n === n);
const bytes = () => readFileSync(file(), 'utf8');
/** The card Chat would store for these changes, checked against the board as it is now. */
function stored(n, ...changes) {
  const f = card(n);
  const r = validateProposal(f, { feature: n, summary: 'Draft', changes });
  assert.deepEqual(r.errors, []);
  return previewProposal(f, r);
}
function refused(n, proposal, who = 'Ann') {
  let caught = null;
  try { applyProposal(n, proposal, { who }); } catch (err) { caught = err; }
  assert.ok(caught instanceof RefineryError, 'refused with a RefineryError');
  return caught;
}
const BR = { op: 'add_requirement', ref: 'a', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' };
const STR = { op: 'add_requirement', level: 'stakeholder', statement: 'A reviewer shall see the age of every waiting review.', rationale: 'Old reviews are picked first.',
  acceptance: 'The review list shows the age in hours.', derivesFrom: ['a'] };
const NEED = { op: 'edit_need', set: { title: 'Shorter reviews' } };
const EDIT_STR = { op: 'edit_requirement', id: 'STR-9-1', set: { acceptance: 'A request for test-1 returns the version.' } };

test('reading an empty home writes no file', () => {
  assert.equal(card(15).stage, 'need');
  assert.equal(existsSync(file()), false);
});

test('a stored card applies whole: ids, owner, events, written, and Need moves on', () => {
  const proposal = stored(15, BR, STR, NEED);
  const { feature, written } = applyProposal(15, proposal, { who: (mode) => `Ann-${mode}` });
  assert.deepEqual(written, ['BR-15-1', 'STR-15-1', 'need']);
  const f = card(15);
  assert.deepEqual(f, feature);
  assert.equal(f.stage, 'stakeholder');
  assert.equal(f.title, 'Shorter reviews');
  assert.deepEqual(f.requirements.map((r) => [r.id, r.owner, r.status]), [['BR-15-1', 'Ann-po', 'draft'], ['STR-15-1', 'Ann-po', 'draft']]);
  assert.deepEqual(f.requirements[1].derivesFrom, ['BR-15-1']);
  assert.deepEqual(f.events.slice(-3).map((e) => [e.who, e.what]), [['Ann-po', 'BR-15-1 added (proposed in Chat)'], ['Ann-po', 'STR-15-1 added (proposed in Chat)'], ['Ann-po', 'Need changed (proposed in Chat)']]);
});

test('the third of three changes failing leaves the file byte for byte', () => {
  resetSample();
  const proposal = stored(15, BR, STR, NEED);
  proposal.changes[2] = { ...proposal.changes[2], set: { title: '' } };
  const before = bytes();
  const err = refused(15, proposal);
  assert.equal(err.status, 409);
  assert.deepEqual(err.reasons, ['Change 3: title is blank.']);
  assert.equal(bytes(), before);
});

test('a stale before is refused; the same proposal applies on the unchanged card', () => {
  const open = () => { resetSample(); return stored(12, { op: 'edit_requirement', id: 'STR-12-1', set: { acceptance: 'Two notifications.' } }); };
  assert.deepEqual(applyProposal(12, open(), { who: 'Ann' }).written, ['STR-12-1']);
  const proposal = open();
  updateRequirement(12, 'STR-12-1', { mode: 'po', who: 'Bo', acceptance: 'Changed meanwhile.' });
  const before = bytes();
  assert.deepEqual(refused(12, proposal).reasons, ['STR-12-1 changed since this was proposed.']);
  assert.equal(bytes(), before);
});

test('a stale need and a vanished card are refused', () => {
  resetSample();
  const proposal = stored(15, NEED);
  proposal.changes[0].before = { title: 'Something older' };
  assert.deepEqual(refused(15, proposal).reasons, ['The need changed since this was proposed.']);
  assert.equal(refused(99, { ...proposal, feature: 99 }).status, 404);
});

test('a level agreed through its gate refuses the waiting proposal', () => {
  const draft = () => { resetSample(); return stored(15, BR, STR); };
  assert.equal(applyProposal(15, draft(), { who: 'Ann' }).written.length, 2);
  const proposal = draft();
  applyProposal(15, stored(15, BR, STR), { who: 'Bo' });
  passGate(15, 'agree-stakeholder', { mode: 'po', who: 'Bo' });
  const before = bytes();
  assert.deepEqual(refused(15, proposal).reasons, ['The stakeholder requirements are agreed. The PO has to reopen them before they can change.']);
  assert.equal(bytes(), before);
});

test('an edit of a draft that was agreed and reopened meanwhile is refused: the card never warned of a new version', () => {
  const proposed = () => {
    resetSample();
    applyProposal(15, stored(15, BR, STR), { who: 'Ann' });
    return stored(15, { op: 'edit_requirement', id: 'STR-15-1', set: { rationale: 'Another reason.' } });
  };
  assert.deepEqual(applyProposal(15, proposed(), { who: 'Ann' }).written, ['STR-15-1']);
  const proposal = proposed();
  passGate(15, 'agree-stakeholder', { mode: 'po', who: 'Bo' });
  reopen(15, { mode: 'po', who: 'Bo', why: 'One more case' });
  const before = bytes();
  assert.deepEqual(refused(15, proposal).reasons, ['What applying this would change is different now. Ask in Chat to propose it again.']);
  assert.equal(bytes(), before);
});

test('a dependant added meanwhile is refused: the card did not name it as becoming suspect', () => {
  const reopened = () => {
    resetSample();
    const data = JSON.parse(bytes());
    data.features.find((x) => x.n === 9).stage = 'stakeholder';
    writeFileSync(file(), JSON.stringify(data));
  };
  reopened();
  const proposal = stored(9, EDIT_STR);
  const data = JSON.parse(bytes());
  const f = data.features.find((x) => x.n === 9);
  f.requirements.push({ ...f.requirements.find((r) => r.id === 'SWR-9-1'), id: 'SWR-9-9' });
  writeFileSync(file(), JSON.stringify(data));
  const before = bytes();
  assert.deepEqual(refused(9, proposal).reasons, ['What applying this would change is different now. Ask in Chat to propose it again.']);
  assert.equal(bytes(), before);
});

test('without a name the owner is the mode', () => {
  resetSample();
  applyProposal(15, stored(15, BR), {});
  assert.deepEqual([card(15).requirements[0].owner, card(15).events.at(-1).who], ['PO', 'PO']);
});

test('an edit through Chat follows the same rules as an edit in the card', () => {
  // #9 reopened by the PO: its stakeholder requirements are agreed and open again.
  const reopened = () => {
    resetSample();
    const data = JSON.parse(bytes());
    const f = data.features.find((x) => x.n === 9);
    f.stage = 'stakeholder';
    f.requirements.find((r) => r.id === 'STR-9-1').suspect = true;
    writeFileSync(file(), JSON.stringify(data));
  };
  reopened();
  updateRequirement(9, 'STR-9-1', { mode: 'po', who: 'Ann', ...EDIT_STR.set });
  const byHand = card(9);
  reopened();
  const { written } = applyProposal(9, stored(9, EDIT_STR), { who: 'Ann' });
  const byChat = card(9);
  assert.deepEqual(written, ['STR-9-1']);
  assert.deepEqual(byChat.requirements, byHand.requirements);
  assert.deepEqual(byChat.tasks, byHand.tasks);
  assert.equal(byChat.stage, 'stakeholder');
  const r = byChat.requirements.find((x) => x.id === 'STR-9-1');
  assert.deepEqual([r.version, r.agreedVersion, r.status, r.suspect], [2, 1, 'draft', undefined]);
  assert.deepEqual(byChat.requirements.filter((x) => x.suspect).map((x) => x.id), ['SWR-9-1', 'SWR-9-2']);
  assert.equal(byChat.events.at(-1).what, 'STR-9-1 changed: version 2 (proposed in Chat)');
});

test('tasks are added and edited; no stage moves', () => {
  resetSample();
  const { written } = applyProposal(9, stored(9, { op: 'add_task', title: 'Answer unknown environments', satisfies: ['SWR-9-2'] }, { op: 'edit_task', id: 'T-9-1', set: { size: 'L' } }), { who: 'Ivo' });
  assert.deepEqual(written, ['T-9-2', 'T-9-1']);
  const f = card(9);
  assert.equal(f.stage, 'plan');
  assert.deepEqual(f.tasks.map((t) => [t.id, t.size]), [['T-9-1', 'L'], ['T-9-2', 'M']]);
  assert.deepEqual(f.events.slice(-2).map((e) => e.what), ['T-9-2 added (proposed in Chat)', 'T-9-1 changed (proposed in Chat)']);
});

test('applyProposal writes an add_question: at, event, written, about through a same-proposal ref', () => {
  const proposal = stored(15, BR, { op: 'add_question', text: 'Which queue does it use?', about: 'a' });
  assert.equal(proposal.changes[1].resolved.about, 'BR-15-1');
  const { written } = applyProposal(15, proposal, { who: 'Ann' });
  assert.deepEqual(written, ['BR-15-1', 'Q-15-1']);
  const f = card(15);
  assert.equal(f.questions.length, 1);
  assert.equal(f.questions[0].about, 'BR-15-1');
  assert.match(f.questions[0].at, /^\d{4}-\d\d-\d\dT/);
  assert.equal(f.events.at(-1).what, 'Q-15-1 passed to the developer');
  assert.equal(f.seq.question, 1);
});

test('a feature without questions gets no questions key from a proposal that adds none', () => {
  applyProposal(15, stored(15, BR), { who: 'Ann' });
  assert.equal(Object.hasOwn(card(15), 'questions'), false);
});

// ---- removal, answers, a held card, reviseProposal ----
import { holdCard, reviseProposal } from '../src/core/refinery/store.mjs';

/** Card #10 with a loose draft software requirement stored on the board. */
function withLoose() {
  resetSample();
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  const f = data.features.find((x) => x.n === 10);
  f.requirements.push({ ...f.requirements.find((r) => r.id === 'SWR-10-2'), id: 'SWR-10-3', derivesFrom: [], statement: 'The service shall keep a loose row.' });
  writeFileSync(file(), JSON.stringify(data));
}
const RM = { op: 'remove_requirement', id: 'SWR-10-3' };

test('Apply removes a requirement and records it; a removal whose target got a parent since is refused as stale', () => {
  withLoose();
  const proposal = stored(10, RM);
  const { written } = applyProposal(10, proposal, { who: 'Ann' });
  assert.deepEqual(written, ['SWR-10-3']);
  assert.equal(card(10).requirements.some((r) => r.id === 'SWR-10-3'), false);
  assert.equal(card(10).events.at(-1).what, 'SWR-10-3 removed (proposed in Chat)');
  withLoose();
  const again = stored(10, RM);
  updateRequirement(10, 'SWR-10-3', { mode: 'dev', who: 'Ann', derivesFrom: ['STR-10-1'] });
  const before = bytes();
  assert.match(refused(10, again).message, /SWR-10-3 changed since this was proposed\./);
  assert.equal(bytes(), before);
});

test('Apply answers an open question, replaces an answer, and refuses one whose answer changed since', () => {
  resetSample();
  const open = stored(10, { op: 'answer_question', id: 'Q-10-1', text: 'Both parts.' });
  const { written } = applyProposal(10, open, { who: 'Ann' });
  assert.deepEqual(written, ['Q-10-1']);
  const q = card(10).questions.find((x) => x.id === 'Q-10-1');
  assert.deepEqual([q.answer.text, q.answer.by, typeof q.answer.at], ['Both parts.', 'Ann', 'string']);
  assert.equal(card(10).events.at(-1).what, 'Q-10-1 answered (proposed in Chat)');
  const replace = stored(10, { op: 'answer_question', id: 'Q-10-1', text: 'Only one part.' });
  applyProposal(10, replace, { who: 'Ann' });
  assert.equal(card(10).questions.find((x) => x.id === 'Q-10-1').answer.text, 'Only one part.');
  const late = stored(10, { op: 'answer_question', id: 'Q-10-1', text: 'A third.' });
  applyProposal(10, stored(10, { op: 'answer_question', id: 'Q-10-1', text: 'Moved on.' }), { who: 'Ann' });
  const before = bytes();
  assert.match(refused(10, late).message, /Q-10-1 changed since this was proposed\./);
  assert.equal(bytes(), before);
});

test('Apply while the card is held is refused and writes nothing; the same card applies after the release', () => {
  resetSample();
  const proposal = stored(15, BR);
  const before = bytes();
  const release = holdCard(15);
  try {
    const err = refused(15, proposal);
    assert.deepEqual(err.status, 409);
    assert.equal(err.message, 'A start is in progress for this card.');
  } finally { release(); }
  assert.equal(bytes(), before);
  assert.deepEqual(applyProposal(15, proposal, { who: 'Ann' }).written, ['BR-15-1']);
});

test('reviseProposal returns the edited card and writes nothing; refuses a stale card and a card whose warnings moved', () => {
  resetSample();
  const proposal = { ...stored(12, { op: 'edit_requirement', id: 'STR-12-3', set: { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured in the test environment.' } }), then: 'continue' };
  const before = bytes();
  const next = reviseProposal(12, proposal, { index: 0, set: { acceptance: 'Measured twice.' } });
  assert.equal(bytes(), before);
  assert.deepEqual([next.edited, next.result, next.then, next.changes[0].set.acceptance], [true, null, 'continue', 'Measured twice.']);
  const refuse = (p, a) => { try { reviseProposal(12, p, a); } catch (e) { return e; } assert.fail('refused'); };
  const bad = refuse(proposal, { index: 0, set: { statement: 'x' } });
  assert.equal(bad.code, 'REFINERY_EDIT_REFUSED');
  assert.ok(bad.reasons.length >= 1);
  updateRequirement(12, 'STR-12-3', { mode: 'po', who: 'Ann', statement: 'The notification shall change.' });
  assert.deepEqual(refuse(proposal, { index: 0, set: { acceptance: 'Again.' } }).reasons, ['STR-12-3 changed since this was proposed.']);
  assert.equal(refuse({ ...proposal, warnings: ['x'] }, { index: 0, set: { acceptance: 'Again.' } }).code, 'REFINERY_EDIT_REFUSED');
});

// ---- record_result: a result proposed in Chat ----
const RR = (id, outcome, evidence = 'I read test/report.test.mjs.', extra = {}) => ({ op: 'record_result', id, outcome, evidence, ...extra });
/** Edit the board file in place, without a reset. */
function editBoard(n, change) {
  const data = JSON.parse(bytes());
  change(data.features.find((x) => x.n === n));
  writeFileSync(file(), JSON.stringify(data));
}
const fresh = () => { resetSample(); };
const row = (n, id) => card(n).requirements.find((r) => r.id === id);

test('Apply records passed on SWR-7-1: verified, stamped later than every result, one event, the stage stays verify', () => {
  fresh();
  editBoard(7, (f) => { f.requirements.find((r) => r.id === 'STR-7-1').result = { outcome: 'accepted', evidence: '', version: 1, by: 'x', at: '2099-01-01T00:00:00.000Z' }; });
  const before = card(7).events.length;
  const { written } = applyProposal(7, stored(7, RR('SWR-7-1', 'passed')), { who: (mode) => `Ann-${mode}` });
  assert.deepEqual(written, ['SWR-7-1']);
  const r = row(7, 'SWR-7-1');
  assert.equal(r.status, 'verified');
  assert.equal(r.result.at, '2099-01-01T00:00:00.001Z', 'later than every earlier result');
  assert.equal(r.result.by, 'Ann-dev');
  assert.equal(r.result.evidence, 'I read test/report.test.mjs.');
  const f = card(7);
  assert.equal(f.stage, 'verify');
  assert.deepEqual(f.events.slice(before).map((e) => [e.who, e.what]), [['Ann-dev', 'SWR-7-1 verified (proposed in Chat)']]);
});

test('Apply of an accept above a gap stores the gaps and names them in the event; the stage stays validate', () => {
  fresh();
  applyProposal(6, stored(6, { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' }), { who: 'Pat' });
  const r = row(6, 'STR-6-1');
  assert.deepEqual(r.result.gaps, ['SWR-6-2']);
  assert.equal(r.status, 'validated');
  assert.ok(!Number.isNaN(Date.parse(r.result.at)));
  const f = card(6);
  assert.equal(f.stage, 'validate');
  assert.equal(f.events.at(-1).what, 'STR-6-1 accepted with a gap: SWR-6-2 (proposed in Chat)');
});

test('Apply of failed, gap and rejected writes their words with the suffix', () => {
  for (const [outcome, what] of [['failed', 'failed verification'], ['gap', 'recorded as a gap']]) {
    fresh();
    applyProposal(7, stored(7, RR('SWR-7-1', outcome)), { who: 'Ann' });
    assert.equal(card(7).events.at(-1).what, `SWR-7-1 ${what} (proposed in Chat)`);
  }
  fresh();
  applyProposal(6, stored(6, RR('STR-6-1', 'rejected', 'The export is empty.')), { who: 'Pat' });
  assert.equal(card(6).events.at(-1).what, 'STR-6-1 not accepted (proposed in Chat)');
});

test('Apply over an existing result moves the old one to results, oldest first', () => {
  fresh();
  applyProposal(7, stored(7, RR('SWR-7-1', 'failed', 'One.')), { who: 'Ann' });
  applyProposal(7, stored(7, RR('SWR-7-1', 'gap', 'Two.')), { who: 'Ann' });
  applyProposal(7, stored(7, RR('SWR-7-1', 'passed', 'Three.')), { who: 'Ann' });
  const r = row(7, 'SWR-7-1');
  assert.deepEqual(r.results.map((x) => x.evidence), ['One.', 'Two.']);
  assert.equal(r.result.evidence, 'Three.');
});

test('Apply with task stores task and run', () => {
  fresh();
  editBoard(7, (f) => { f.tasks.find((t) => t.id === 'T-7-1').run = { runId: 'run-abc', pipelineId: 'pipe-1', branch: 'worca-cc/x', status: 'done' }; });
  applyProposal(7, stored(7, RR('SWR-7-1', 'passed', 'Read.', { task: 'T-7-1' })), { who: 'Ann' });
  const res = row(7, 'SWR-7-1').result;
  assert.equal(res.task, 'T-7-1');
  assert.deepEqual(res.run, { runId: 'run-abc', pipelineId: 'pipe-1', branch: 'worca-cc/x' });
});

test('two results in one Apply get strictly increasing at', () => {
  fresh();
  editBoard(7, (f) => {
    const base = f.requirements.find((r) => r.id === 'SWR-7-1');
    f.requirements.push({ ...structuredClone(base), id: 'SWR-7-2' });
  });
  assert.deepEqual(applyProposal(7, stored(7, RR('SWR-7-1', 'passed'), RR('SWR-7-2', 'passed')), { who: 'Ann' }).written, ['SWR-7-1', 'SWR-7-2']);
  const [a, b] = [row(7, 'SWR-7-1').result.at, row(7, 'SWR-7-2').result.at];
  assert.ok(Date.parse(b) > Date.parse(a), `${b} > ${a}`);
});

test('Apply of a result that moved, a version that moved, or a gap recorded since is refused and writes nothing', () => {
  fresh();
  let proposal = stored(7, RR('SWR-7-1', 'passed'));
  editBoard(7, (f) => { f.requirements.find((r) => r.id === 'SWR-7-1').result = { outcome: 'failed', evidence: 'By hand.', version: 1, by: 'x', at: '2026-12-10T10:00:00.000Z' }; });
  let before = bytes();
  assert.deepEqual(refused(7, proposal).reasons, ['SWR-7-1 changed since this was proposed.']);
  assert.equal(bytes(), before);

  fresh();
  proposal = stored(7, RR('SWR-7-1', 'passed'));
  editBoard(7, (f) => { f.requirements.find((r) => r.id === 'SWR-7-1').version += 1; });
  before = bytes();
  assert.deepEqual(refused(7, proposal).reasons, ['SWR-7-1 changed since this was proposed.']);
  assert.equal(bytes(), before);

  fresh();
  proposal = stored(6, { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' });
  editBoard(6, (f) => {
    f.stage = 'verify';
    const r = f.requirements.find((x) => x.id === 'SWR-6-1');
    r.result = { ...r.result, outcome: 'gap', evidence: 'Not tried.', at: '2026-12-11T10:00:00.000Z' };
    r.status = 'agreed';
    f.stage = 'validate';
  });
  before = bytes();
  assert.deepEqual(refused(6, proposal, 'Pat').reasons, ['What applying this would change is different now. Ask in Chat to propose it again.']);
  assert.equal(bytes(), before);
});
