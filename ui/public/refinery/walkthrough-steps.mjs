// ui/public/refinery/walkthrough-steps.mjs — the path of the Refinery walkthrough, as data: for each press the button that
// is lit, where it is on Refinery's own page, the line at it, and how to tell that its press has done its work. `w` is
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
const apply = inChat('.ask-rfcard.is-proposed .ask-rfcard-apply');
const result = (id) => onPage(`.rf-item[data-item="${id}"] form button[type=submit]`);

const at = (key) => (w) => w.at(key);
const talk = (state) => (w) => w.talk === state;
const has = (selector) => (w) => !!w.stage.querySelector(selector);
const pressed = (label) => (w) => !!button(w.stage, '.seg[aria-label="Mode"] button[aria-pressed="true"]', label);
const item = (id) => has(`.rf-item[data-item="${id}"]`);

const step = (lit, line, where, done, more = {}) => Object.freeze({ lit, line, find: where(lit), done, ...more });

export const STEPS = Object.freeze([
  step('New need', 'Start here. This is a practice board: nothing is saved.', onPage('.rf-list-head button'), has('.rf-newneed')),
  step('Add and interview', 'You say what is needed. Chat asks the rest.', onPage('.rf-newneed button[type=submit]'), (w) => w.at('need') && w.talk === 'question'),
  step('Answer', 'Chat asks and suggests an answer.', inChat('form.chat-q-text button[type=submit]'), talk('interview'), { chat: true }),
  step('Apply', 'Chat writes the requirement. You decide.', apply, at('stakeholder'), { chat: true }),
  step('Agree stakeholder requirements', 'Every check passes, so the PO can agree.', gate, at('ready')),
  step('Developer', 'Now the developer takes over.', mode, pressed('Developer')),
  step('Pick up', 'Pick up the feature.', gate, at('software')),
  step('Derive in Chat', 'Let Chat derive what has to be built.', door, talk('derive')),
  step('Apply', 'One system and one software requirement.', apply, at('derived'), { chat: true }),
  step('Agree software requirements', 'Each one traces back to the need.', gate, at('plan')),
  step('Draft in Chat', 'Let Chat plan the work.', door, talk('tasks')),
  step('Apply', 'One task covers it.', apply, at('tasked'), { chat: true }),
  step('Save', 'Choose where it is built.', onPage('form.rf-project button[type=submit]'), at('project')),
  step('Create tasks', 'The plan is complete.', gate, at('build')),
  step('Go to T-1-1', 'Open the task.', next, item('T-1-1')),
  step('Start work', 'Hand it to Worca.', onPage('.rf-item[data-item="T-1-1"] .rf-task-acts button'), has('form.rf-startform')),
  step('Start', 'Worca gets the requirement with the task.', onPage('form.rf-startform button[type=submit]'), at('running'), { run: true }),
  step('Work is done', 'The task is built.', gate, at('verify')),
  step('Go to SYR-1-1', 'Now check what was built.', next, item('SYR-1-1')),
  step('Passed', 'Write down what you saw.', result('SYR-1-1'), at('syr'), { side: 'left' }),   // below the button there may be no room, and above it is what was typed
  step('Go to SWR-1-1', 'And the next one.', next, item('SWR-1-1')),
  step('Passed', 'This one works too.', result('SWR-1-1'), at('swr'), { side: 'left' }),
  step('Verification done', 'Both are verified.', gate, at('validate')),
  step('PO', 'Back to the PO.', mode, pressed('PO')),
  step('Go to STR-1-1', 'Is it what you asked for?', next, item('STR-1-1')),
  step('Accept', 'Yes, it is.', result('STR-1-1'), at('accepted'), { side: 'left' }),
  step('Accept feature', 'Accept the feature.', gate, at('done')),
]);

export const END = Object.freeze({ text: 'Done. One need, built and accepted.', lit: 'Open my board' });
export const RUN_LINE = 'Worca is building it.';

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
