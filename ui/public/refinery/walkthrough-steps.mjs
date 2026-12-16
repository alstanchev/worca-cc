// ui/public/refinery/walkthrough-steps.mjs — the path of the Refinery walkthrough, as data: for each press the button that
// is lit, where it is on Refinery's own page, the line at it, what the press before did (`shows`: marked on the page), and how to tell that its press has done its work. `w` is
// what the walkthrough knows: `stage` and `chat` (the two roots), `at(key)` (that board is reached) and `talk` (how far
// the played Chat is). Nothing here runs at load time.

import { WALKTHROUGH_DATA } from './walkthrough-data.mjs';

/** The first button under `root` matching `selector` whose whole text is `text`. */
const button = (root, selector, text) => [...root.querySelectorAll(selector)].find((b) => b.textContent.trim() === text) || null;
const onPage = (selector) => (lit) => (w) => button(w.stage, selector, lit);
const inChat = (selector) => (lit) => (w) => {
  const all = [...w.chat.querySelectorAll(selector)].filter((b) => b.textContent.trim() === lit);
  return all[all.length - 1] || null;
};
const gate = onPage('.rf-gate button');
const next = onPage('section.rf-next button');
const mode = onPage('.seg[aria-label="Mode"] button');
const door = onPage('button.rf-ask');
/** A row of the tree, by its id: its text is the whole row. */
const row = (lit) => (w) => w.stage.querySelector(`.rf-pick[data-row="${lit}"]`);
const apply = inChat('.ask-rfcard.is-proposed .ask-rfcard-apply');
const discuss = inChat('.ask-rfcard.is-proposed .ask-rfcard-discuss');
const result = (id) => onPage(`.rf-item[data-item="${id}"] form button[type=submit]`);

const at = (key) => (w) => w.at(key);
const talk = (state) => (w) => w.talk === state;
const has = (selector) => (w) => !!w.stage.querySelector(selector);
const pressed = (label) => (w) => !!button(w.stage, '.seg[aria-label="Mode"] button[aria-pressed="true"]', label);
const item = (id) => has(`.rf-item[data-item="${id}"]`);

// What a press changed, as selectors.
const STAGE = '.rf-stage[aria-current="step"]';
const NEXT = 'section.rf-next';
const CHANGES = '.rf-wt-chat .ask-rfcard-changes';
const EVIDENCE = '.rf-result-evidence';
const inTree = (id) => `.rf-pick[data-row="${id}"]`;
const opened = (id) => `.rf-item[data-item="${id}"]`;
const toFill = (id) => `${opened(id)} form`;

const step = (lit, line, where, done, shows, more = {}) => Object.freeze({ lit, line, find: where(lit), done, shows: Object.freeze(shows), ...more });

