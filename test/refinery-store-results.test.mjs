// Refinery: recording results, Fix in Build, Send back, the gates after Build and the landing (src/core/refinery/store.mjs).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { RefineryError, fixInBuild, listFeatures, markDone, passGate, recordResult, reopen, saveTask, sendBack, updateRequirement } from '../src/core/refinery/store.mjs';
import { resetSample } from './helpers/refinery-board.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { checkGate, checkRequirement, failing } from '../src/shared/refinery/checks.mjs';
import { resultState } from '../src/shared/refinery/verification.mjs';
import { sourceOf } from '../src/shared/refinery/progress.mjs';
import { validateProposal } from '../src/shared/refinery/proposal.mjs';

useTempHome(after);
const file = () => join(worcaHome(), 'refinery.json');
beforeEach(() => rmSync(file(), { force: true }));

const card = (n) => listFeatures().find((f) => f.n === n);
const req = (n, id) => card(n).requirements.find((r) => r.id === id);
const stampOf = () => { const s = statSync(file()); return `${s.ino}:${s.mtimeMs}`; };
/** Reset the board, then change card `n` in the file. */
function setup(n, fn) { resetSample(); patch(n, fn); }
/** Change card `n` in the file without a reset. */
function patch(n, fn) {
  const data = JSON.parse(readFileSync(file(), 'utf8'));
  fn(data.features.find((f) => f.n === n), data);
  writeFileSync(file(), JSON.stringify(data));
}
function refused(fn, status, message) {
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught instanceof RefineryError, `refused with a RefineryError, got ${caught}`);
  assert.equal(caught.status, status);
  if (message) assert.equal(caught.message, message);
  return caught;
}
function untouched(fn, status, message) {
  if (!existsSync(file())) resetSample();
  const before = stampOf();
  const err = refused(fn, status, message);
  assert.equal(stampOf(), before, 'the file was not rewritten');
  return err;
}
const dev = { mode: 'dev', who: 'Ivan' };
const po = { mode: 'po', who: 'Maria' };
const whats = (n) => card(n).events.map((e) => e.what);
const pass = (n, id, evidence = 'saw it') => recordResult(n, id, { outcome: 'passed', evidence, ...dev });

test('S-rec-1 the result has the W1 shape, and recording again keeps the old one', () => {
  resetSample();
  recordResult(7, 'SWR-7-1', { outcome: 'passed', evidence: ' It ran. ', ...dev });
  let r = req(7, 'SWR-7-1');
  assert.equal(r.status, 'verified');
  assert.deepEqual({ ...r.result, at: 0 }, { outcome: 'passed', evidence: 'It ran.', method: 'Test', version: 1, by: 'Ivan', at: 0 });
  assert.equal(whats(7).at(-1), 'SWR-7-1 verified');
  recordResult(7, 'SWR-7-1', { outcome: 'failed', evidence: 'no', ...dev });
  r = req(7, 'SWR-7-1');
  assert.equal(r.status, 'agreed');
  assert.deepEqual(r.results.map((x) => x.outcome), ['passed']);
  recordResult(7, 'SWR-7-1', { outcome: 'gap', evidence: 'later', ...dev });
  assert.deepEqual(req(7, 'SWR-7-1').results.map((x) => x.outcome), ['passed', 'failed']);
  assert.deepEqual(['SWR-7-1 failed verification', 'SWR-7-1 recorded as a gap'], whats(7).slice(-2));
});

test('S-rec-2 refusals write nothing', () => {
  resetSample();
  const ok = { outcome: 'passed', evidence: 'x', ...dev };
  untouched(() => recordResult(7, 'SWR-7-1', { ...ok, mode: 'po' }), 403);
  untouched(() => recordResult(6, 'SWR-6-1', ok), 409);
  untouched(() => recordResult(7, 'BR-7-1', ok), 400, 'Business requirements get no result.');
  untouched(() => recordResult(7, 'SWR-7-1', { ...ok, outcome: 'accepted' }), 400);
  for (const evidence of ['  ', undefined, 5, 'x'.repeat(1001)]) untouched(() => recordResult(7, 'SWR-7-1', { ...ok, evidence }), 400);
  untouched(() => recordResult(7, 'SWR-7-9', ok), 404);
  untouched(() => recordResult(6, 'SWR-6-1', { ...ok, mode: undefined }), 400);
  assert.equal(pass(7, 'SWR-7-1').n, 7);   // the same call, right mode: succeeds
});

