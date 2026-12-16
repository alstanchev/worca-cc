// ui/public/refinery/tour-script.mjs — the script of the Refinery walkthrough: the two example chats, the chapters and the
// steps. A step is a state, not an action: `frame` names a snapshot of tour-data.mjs (null: before the need exists), `at`
// says what the page shows, `lit` the one thing that is outlined, `chat` how far the example chat has got (a block not
// named in `states` is waiting). Pure data, no DOM.

import { DOORS, DRAFT_TEXT } from '../../../src/shared/refinery/chat-texts.mjs';

export const THREADS = {
  po: [
    { id: 'p1', who: 'you', text: DOORS.interview },
    { id: 'p2', who: 'worca', text: 'I will ask one question at a time and suggest an answer where I can.' },
    { id: 'q1', who: 'question', question: { question: 'Who has the problem, and what does it cost them today?', answer: 'text',
      answerText: 'Customers who forgot their password. They call support and wait up to a day.',
      refinery: { suggested: 'Customers who forgot their password. They call support and wait up to a day.', why: 'Your need names the support calls and the wait.', defer: true } } },
    { id: 'q2', who: 'question', question: { question: 'How long may a reset link work?', answer: 'choice', choice: '30',
      options: [{ id: '15', label: '15 minutes' }, { id: '30', label: '30 minutes' }, { id: '1440', label: '24 hours' }],
      refinery: { suggested: '30', why: 'Long enough to open an email, short enough to limit misuse.' } } },
    { id: 'q3', who: 'question', question: { question: 'Which languages must the email support?', answer: 'text',
      answerText: 'English, German and Bulgarian.', refinery: {} } },
    { id: 'c-po', who: 'card', card: 'po' },
    { id: 'p3', who: 'you', text: 'STR-16-4 is vague. Help me make it measurable.' },
    { id: 'c-fix', who: 'card', card: 'fix' },
  ],
  dev: [
    { id: 'd1', who: 'you', text: DRAFT_TEXT.software },
    { id: 'd2', who: 'worca', text: 'Every stakeholder requirement needs at least one software requirement with a way to check it. Here is a first set.' },
    { id: 'c-dev', who: 'card', card: 'dev' },
    { id: 'd3', who: 'you', text: DOORS.draftTasks },
    { id: 'c-plan', who: 'card', card: 'plan' },
  ],
};

export const CHAPTERS = ['Need', 'Requirements', 'Software', 'Plan and build', 'Verify', 'Validate', 'Done'];

const ASKED = { q1: 'answered', q2: 'answered', q3: 'answered' };
const BOARD = { board: true };
const result = (id, evidence) => ({ row: id, drafts: { [`result:16:${id}`]: { evidence } } });
const step = (chapter, frame, mode, at, title, say, lit, chat) => ({ chapter, frame, mode, at, title, say, lit, ...(chat ? { chat } : {}) });
const button = (text) => ({ button: text });
const css = (selector) => ({ css: selector });
const item = (id) => css(`section.rf-item[data-item="${id}"]`);