export const STEPS = Object.freeze([
  step('New need', 'Start here. This is a practice board: nothing is saved.', onPage('.rf-list-head button'), has('.rf-newneed'), []),
  step('Add and interview', 'It is filled in for you. Chat asks the rest.', onPage('.rf-newneed button[type=submit]'), (w) => w.at('need') && w.talk === 'question', ['.rf-newneed']),
  step('Answer', 'The need is added. Chat asks and suggests an answer.', inChat('form.chat-q-text button[type=submit]'), talk('interview'), ['.rf-title', '.rf-wt-chat .chat-q'], { chat: true }),
  step('Discuss or change', 'One business and one stakeholder requirement. Not quite right? Talk it over.', discuss, talk('discuss'), [CHANGES, inTree('BR-1-1'), inTree('STR-1-1')], { chat: true }),
  step('Send', 'Say what should be different. This is typed for you.', inChat('form.rf-wt-composer button[type=submit]'), talk('revised'), ['.rf-wt-composer'], { chat: true }),
  step('Apply', 'Chat suggests it again, with your change. Talk on, or apply it.', apply, at('stakeholder'), ['.rf-wt-chat .ask-rfcard-change:last-child', inTree('STR-1-1')], { chat: true }),
  step('BR-1-1', 'Both are added to the tree. Open the first.', row, item('BR-1-1'), [inTree('BR-1-1'), inTree('STR-1-1'), CHANGES], { chat: true, side: 'above' }),
  step('STR-1-1', 'The business requirement: why. Now open the second.', row, item('STR-1-1'), [opened('BR-1-1')]),
  step('Agree stakeholder requirements', 'The stakeholder requirement: what people need. Every check passes, so the PO can agree.', gate, at('ready'), [opened('STR-1-1')]),
  step('Developer', 'Agreed. Now the developer takes over.', mode, pressed('Developer'), [STAGE, inTree('STR-1-1')]),
  step('Pick up', 'This is the developer\'s view. Pick up the feature.', gate, at('software'), ['.seg[aria-label="Mode"] button[aria-pressed="true"]', NEXT]),
  step('Derive in Chat', 'Picked up. Let Chat derive what has to be built.', door, talk('derive'), [NEXT, STAGE]),
  step('Apply', 'One system and one software requirement.', apply, at('derived'), [CHANGES, inTree('SYR-1-1'), inTree('SWR-1-1')], { chat: true }),
  step('SYR-1-1', 'Both are added below the stakeholder requirement. Open the first.', row, item('SYR-1-1'), [inTree('SYR-1-1'), inTree('SWR-1-1'), CHANGES], { chat: true, side: 'above' }),
  step('SWR-1-1', 'The system requirement. Now open the second.', row, item('SWR-1-1'), [opened('SYR-1-1')]),
  step('Agree software requirements', 'The software requirement. Each one traces back to the business requirement.', gate, at('plan'), [opened('SWR-1-1')]),
  step('Save', 'Agreed. Choose where it is built.', onPage('form.rf-project button[type=submit]'), at('project'), ['form.rf-project', STAGE, inTree('SYR-1-1'), inTree('SWR-1-1')]),
  step('Draft in Chat', 'Saved. Let Chat plan the work.', door, talk('tasks'), ['.rf-project']),
  step('Apply', 'One task covers it.', apply, at('tasked'), [CHANGES, inTree('T-1-1')], { chat: true }),
  step('T-1-1', 'The task is added. Open it.', row, item('T-1-1'), [inTree('T-1-1'), CHANGES], { chat: true }),
  step('Create tasks', 'This is the task. The plan is complete.', gate, at('build'), [opened('T-1-1')]),
  step('Go to T-1-1', 'Ready to build. Open the task.', next, item('T-1-1'), [STAGE, NEXT]),
  step('Start work', 'Hand it to Worca.', onPage('.rf-item[data-item="T-1-1"] .rf-task-acts button'), has('form.rf-startform'), [opened('T-1-1')]),
  step('Start', 'Worca gets the requirement with the task.', onPage('form.rf-startform button[type=submit]'), at('running'), ['form.rf-startform'], { run: true }),
  step('Work is done', 'Worca built the task.', gate, at('verify'), [inTree('T-1-1'), opened('T-1-1')]),
  step('Go to SYR-1-1', 'Now check what was built.', next, item('SYR-1-1'), [STAGE, inTree('SYR-1-1'), inTree('SWR-1-1')]),
  step('Passed', 'Write down what you saw.', result('SYR-1-1'), at('syr'), [toFill('SYR-1-1')], { side: 'left' }),   // below the button there may be no room, and above it is what was typed
  step('Go to SWR-1-1', 'Recorded. And the next one.', next, item('SWR-1-1'), [EVIDENCE, inTree('SYR-1-1')]),
  step('Passed', 'This one works too.', result('SWR-1-1'), at('swr'), [toFill('SWR-1-1')], { side: 'left' }),
  step('Verification done', 'Both are verified.', gate, at('validate'), [EVIDENCE, inTree('SWR-1-1')]),
  step('PO', 'Back to the PO.', mode, pressed('PO'), [STAGE, NEXT]),
  step('Go to STR-1-1', 'Is it what you asked for?', next, item('STR-1-1'), ['.seg[aria-label="Mode"] button[aria-pressed="true"]', NEXT]),
  step('Accept', 'Yes, it is.', result('STR-1-1'), at('accepted'), [toFill('STR-1-1')], { side: 'left' }),
  step('Accept feature', 'Accepted. Now the whole feature.', gate, at('done'), [EVIDENCE, inTree('STR-1-1')]),
]);

export const END = Object.freeze({ text: 'Done. One need, built and accepted.', lit: 'Open my board', line: 'Your own board is as you left it.', shows: Object.freeze([STAGE, '.rf-gate .rf-chip', NEXT]) });
/** While the played run works: nothing to press. */
export const RUN = Object.freeze({ line: 'Worca is building it.', shows: Object.freeze([inTree('T-1-1'), opened('T-1-1')]) });

/** The unsaved typing the practice page starts with, by the key of the form it fills. */
export function fillsOf(data = WALKTHROUGH_DATA) {
  const f = data.boards.done[0];
  const evidence = (id) => ({ evidence: f.requirements.find((r) => r.id === id).result.evidence });
  return {
    new: { title: f.title, need: f.need },
    'project:1': { project: f.project.key, startBranch: f.startBranch },
    'result:1:SYR-1-1': evidence('SYR-1-1'),
    'result:1:SWR-1-1': evidence('SWR-1-1'),
    'result:1:STR-1-1': evidence('STR-1-1'),
  };
}
export const FILLS = Object.freeze(fillsOf());