test('S-rec-3 stamps only go up', () => {
  resetSample();
  patch(7, (f) => { f.requirements.find((r) => r.id === 'STR-7-1').result = { outcome: 'accepted', evidence: '', version: 1, by: 'x', at: new Date(Date.now() + 3600e3).toISOString() }; });
  const latest = Date.parse(req(7, 'STR-7-1').result.at);
  pass(7, 'SWR-7-1');
  assert.equal(Date.parse(req(7, 'SWR-7-1').result.at), latest + 1);
  pass(7, 'SWR-7-1');
  assert.ok(req(7, 'SWR-7-1').result.at > req(7, 'SWR-7-1').results[0].at);
});

test('S-gate-1 Verification done: refused with the open rows, passes with a gap', () => {
  resetSample();
  let err = untouched(() => passGate(7, 'finish-verify', dev), 422);
  assert.equal(err.checks[0].key, 'checked');
  recordResult(7, 'SWR-7-1', { outcome: 'failed', evidence: 'no', ...dev });
  err = untouched(() => passGate(7, 'finish-verify', dev), 422);
  assert.equal(err.checks[0].key, 'failed');
  recordResult(7, 'SWR-7-1', { outcome: 'gap', evidence: 'later', ...dev });
  passGate(7, 'finish-verify', dev);
  assert.equal(card(7).stage, 'validate');
  assert.equal(whats(7).at(-1), 'Verification done');
});

test('S-gate-2 Accept feature needs every stakeholder requirement accepted', () => {
  resetSample();
  assert.equal(untouched(() => passGate(6, 'accept', po), 422).checks[0].key, 'decided');
  recordResult(6, 'STR-6-1', { outcome: 'rejected', evidence: 'no', ...po });
  assert.equal(untouched(() => passGate(6, 'accept', po), 422).checks[0].key, 'rejected');
  recordResult(6, 'STR-6-1', { outcome: 'accepted', gaps: ['SWR-6-2'], ...po });
  passGate(6, 'accept', po);
  assert.equal(card(6).stage, 'done');
});

test('S-fix-1/2 Fix in Build adds the tasks last and goes to Build', () => {
  resetSample();
  recordResult(7, 'SWR-7-1', { outcome: 'failed', evidence: 'It timed out.', ...dev });
  fixInBuild(7, { ids: ['SWR-7-1'], ...dev });
  const f = card(7);
  const t = f.tasks.at(-1);
  assert.equal(t.id, 'T-7-2');
  assert.deepEqual([t.size, t.satisfies, t.title.startsWith('Fix SWR-7-1: '), t.description], ['S', ['SWR-7-1'], true, 'SWR-7-1 failed its verification: It timed out.\nKeep what the other tasks built.']);
  assert.equal(f.stage, 'build');
  assert.equal(f.reopened, undefined);
  assert.equal(whats(7).at(-1), 'Back to Build: T-7-2 fixes SWR-7-1');
  setup(6, (c) => { c.stage = 'verify'; });
  recordResult(6, 'SWR-6-1', { outcome: 'failed', evidence: 'a', ...dev });
  recordResult(6, 'SWR-6-2', { outcome: 'failed', evidence: 'b', ...dev });
  fixInBuild(6, { ids: ['SWR-6-2', 'SWR-6-1'], ...dev });
  assert.deepEqual(card(6).tasks.slice(-2).map((x) => [x.id, x.satisfies[0]]), [['T-6-3', 'SWR-6-2'], ['T-6-4', 'SWR-6-1']]);
});

