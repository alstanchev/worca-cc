// src/shared/refinery/chat-texts.mjs — Refinery (proof of concept): the words Chat and the Refinery page share: the
// card's tab names, the side chat's suggestions and what each door into Chat fills the composer with. Pure data.

export const TAB_LABELS = Object.freeze({ need: 'Need', stakeholder: 'Stakeholder', software: 'Software', plan: 'Plan', traces: 'Traces', documents: 'Documents' });

const set = (heading, ...items) => Object.freeze({ heading, items: Object.freeze(items) });
const VERIFY_TEXT = 'Read what the runs of these tasks left and propose a result for each requirement. Ask me about the ones a run cannot show.';
const ACCEPT_TEXT = 'Go through the stakeholder requirements with me, one at a time: ask me whether each one holds, then propose the results.';
/** The side chat's empty state: `board` with no card open, else by the open tab (`card`: Traces and Documents;
 *  `build`: the Plan tab of a card in Build), or by the stage in `verify` and `validate`. */
export const SUGGESTIONS = Object.freeze({
  board: set('Ask about this board', 'What should I work on next?', 'Which cards are stuck, and why?'),
  need: set('Ask about this need', 'Interview me about this need', 'Help me sharpen this need', 'What would the stakeholder requirements be?'),
  stakeholder: set('Ask about these requirements', 'Draft the stakeholder requirements from the need', 'Interview me about this need', 'What is missing here?', 'Fix the requirements that fail'),
  software: set('Ask about these requirements', 'Derive the software requirements with me: ask me what you need first, then go through the stakeholder requirements one at a time.', 'What is missing here?', 'Fix the requirements that fail'),
  plan: set('Ask about this plan', 'Draft the tasks', 'Is every requirement covered?'),
  build: set('Ask about this work', 'What is left to build?', 'Why did this task fail?'),
  verify: set('Ask about this verification', VERIFY_TEXT, 'What is not verified yet?'),
  validate: set('Ask about this acceptance', ACCEPT_TEXT, 'Which gaps were recorded?'),
  card: set('Ask about this card', 'Where are the gaps in this card?'),
});

export const DOORS = Object.freeze({
  fix: 'Why do these checks fail, and how should this requirement read?',
  missing: 'What is still missing before this card can move on?',
  draftTasks: 'Draft the tasks',
  interview: 'Interview me about this need, one question at a time. Suggest an answer to each question and propose the requirements as we go.',
  verify: VERIFY_TEXT,
  accept: ACCEPT_TEXT,
});
export const DRAFT_TEXT = Object.freeze({ stakeholder: SUGGESTIONS.stakeholder.items[0], software: SUGGESTIONS.software.items[0] });

/** What "Resolve in Chat" fills the composer with for `gaps` (`[{ id, chip }]`, in the order given). */
export function resolveText(gaps) {
  return `Resolve these gaps with me, one at a time: ${gaps.map((g) => `${g.id} (${String(g.chip).toLowerCase()})`).join(', ')}. Ask me what you need, then propose each change.`;
}