export const STEPS = [
  step(0, null, 'po', BOARD, 'Every feature has a card',
    'The board shows each feature in its stage, from a need to an accepted feature. The blue label shows whose turn it is.', css('.rf-board')),
  step(0, null, 'po', { board: true, creating: true, drafts: { new: { title: 'Reset a forgotten password', need: 'People who forget their password call support and wait up to a day. They want to get back in by themselves.' } } },
    'It starts with a need', 'The PO writes who needs what, and why, in their own words. Next adds it to the board.', css('section.rf-newneed')),
  step(0, 'need', 'po', {}, 'Chat interviews the PO',
    'Chat asks one question at a time, suggests an answer and says why. The PO can change it or pass the question to the developer.', { chat: 'q1' },
    { thread: 'po', upTo: 'q1', states: {} }),
  step(0, 'need', 'po', {}, 'Short questions, quick answers',
    'Some questions come with options. The suggested one is marked.', { chat: 'q2' },
    { thread: 'po', upTo: 'q2', states: { q1: 'answered' } }),

  step(1, 'need', 'po', {}, 'Chat proposes, a person applies',
    'Chat turns the answers into requirements. They show in blue on the page, and nothing is written until the PO presses Apply.', { chat: 'c-po' },
    { thread: 'po', upTo: 'c-po', states: { ...ASKED } }),
  step(1, 'drafted', 'po', { row: 'STR-16-1' }, 'Requirements in a tree',
    'The business requirement is at the top, with what stakeholders need below it. Each one says how it will be accepted.', css('section.rf-tree'),
    { thread: 'po', upTo: 'c-po', states: { ...ASKED, 'c-po': 'applied' } }),
  step(1, 'vague', 'po', { row: 'STR-16-4' }, 'Every requirement is checked',
    'The PO added this one by hand. "Quickly" cannot be tested, so Refinery marks it and holds the stage back.', item('STR-16-4')),
  step(1, 'vague', 'po', { row: 'STR-16-4' }, 'Chat helps to fix it',
    'Chat proposes a number that can be measured. The old and the new text stand side by side.', { chat: 'c-fix' },
    { thread: 'po', upTo: 'c-fix', states: { ...ASKED, 'c-po': 'applied' } }),
  step(1, 'fixed', 'po', {}, 'The PO agrees',
    'Every check passes now, so the button opens. Next agrees the requirements and hands the feature to the developer.', button('Agree stakeholder requirements')),
  step(1, 'agreed-po', 'po', { view: 'documents', kind: 'StRS' }, 'The specification writes itself',
    'Refinery builds the requirements documents from the same data, so they always match the board.', css('pre.rf-doc')),

  step(2, 'agreed-po', 'dev', {}, 'The developer\'s turn',
    'The same feature in Developer mode. Next picks it up.', button('Pick up')),
  step(2, 'picked', 'dev', {}, 'From what to how',
    'Chat proposes what the software shall do, with a way to check each requirement.', { chat: 'c-dev' },
    { thread: 'dev', upTo: 'c-dev', states: {} }),
  step(2, 'derived', 'dev', { row: 'SWR-16-2' }, 'Everything is traceable',
    'Each software requirement hangs below the stakeholder requirement it comes from. Nothing is forgotten, and nothing is built without a reason.', css('section.rf-tree')),

  step(3, 'agreed-dev', 'dev', {}, 'A plan that covers everything',
    'The software requirements are agreed. Chat proposes tasks, and Refinery checks that every requirement has one.', { chat: 'c-plan' },
    { thread: 'dev', upTo: 'c-plan', states: { 'c-dev': 'applied' } }),
  step(3, 'planned', 'dev', {}, 'The plan is ready',
    'Every software requirement has a task. Next moves the feature to Build.', button('Create tasks')),
  step(3, 'build', 'dev', { row: 'T-16-1', form: { kind: 'start', taskId: 'T-16-1' }, details: ['prompt:16:T-16-1'] }, 'A task becomes a run',
    'Worca gets the task, its requirements and the reasons behind them. Nobody writes a prompt.', css('.rf-startform')),
  step(3, 'running', 'dev', { row: 'T-16-1' }, 'Worca builds the tasks in order',
    'Each task starts from the work of the one before. In this walkthrough the runs are prepared, so there is no wait.', item('T-16-1')),
  step(3, 'built', 'po', {}, 'The PO sees the progress',
    'The PO follows the progress below each requirement, without reading code or runs.', css('.rf-poline[data-path="/BR-16-1/STR-16-1/developer"]')),
  step(3, 'built', 'dev', {}, 'Every task is done',
    'Next moves the feature to Verify.', button('Work is done')),

  step(4, 'verify', 'dev', result('SWR-16-1', 'reset-link.test: one email, the link works once and is refused the second time.'), 'Does it do what we said?',
    'The developer checks each requirement and writes down what they saw. Next records that it passed.', button('Passed')),
  step(4, 'verify-1', 'dev', result('SWR-16-2', 'A link opened after 45 minutes still set a new password.'), 'One check fails',
    'An old link still works, although the requirement says it must not. Next records the failure.', button('Failed')),
  step(4, 'before-gap', 'dev', result('SWR-16-3', 'English and German work. The Bulgarian text is not translated yet.'), 'A known gap',
    'The Bulgarian text is missing. The developer records it as a gap with the reason, and the PO will decide about it.', button('Record a gap')),
  step(4, 'gap', 'dev', { row: 'SWR-16-2' }, 'Back to Build, with a reason',
    'The failed requirement holds the feature back. Next adds a task to fix it.', button('Fix in Build')),
  step(4, 'fixing', 'dev', { row: 'T-16-4' }, 'The fix is a task too',
    'It carries the requirement and what went wrong, and it builds on everything that is already there.', item('T-16-4')),
  step(4, 'verify-again', 'dev', result('SWR-16-2', 'reset-expiry.test: the link is refused after 31 minutes and the expired page shows.'), 'Checked again',
    'The fix is built, so Refinery asks for a new check. The old result stays in the history.', button('Passed')),
  step(4, 'verified', 'dev', {}, 'Verified',
    'Three requirements passed and one is a recorded gap. Next hands the feature to the PO.', button('Verification done')),

  step(5, 'validate', 'po', result('STR-16-1', 'Tried it with my own account.'), 'Is it what we needed?',
    'The PO decides on each stakeholder requirement and sees what was verified below it.', button('Accept')),
  step(5, 'accepting', 'po', result('STR-16-3', 'Fine for the first release. Bulgarian follows in January.'), 'Nothing is hidden',
    'The gap and its reason are in front of the PO, who accepts it knowingly or says no.', button('Accept with the gap')),
  step(5, 'accepted', 'po', {}, 'The PO accepts the feature',
    'Every stakeholder requirement has a decision. Next accepts the feature.', button('Accept feature')),

  step(6, 'done', 'dev', { view: 'documents', kind: 'SRS', textAt: '## 4 Verification' }, 'The record is complete',
    'The specification now says how each requirement was checked, what was seen, and which gap was accepted.', css('pre.rf-doc')),
  step(6, 'done', 'po', BOARD, 'From a need to an accepted feature',
    'Every step has a reason and a person who decided. Press Leave to open your own board.', button('#16AcceptedReset a forgotten password')),
];
