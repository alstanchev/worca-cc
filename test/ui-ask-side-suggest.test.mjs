// test/ui-ask-side-suggest.test.mjs — Ask worca beside the page (Task 5): the side column's empty state per page (L10).
import { test } from 'node:test';
import { DOORS } from '../src/shared/refinery/chat-texts.mjs';
import assert from 'node:assert/strict';
import { sideSuggestions } from '../ui/public/ask-side-suggest.mjs';

const ASK_WORCA = { heading: 'Ask worca', items: ['What needs me?', "What's ready to ship?"] };

test('a run, by its status', () => {
  assert.deepEqual(sideSuggestions({ view: 'history-detail' }, { runStatus: 'stopped' }),
    { heading: 'Ask about this run', items: ['Why did it stop?', 'What did it change?', 'Start a run after this one'] });
  assert.deepEqual(sideSuggestions({ view: 'running' }, { runStatus: 'failed' }).items[0], 'Why did it stop?');
  assert.deepEqual(sideSuggestions({ view: 'running' }, { runStatus: 'paused' }).items, ['What does it need from me?', 'What did it change so far?']);
  assert.deepEqual(sideSuggestions({ view: 'running' }, { runStatus: 'running' }).items, ['What is it doing now?', 'What did it change so far?']);
  assert.deepEqual(sideSuggestions({ view: 'running' }, { runStatus: 'done' }).items, ['What did it change?', 'Is it ready to ship?', 'Start a run after this one']);
});

test("a run by the statuses app.js gives it: error, interrupted and canceled stopped; pausing waits; starting runs", () => {
  for (const s of ['error', 'interrupted', 'canceled']) assert.equal(sideSuggestions({ view: 'running' }, { runStatus: s }).items[0], 'Why did it stop?', s);
  assert.equal(sideSuggestions({ view: 'running' }, { runStatus: 'pausing' }).items[0], 'What does it need from me?');
  assert.equal(sideSuggestions({ view: 'history-detail' }, { runStatus: 'starting' }).items[0], 'What is it doing now?');
  const a = sideSuggestions({ view: 'marketplace' });
  a.items.push('x');
  assert.equal(sideSuggestions({ view: 'marketplace' }).items.length, 2, 'the Ask worca list is a fresh copy too');
});

test('a run on its Diff with a file open leads with the file', () => {
  assert.deepEqual(sideSuggestions({ view: 'running' }, { runStatus: 'done', diffPath: 'a.mjs' }).items,
    ['Explain the changes in this file', 'What did it change?', 'Is it ready to ship?', 'Start a run after this one']);
});

test('list and detail pages', () => {
  assert.deepEqual(sideSuggestions({ view: 'runs' }), { heading: 'Ask about your runs', items: ["What's ready to ship?", 'What needs me?'] });
  assert.deepEqual(sideSuggestions({ view: 'schedules' }).items, ['Is anything scheduled right now?', 'Schedule a run every night']);
  assert.deepEqual(sideSuggestions({ view: 'projects' }).items, ['Which projects have Team metrics off?', 'Which projects are behind origin?']);
  assert.deepEqual(sideSuggestions({ view: 'project-detail', pageProjectKey: 'demo-00000001' }).heading, 'Ask about this project');
  assert.deepEqual(sideSuggestions({ view: 'workspaces', pageWorkspaceId: 'wks-shop-649ebfe7' }),
    { heading: 'Ask about this workspace', items: ['What ran here this week?', 'Which members have Team metrics off?'] });
  assert.deepEqual(sideSuggestions({ view: 'stats' }).heading, 'Ask about spending');
  assert.deepEqual(sideSuggestions({ view: 'team-metrics' }).items, ['Why did spend jump?', 'Who ran the most this month?']);
  assert.deepEqual(sideSuggestions({ view: 'team-policy' }).items, ['What does this policy allow?']);
});

test('everything else, and no context: Ask worca', () => {
  for (const c of [{ view: 'marketplace' }, { view: 'workspaces' }, {}, null]) assert.deepEqual(sideSuggestions(c), ASK_WORCA);
  const a = sideSuggestions({ view: 'runs' });
  a.items.push('x');
  assert.deepEqual(sideSuggestions({ view: 'runs' }).items.length, 2, 'a fresh list each call');
});

test('Refinery: the board, then the open card by its tab', () => {
  const at = (rfTab) => sideSuggestions({ view: 'refinery', rfFeature: 12, rfTab, rfMode: 'po' });
  assert.deepEqual(sideSuggestions({ view: 'refinery', rfMode: 'po' }), { heading: 'Ask about this board', items: ['What should I work on next?', 'Which cards are stuck, and why?'] });
  assert.deepEqual(at('need'), { heading: 'Ask about this need', items: ['Interview me about this need', 'Help me sharpen this need', 'What would the stakeholder requirements be?'] });
  assert.deepEqual(at('stakeholder'), { heading: 'Ask about these requirements', items: ['Draft the stakeholder requirements from the need', 'Interview me about this need', 'What is missing here?', 'Fix the requirements that fail'] });
  assert.deepEqual(at('software'), { heading: 'Ask about these requirements', items: ['Derive the software requirements with me: ask me what you need first, then go through the stakeholder requirements one at a time.', 'What is missing here?', 'Fix the requirements that fail'] });
  assert.deepEqual(at('plan'), { heading: 'Ask about this plan', items: ['Draft the tasks', 'Is every requirement covered?'] });
  for (const tab of ['traces', 'documents']) assert.deepEqual(at(tab), { heading: 'Ask about this card', items: ['Where are the gaps in this card?'] });
  const inBuild = (rfTab) => sideSuggestions({ view: 'refinery', rfFeature: 8, rfTab, rfStage: 'build', rfMode: 'dev' });
  assert.deepEqual(inBuild('plan'), { heading: 'Ask about this work', items: ['What is left to build?', 'Why did this task fail?'] });
  assert.equal(inBuild('software').heading, 'Ask about these requirements');
  assert.equal(sideSuggestions({ view: 'refinery', rfFeature: 9, rfTab: 'plan', rfStage: 'plan' }).heading, 'Ask about this plan');
  at('need').items.push('x');
  assert.equal(at('need').items.length, 3, 'a fresh copy');
});

test('Refinery: Verify and Validate have their own suggestions, except on Documents', () => {
  const at = (rfStage, rfTab) => sideSuggestions({ view: 'refinery', rfFeature: 7, rfTab, rfStage, rfMode: 'dev' });
  const verify = { heading: 'Ask about this verification', items: [DOORS.verify, 'What is not verified yet?'] };
  const validate = { heading: 'Ask about this acceptance', items: [DOORS.accept, 'Which gaps were recorded?'] };
  for (const tab of ['plan', 'traces', 'software']) assert.deepEqual(at('verify', tab), verify, tab);
  for (const tab of ['stakeholder', 'plan']) assert.deepEqual(at('validate', tab), validate, tab);
  for (const stage of ['verify', 'validate']) assert.deepEqual(at(stage, 'documents'), { heading: 'Ask about this card', items: ['Where are the gaps in this card?'] }, stage);
  assert.equal(sideSuggestions({ view: 'refinery', rfStage: 'verify' }).heading, 'Ask about this board', 'no card open');
  at('verify', 'plan').items.push('x');
  assert.equal(at('verify', 'plan').items.length, 2, 'a fresh copy');
});
