// src/core/refinery/mock-proposal.mjs — Refinery (proof of concept): what the offline chat engine drafts for a card.
// Deterministic, and built so that it always passes the card's checks. Pure.

import { traceGaps } from './chat-prompt.mjs';
import { PROPOSAL_LIMITS } from '../../shared/refinery/proposal.mjs';
import { checkRequirement, failing } from '../../shared/refinery/checks.mjs';
import { GATES } from '../../shared/refinery/model.mjs';
import { resultLevel, resultState } from '../../shared/refinery/verification.mjs';

const WORDING = new Set(['unambiguous', 'complete', 'singular']);

/** `framed` (built from the card's title) when its wording passes the checks, else the title-free `plain`. */
function statement(level, framed, plain) {
  const bad = failing(checkRequirement({ level, statement: framed, type: 'Functional' }, [])).some((c) => WORDING.has(c.key));
  return bad || framed.length > PROPOSAL_LIMITS.text ? plain : framed;
}

function needDraft(f) {
  const title = String(f.title || '').trim().replace(/[.!?]+$/, '').toLowerCase();
  const rationale = 'Drafted from the need written on the card.';
  const first = f.requirements.find((r) => r.level === 'business' && r.status !== 'dropped');
  const changes = [];
  if (!first) {
    changes.push({ op: 'add_requirement', ref: 'br', level: 'business', rationale, source: 'The need on the card',
      statement: statement('business', `The organisation shall ${title}.`, `The product shall meet the need of card #${f.n}.`) });
  }
  const parent = first ? first.id : 'br';
  const stakeholder = (text, plain, acceptance) => ({ op: 'add_requirement', level: 'stakeholder', rationale, source: 'The need on the card',
    statement: statement('stakeholder', text, plain), acceptance, derivesFrom: [parent] });
  changes.push(
    stakeholder(`A product user shall be able to ${title}.`, `A product user shall be able to use the result of card #${f.n}.`,
      'A person tries the action in the test environment and sees the expected result.'),
    stakeholder(`A product user shall receive a visible confirmation after the action "${title}".`, `A product user shall receive a visible confirmation of the result of card #${f.n}.`,
      'A person completes the action and sees the confirmation on the screen.'),
  );
  return changes;
}

const softwareDraft = (f) => traceGaps(f).underived.map((id) => ({ op: 'add_requirement', level: 'software', derivesFrom: [id],
  statement: `The software shall satisfy stakeholder requirement ${id}.`, rationale: `Needed to meet ${id}.`,
  difficulty: 'Medium', risk: 'Low', method: 'Test', criterion: `A test shows that ${id} is met.` }));

const planDraft = (f) => traceGaps(f).untasked.map((id) => ({ op: 'add_task', title: `Build ${id}`, description: `Implement and test ${id}.`, satisfies: [id] }));

/** One result per live requirement of `owner` that has none or must be checked again, in board order. */
const resultDraft = (owner, outcome, evidence) => (f) => f.requirements
  .filter((r) => r.status !== 'dropped' && resultLevel(r) === owner && ['todo', 'again'].includes(resultState(f, r)))
  .map((r) => ({ op: 'record_result', id: r.id, outcome, ...(evidence ? { evidence: evidence(r.id) } : {}) }));

const STEPS = Object.freeze({
  need: null,
  stakeholder: null,
  ready: 'This card is ready for development. The developer has to pick it up before software requirements can be drafted.',
  software: 'Every stakeholder requirement is derived. The developer has to pass the open checks and press "Agree software requirements".',
  plan: 'Every software requirement has a task. The developer has to press "Create tasks".',
  build: 'The tasks are created. The developer has to reopen the software requirements before anything more can be drafted.',
  verify: `Every system and software requirement has a result. The developer has to press "${GATES['finish-verify'].label}".`,
  validate: `Every stakeholder requirement has a decision. The PO has to press "${GATES.accept.label}".`,
  done: 'This card is done. A change to an accepted feature is a new need.',
});

/** @returns {{proposal: object|null, firstStep: string|null}} a draft for the card's stage, or what the person does first. */
export function mockRefineryProposal(feature) {
  const draft = { need: needDraft, stakeholder: needDraft, software: softwareDraft, plan: planDraft,
    verify: resultDraft('dev', 'passed', (id) => `[mock] The test of ${id} was read.`), validate: resultDraft('po', 'accepted', null) }[feature.stage];
  const changes = draft ? draft(feature).slice(0, PROPOSAL_LIMITS.changes) : [];
  if (!changes.length) return { proposal: null, firstStep: STEPS[feature.stage] || 'Nothing can be drafted for this card now.' };
  return { proposal: { feature: feature.n, summary: `[mock] A draft for card #${feature.n}`, changes }, firstStep: null };
}