test('S-fix-3 refusals write nothing', () => {
  setup(6, (c) => { c.stage = 'verify'; c.requirements.push({ id: 'SYR-6-1', level: 'system', statement: 'x', version: 1, status: 'agreed', derivesFrom: ['STR-6-1'], dependsOn: [] }); });
  recordResult(6, 'SWR-6-1', { outcome: 'passed', evidence: 'ok', ...dev });
  recordResult(6, 'SWR-6-2', { outcome: 'failed', evidence: 'b', ...dev });
  recordResult(6, 'SYR-6-1', { outcome: 'failed', evidence: 'c', ...dev });
  const err = untouched(() => fixInBuild(6, { ids: ['SWR-6-2', 'SWR-6-1'], ...dev }), 409);
  assert.deepEqual(err.ids, ['SWR-6-1']);
  untouched(() => fixInBuild(6, { ids: ['SWR-6-2'], ...po }), 403);
  untouched(() => fixInBuild(6, { ids: [], ...dev }), 400);
  untouched(() => fixInBuild(6, { ids: ['STR-6-1'], ...dev }), 400);
  untouched(() => fixInBuild(6, { ids: ['SWR-6-9'], ...dev }), 404);
  patch(6, (c) => { c.requirements.find((r) => r.id === 'SYR-6-1').derivesFrom = []; });
  // SYR-6-1 now has no software below
  untouched(() => fixInBuild(6, { ids: ['SYR-6-1'], ...dev }), 409, 'No software requirement derives from SYR-6-1: reopen the software requirements.');
  patch(6, (c) => { c.stage = 'validate'; });
  untouched(() => fixInBuild(6, { ids: ['SWR-6-2'], ...dev }), 409);
  patch(6, (c) => { c.stage = 'verify'; });
  fixInBuild(6, { ids: ['SWR-6-2'], ...dev });   // the same call, right stage: succeeds
});

test('S-fix-4 a fix task starts from the last run branch', () => {
  setup(7, (c) => { c.tasks[0].done = { how: 'run', by: 'x', at: '2026-12-01T08:00:00.000Z' }; c.tasks[0].run = { runId: 'r', status: 'done', branch: 'worca/t-7-1' }; });
  recordResult(7, 'SWR-7-1', { outcome: 'failed', evidence: 'no', ...dev });
  fixInBuild(7, { ids: ['SWR-7-1'], ...dev });
  assert.equal(sourceOf(card(7), 'T-7-2').sourceBranch, 'worca/t-7-1');
});

test('S-fix-5 a requirement is again after its fix is done later', () => {
  resetSample();
  recordResult(7, 'SWR-7-1', { outcome: 'failed', evidence: 'no', ...dev });
  patch(7, (c) => { const r = c.requirements.find((x) => x.id === 'SWR-7-1'); r.result.at = new Date(Date.now() - 60e3).toISOString(); });
  fixInBuild(7, { ids: ['SWR-7-1'], ...dev });
  markDone(7, 'T-7-2', { note: 'fixed', ...dev });
  passGate(7, 'finish-build', dev);
  assert.equal(card(7).stage, 'verify');
  assert.equal(resultState(card(7), req(7, 'SWR-7-1')), 'again');
  assert.equal(untouched(() => passGate(7, 'finish-verify', dev), 422).checks[0].key, 'checked');
});

test('S-back-1 Send back marks the software below as failed', () => {
  resetSample();
  recordResult(6, 'STR-6-1', { outcome: 'rejected', evidence: 'The rerun touched test-1.', ...po });
  sendBack(6, po);
  const f = card(6);
  assert.equal(f.stage, 'verify');
  for (const id of ['SWR-6-1', 'SWR-6-2']) {
    const r = req(6, id);
    assert.deepEqual([r.result.outcome, r.result.evidence, r.result.by, r.result.rejected], ['failed', 'STR-6-1 was not accepted: The rerun touched test-1.', 'Maria', 'STR-6-1']);
    assert.equal(r.results.length, 1);
  }
  assert.equal(req(6, 'SWR-6-1').result.at, req(6, 'SWR-6-2').result.at);
  assert.equal(whats(6).at(-1), 'Sent back to the developer: STR-6-1 not accepted');
  assert.equal(resultState(f, req(6, 'STR-6-1')), 'again');
});

