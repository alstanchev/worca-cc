// Refinery: what a run started from a task is told (src/shared/refinery/run-text.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runText } from '../src/shared/refinery/run-text.mjs';

const req = (id, level, statement, over = {}) => ({ id, level, statement, type: 'Functional', priority: 'High', status: 'agreed', derivesFrom: [], acceptance: '', method: '', criterion: '', ...over });
const done = { how: 'hand', by: 'Ann', at: '2026-12-01T00:00:00.000Z' };
const base = () => ({
  n: 16, title: 'Import snapshots',
  requirements: [
    req('STR-16-1', 'stakeholder', 'An owner shall import one snapshot.', { acceptance: 'Two snapshots are refused.' }),
    req('STR-16-2', 'stakeholder', 'An owner shall see the result.'),
    req('SYR-16-1', 'system', 'The system shall report the result.', { derivesFrom: ['STR-16-2', 'STR-16-1'] }),
    req('SWR-16-1', 'software', 'The job shall reject two snapshots.', { derivesFrom: ['STR-16-1'], method: 'Test', criterion: 'A validation error.' }),
    req('SWR-16-2', 'software', 'The job shall log the result.', { derivesFrom: ['SYR-16-1'], method: 'Inspection' }),
    req('SWR-16-3', 'software', 'The job shall time out.', { derivesFrom: ['STR-16-1'], criterion: 'After 5 s.' }),
    req('SWR-16-4', 'software', 'The job shall retry.', { derivesFrom: ['STR-16-1'] }),
  ],
  tasks: [
    { id: 'T-16-1', title: 'Parse the request', satisfies: [], done },
    { id: 'T-16-2', title: 'Check the count', satisfies: [] },
    { id: 'T-16-3', title: 'Reject two snapshots', description: 'Refuse before any write.', satisfies: ['SWR-16-1', 'SWR-16-2', 'SWR-16-3', 'SWR-16-4'] },
    { id: 'T-16-4', title: 'Document it', satisfies: [] },
    { id: 'T-16-5', title: 'Already shipped', satisfies: [], done },
  ],
});

test('the full outline', () => {
  const out = runText(base(), 'T-16-3', { note: '  Mind the old callers.  ', who: 'Ann' });
  assert.equal(out.title, '#16 T-16-3 Reject two snapshots');
  assert.equal(out.prompt, `# T-16-3: Reject two snapshots

Part of feature #16 "Import snapshots". Do this task only.

## The task
Refuse before any write.

## Software requirements this task satisfies
- SWR-16-1 (Functional, priority High): The job shall reject two snapshots.
  Verified by Test: A validation error.
- SWR-16-2 (Functional, priority High): The job shall log the result.
  Verified by Inspection
- SWR-16-3 (Functional, priority High): The job shall time out.
  Verified: After 5 s.
- SWR-16-4 (Functional, priority High): The job shall retry.

## Why: the stakeholder requirements behind them
For context. Do not build more of them than the task asks.
- STR-16-1: An owner shall import one snapshot.
  Accepted when: Two snapshots are refused.
- STR-16-2: An owner shall see the result.

## Already built in this feature
- T-16-1: Parse the request

## Not part of this task
Later tasks cover these. Leave them alone.
- T-16-2: Check the count
- T-16-4: Document it

## Note from Ann
Mind the old callers.

## When you are finished
For each software requirement above, say in the final report how it is met and how to check it,
using the requirement's id.
`);
});

test('the title stands in for a missing description; empty sections are left out', () => {
  const f = { n: 3, title: 'F', requirements: [], tasks: [{ id: 'T-3-1', title: 'Only one', description: '  ', satisfies: [] }] };
  const { prompt } = runText(f, 'T-3-1', { note: '   ' });
  assert.equal(prompt, `# T-3-1: Only one

Part of feature #3 "F". Do this task only.

## The task
Only one

## When you are finished
For each software requirement above, say in the final report how it is met and how to check it,
using the requirement's id.
`);
});

test('a note without a name is from the developer', () => {
  assert.match(runText(base(), 'T-16-3', { note: 'x' }).prompt, /## Note from the developer\nx\n/);
});

test('dropped requirements are left out at both levels', () => {
  const f = base();
  f.requirements.find((r) => r.id === 'STR-16-2').status = 'dropped';
  f.requirements.find((r) => r.id === 'SWR-16-4').status = 'dropped';
  const { prompt } = runText(f, 'T-16-3');
  assert.ok(!prompt.includes('SWR-16-4'));
  assert.ok(!prompt.includes('STR-16-2'));
  assert.ok(prompt.includes('STR-16-1'));
});

test('the title is cut to 120 characters; an unknown task gives null', () => {
  const f = base();
  f.tasks[2].title = 'x'.repeat(300);
  assert.equal(runText(f, 'T-16-3').title.length, 120);
  assert.equal(runText(f, 'T-16-99'), null);
});
