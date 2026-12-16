// Refinery: the pure rules of results (src/shared/refinery/verification.mjs) and the two gates after Build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GATES } from '../src/shared/refinery/model.mjs';
import { checkGate } from '../src/shared/refinery/checks.mjs';
import { RESULT_WORDS, below, checkedBefore, gapsBelow, resultCounts, resultLevel, resultProblem, resultState, retireResult, withResult } from '../src/shared/refinery/verification.mjs';

const req = (id, level, derivesFrom = [], extra = {}) => ({ id, level, statement: 's', version: 1, status: 'agreed', derivesFrom, method: 'Test', ...extra });
const res = (outcome, at, extra = {}) => ({ outcome, evidence: 'saw it', version: 1, by: 'x', at, ...extra });
const task = (id, satisfies, doneAt) => ({ id, title: id, satisfies, ...(doneAt ? { done: { how: 'hand', by: 'x', at: doneAt } } : {}) });
const feature = (over = {}) => ({
  n: 1, stage: 'verify',
  requirements: [req('STR-1-1', 'stakeholder'), req('SYR-1-1', 'system', ['STR-1-1']), req('SWR-1-1', 'software', ['SYR-1-1']), req('SWR-1-2', 'software', ['STR-1-1']),
    req('SWR-1-3', 'software', ['STR-1-1'], { status: 'dropped' })],
  tasks: [task('T-1-1', ['SWR-1-1'], '2026-12-01T00:00:00.000Z'), task('T-1-2', ['SWR-1-2'], '2026-12-01T00:00:00.000Z'), task('T-1-3', ['SWR-1-3'], '2026-12-01T00:00:00.000Z')],
  ...over,
});
const get = (f, id) => f.requirements.find((r) => r.id === id);

test('V-state-1 the state follows W4 in order', () => {
  const f = feature();
  const r = get(f, 'SWR-1-1');
  assert.equal(resultState(f, r), 'todo');
  r.status = 'verified';
  assert.equal(resultState(f, r), 'passed');
  get(f, 'STR-1-1').status = 'validated';
  assert.equal(resultState(f, get(f, 'STR-1-1')), 'accepted');
  r.result = res('failed', '2026-12-02T00:00:00.000Z');
  assert.equal(resultState(f, r), 'failed');
  f.tasks[0].done.at = '2026-12-03T00:00:00.000Z';
  assert.equal(resultState(f, r), 'again');
  f.tasks[0].done.at = r.result.at;   // a tie is not newer
  assert.equal(resultState(f, r), 'failed');
});

test('V-state-2 a task not below keeps the state and is named by checkedBefore, but not for a failed result', () => {
  const f = feature();
  const r = get(f, 'SWR-1-1');
  r.result = res('passed', '2026-12-02T00:00:00.000Z');
  f.tasks[1].done.at = '2026-12-03T00:00:00.000Z';
  assert.equal(resultState(f, r), 'passed');
  assert.deepEqual(checkedBefore(f, r), ['T-1-2']);
  r.result.outcome = 'failed';
  assert.deepEqual(checkedBefore(f, r), []);
});

test('V-state-3 a stakeholder is again after a later result below, not after an older one', () => {
  const f = feature();
  const s = get(f, 'STR-1-1');
  s.result = res('accepted', '2026-12-05T00:00:00.000Z');
  get(f, 'SWR-1-2').result = res('passed', '2026-12-04T00:00:00.000Z');
  assert.equal(resultState(f, s), 'accepted');
  get(f, 'SWR-1-2').result.at = '2026-12-06T00:00:00.000Z';
  assert.equal(resultState(f, s), 'again');
});

test('V-state-4 only the current result and done tasks count', () => {
  const f = feature();
  const s = get(f, 'STR-1-1');
  s.result = res('accepted', '2026-12-05T00:00:00.000Z');
  get(f, 'SWR-1-2').results = [res('passed', '2026-12-09T00:00:00.000Z')];
  delete f.tasks[1].done;
  assert.equal(resultState(f, s), 'accepted');
});

test('V-below reaches through system, skips dropped, survives a cycle', () => {
  const f = feature();
  assert.deepEqual(below(f, 'STR-1-1').requirements.map((r) => r.id), ['SYR-1-1', 'SWR-1-1', 'SWR-1-2']);
  assert.deepEqual(below(f, 'STR-1-1').tasks.map((t) => t.id), ['T-1-1', 'T-1-2']);
  const c = feature();
  get(c, 'STR-1-1').derivesFrom = ['SWR-1-1'];
  assert.deepEqual(below(c, 'STR-1-1').requirements.map((r) => r.id), ['SYR-1-1', 'SWR-1-1', 'SWR-1-2']);
});

test('V-counts per owner; business is never counted', () => {
  const f = feature();
  f.requirements.push(req('BR-1-1', 'business'));
  get(f, 'SWR-1-1').result = res('passed', '2026-12-02T00:00:00.000Z');
  get(f, 'SWR-1-2').result = res('gap', '2026-12-02T00:00:00.000Z');
  get(f, 'SYR-1-1').result = res('failed', '2026-12-02T00:00:00.000Z');
  assert.deepEqual(resultCounts(f, 'dev'), { total: 3, done: 1, gap: 1, failed: 1, again: 0, todo: 0 });
  get(f, 'STR-1-1').result = res('rejected', '2026-12-09T00:00:00.000Z');
  assert.deepEqual(resultCounts(f, 'po'), { total: 1, done: 0, gap: 0, failed: 1, again: 0, todo: 0 });
  assert.deepEqual(gapsBelow(f, 'STR-1-1').map((r) => r.id), ['SWR-1-2']);
  assert.equal(resultLevel(f.requirements.at(-1)), null);
});