test('S-back-2 one software requirement below two rejected ones names both', () => {
  setup(6, (c) => {
    c.requirements.splice(2, 0, { id: 'STR-6-2', level: 'stakeholder', statement: 's', version: 1, status: 'agreed', derivesFrom: ['BR-6-1'], dependsOn: [] });
    c.requirements.find((r) => r.id === 'SWR-6-1').derivesFrom = ['STR-6-1', 'STR-6-2'];
  });
  recordResult(6, 'STR-6-1', { outcome: 'rejected', evidence: 'a', ...po });
  recordResult(6, 'STR-6-2', { outcome: 'rejected', evidence: 'x'.repeat(1000), ...po });
  sendBack(6, po);
  const r = req(6, 'SWR-6-1').result;
  assert.equal(r.rejected, 'STR-6-1');
  assert.ok(r.evidence.startsWith('STR-6-1 was not accepted: a; STR-6-2 was not accepted: x'));
  assert.equal(r.evidence.length, 1000);
});

test('S-back-3 refusals write nothing', () => {
  resetSample();
  untouched(() => sendBack(6, po), 409, 'No stakeholder requirement is not accepted.');
  recordResult(6, 'STR-6-1', { outcome: 'rejected', evidence: 'no', ...po });
  untouched(() => sendBack(6, dev), 403);
  patch(6, (c) => { c.stage = 'verify'; });
  untouched(() => sendBack(6, po), 409);
  patch(6, (c) => { c.stage = 'validate'; });
  sendBack(6, po);   // the same call, right stage and mode: succeeds
});

test('S-back-4 a stakeholder requirement with no software below marks its system requirement', () => {
  setup(6, (c) => {
    c.requirements = c.requirements.filter((r) => r.level !== 'software');
    c.requirements.push({ id: 'SYR-6-1', level: 'system', statement: 'x', version: 1, status: 'agreed', derivesFrom: ['STR-6-1'], dependsOn: [], method: 'Test' });
  });
  recordResult(6, 'STR-6-1', { outcome: 'rejected', evidence: 'no', ...po });
  sendBack(6, po);
  assert.equal(req(6, 'SYR-6-1').result.outcome, 'failed');
});

test('S-back-5 after Send back the card must be verified again before it is accepted', () => {
  resetSample();
  recordResult(6, 'STR-6-1', { outcome: 'rejected', evidence: 'no', ...po });
  sendBack(6, po);
  pass(6, 'SWR-6-1');
  recordResult(6, 'SWR-6-2', { outcome: 'gap', evidence: 'later', ...dev });
  passGate(6, 'finish-verify', dev);
  assert.equal(card(6).stage, 'validate');
  assert.equal(resultState(card(6), req(6, 'STR-6-1')), 'again');
  assert.equal(untouched(() => passGate(6, 'accept', po), 422).checks[0].key, 'decided');
});

test('S-gap-1/2 accepting names the gaps that are there now', () => {
  resetSample();
  untouched(() => recordResult(6, 'STR-6-1', { outcome: 'accepted', ...po }), 409);
  assert.equal(untouched(() => recordResult(6, 'STR-6-1', { outcome: 'accepted', gaps: [], ...po }), 409).code, 'GAPS_CHANGED');
  patch(6, (c) => { c.requirements.find((r) => r.id === 'SWR-6-1').result.outcome = 'gap'; });
  assert.equal(untouched(() => recordResult(6, 'STR-6-1', { outcome: 'accepted', gaps: ['SWR-6-2'], ...po }), 409).code, 'GAPS_CHANGED');
  recordResult(6, 'STR-6-1', { outcome: 'accepted', gaps: ['SWR-6-1', 'SWR-6-2'], ...po });
  assert.equal(whats(6).at(-1), 'STR-6-1 accepted with a gap: SWR-6-1, SWR-6-2');
});