test('V-with keeps older results oldest first and follows W2', () => {
  const r = req('SWR-1-1', 'software');
  withResult(r, res('passed', 'a'));
  assert.equal(r.status, 'verified');
  withResult(r, res('failed', 'b'));
  assert.equal(r.status, 'agreed');
  withResult(r, res('gap', 'c'));
  assert.deepEqual(r.results.map((x) => x.at), ['a', 'b']);
  retireResult(r);
  assert.equal(r.result, undefined);
  assert.deepEqual(r.results.map((x) => x.at), ['a', 'b', 'c']);
  retireResult(r);
  assert.equal(r.results.length, 3);
  const s = req('STR-1-1', 'stakeholder');
  withResult(s, res('accepted', 'a'));
  assert.equal(s.status, 'validated');
});

test('V-problem names the first failing rule', () => {
  const f = feature();
  const sw = get(f, 'SWR-1-1');
  const ok = { outcome: 'passed', evidence: 'x' };
  assert.equal(resultProblem(f, sw, ok), '');
  assert.equal(resultProblem(f, req('BR-1-1', 'business'), ok), 'Business requirements get no result.');
  assert.equal(resultProblem(f, get(f, 'SWR-1-3'), ok), 'SWR-1-3 is dropped.');
  assert.equal(resultProblem({ ...f, stage: 'validate' }, sw, ok), 'Results on software requirements are recorded in Verify.');
  assert.equal(resultProblem({ ...f, stage: 'verify' }, get(f, 'STR-1-1'), { outcome: 'accepted' }), 'Results on stakeholder requirements are recorded in Validate.');
  assert.equal(resultProblem(f, sw, { outcome: 'accepted', evidence: 'x' }), 'The outcome must be one of: passed, failed, gap.');
  const say = 'Say what you saw, in 1 to 1000 characters.';
  assert.equal(resultProblem(f, sw, { outcome: 'passed', evidence: '  ' }), say);
  assert.equal(resultProblem(f, sw, { outcome: 'passed', evidence: 'x'.repeat(1001) }), say);
  assert.equal(resultProblem(f, sw, { outcome: 'passed', evidence: 5 }), say);
  const v = { ...f, stage: 'validate' };
  assert.equal(resultProblem(v, get(v, 'STR-1-1'), { outcome: 'accepted' }), '');
  assert.equal(resultProblem(v, get(v, 'STR-1-1'), { outcome: 'rejected', evidence: '' }), say);
});

test('V-gate the two gates and their checks', () => {
  assert.deepEqual([GATES['finish-verify'].mode, GATES['finish-verify'].from, GATES['finish-verify'].to], ['dev', ['verify'], 'validate']);
  assert.deepEqual([GATES.accept.mode, GATES.accept.from, GATES.accept.to], ['po', ['validate'], 'done']);
  const f = feature();
  let rows = checkGate('finish-verify', f);
  assert.deepEqual(rows.map((c) => [c.key, c.ok, c.detail]), [['checked', false, 'To verify: SYR-1-1, SWR-1-1, SWR-1-2.'], ['failed', true, '']]);
  get(f, 'SYR-1-1').result = res('failed', 'z');
  get(f, 'SWR-1-1').result = res('gap', 'z');
  get(f, 'SWR-1-2').result = res('passed', 'z');
  rows = checkGate('finish-verify', f);
  assert.deepEqual(rows.map((c) => [c.ok, c.detail]), [[true, ''], [false, 'Failed: SYR-1-1.']]);
  get(f, 'SYR-1-1').result.outcome = 'gap';
  assert.ok(checkGate('finish-verify', f).every((c) => c.ok));
  assert.deepEqual(checkGate('accept', f).map((c) => [c.key, c.ok, c.detail]), [['decided', false, 'To decide: STR-1-1.'], ['rejected', true, '']]);
  get(f, 'STR-1-1').result = res('rejected', 'zz');
  assert.equal(checkGate('accept', f)[1].detail, 'Not accepted: STR-1-1.');
  assert.equal(RESULT_WORDS.dev.again, 'Check again');
});

test('V-problem-task: a task must be below the requirement and have a run; no task is not checked', () => {
  const f = feature();
  const ok = { outcome: 'passed', evidence: 'saw it' };
  const sw = get(f, 'SWR-1-1');
  f.tasks[0].run = { runId: 'r1' };
  f.tasks[1].run = { runId: 'r2' };
  assert.equal(resultProblem(f, sw, { ...ok, task: 'T-1-1' }), '');
  assert.equal(resultProblem(f, sw, { ...ok, task: 'T-1-2' }), 'T-1-2 is not a task below SWR-1-1.');
  delete f.tasks[0].run;
  assert.equal(resultProblem(f, sw, { ...ok, task: 'T-1-1' }), 'T-1-1 has no run.');
  assert.equal(resultProblem(f, sw, ok), '', 'recordResult passes no task');
  assert.equal(resultProblem(f, sw, { ...ok, task: null }), '');
  assert.equal(resultProblem(f, sw, { outcome: 'passed', evidence: '', task: 'T-1-1' }), 'Say what you saw, in 1 to 1000 characters.', 'the text rule comes first');
});