test('S-edit-1 a change retires the result, "still holds" keeps it', () => {
  resetSample();
  reopen(6, { ...dev, why: 'change' });
  assert.equal(card(6).stage, 'software');
  patch(6, (c) => { c.requirements.find((r) => r.id === 'SWR-6-1').suspect = true; });
  updateRequirement(6, 'SWR-6-1', { confirm: true, ...dev });
  assert.equal(req(6, 'SWR-6-1').result.outcome, 'passed');
  updateRequirement(6, 'SWR-6-1', { criterion: 'A rerun request with two environments changes those two only.', ...dev });
  const r = req(6, 'SWR-6-1');
  assert.equal(r.version, 2);
  assert.equal(r.result, undefined);
  assert.equal(r.results.length, 1);
});

test('S-edit-2 an applied Chat edit retires the result too', () => {
  const f = seedFeatures().find((x) => x.n === 6);
  f.stage = 'software';
  const out = validateProposal(f, { feature: 6, summary: 's', changes: [{ op: 'edit_requirement', id: 'SWR-6-1', set: { criterion: 'A rerun request with two environments changes those two only.' } }] });
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  const next = out.next.requirements.find((r) => r.id === 'SWR-6-1');
  assert.equal(next.result, undefined);
  assert.equal(next.results.length, 1);
  assert.ok(f.requirements.find((r) => r.id === 'SWR-6-1').result);
});

test('S-land-1/2 a reopened card stops in Verify when a check is open', () => {
  resetSample();
  reopen(6, { ...dev, why: 'change' });
  updateRequirement(6, 'SWR-6-1', { criterion: 'A rerun request with two environments changes those two only.', ...dev });
  passGate(6, 'agree-software', dev);
  assert.equal(card(6).stage, 'plan');
  assert.equal(card(6).tasks.find((t) => t.id === 'T-6-1').suspect, true);
  untouched(() => passGate(6, 'create-tasks', dev), 422);
  saveTask(6, 'T-6-1', { confirm: true, ...dev });
  passGate(6, 'create-tasks', dev);
  assert.equal(card(6).stage, 'verify');
  assert.ok(card(6).reopened);
  assert.equal(resultState(card(6), req(6, 'SWR-6-1')), 'todo');
});

test('S-land-2 a reopen with no change lands back in Validate', () => {
  resetSample();
  reopen(6, { ...dev, why: 'look again' });
  passGate(6, 'agree-software', dev);
  assert.equal(card(6).stage, 'validate');
  assert.equal(card(6).reopened, undefined);
});

test('S-seed the sample board carries results', () => {
  resetSample();
  assert.deepEqual(card(6).requirements.filter((r) => r.level !== 'business').map((r) => [r.id, resultState(card(6), r)]), [['STR-6-1', 'todo'], ['SWR-6-1', 'passed'], ['SWR-6-2', 'gap']]);
  assert.equal(req(6, 'SWR-6-2').status, 'agreed');
  assert.ok(checkGate('finish-verify', card(6)).every((c) => c.ok));
  for (const r of card(5).requirements.filter((x) => x.level !== 'business')) assert.ok(['passed', 'accepted'].includes(resultState(card(5), r)));
  assert.equal(card(7).requirements.some((r) => r.result), false);
  for (const n of [5, 6, 7]) for (const r of card(n).requirements) assert.deepEqual(failing(checkRequirement(r, card(n).requirements)), [], r.id);
});

test('S-legacy an old board without results loads and works', () => {
  const old = seedFeatures().filter((f) => [5, 6, 7].includes(f.n));
  for (const f of old) for (const r of f.requirements) { delete r.result; delete r.results; }
  const six = old.find((f) => f.n === 6);
  six.requirements = six.requirements.filter((r) => r.id !== 'SWR-6-2');
  six.tasks = six.tasks.filter((t) => t.id !== 'T-6-2');
  writeFileSync(file(), JSON.stringify({ version: 1, next: 20, features: old }));
  const before = stampOf();
  assert.equal(resultState(card(6), req(6, 'SWR-6-1')), 'passed');
  assert.equal(resultState(card(5), req(5, 'STR-5-1')), 'accepted');
  assert.equal(stampOf(), before);
  recordResult(6, 'STR-6-1', { outcome: 'accepted', ...po });
  passGate(6, 'accept', po);
  assert.equal(card(6).stage, 'done');
});
