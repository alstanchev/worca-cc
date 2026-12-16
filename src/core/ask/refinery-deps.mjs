// src/core/ask/refinery-deps.mjs
// The real dependencies of the chat's Refinery tools (refinery-tools.mjs): the board's readers and the shared checks.
// Nothing here writes. While the refinery flag is off there are no tools at all.

import { flagEnabled } from '../flags.mjs';
import { validateQuestion } from './question-card.mjs';
import { listFeatures } from '../refinery/store.mjs';
import { traceGaps } from '../refinery/chat-prompt.mjs';
import { GATES, LEVELS, editableLevels, stageOf, taskEditable, taskState, tasksEditable } from '../../shared/refinery/model.mjs';
import { checkGate, checkRequirement, summarize } from '../../shared/refinery/checks.mjs';
import { previewProposal, validateProposal } from '../../shared/refinery/proposal.mjs';
import { questionExtras, questionsOf } from '../../shared/refinery/question.mjs';
import { resultLevel, resultState } from '../../shared/refinery/verification.mjs';
import { refineryToolFamily } from './refinery-tools.mjs';

const flagOn = () => { try { return flagEnabled('refinery'); } catch { return false; } };

/** `env` carries the turn's open card (WORCA_ASK_REFINERY_CARD); the flag is the process's own (flags.mjs). */
export function defaultRefineryDeps({ env = process.env } = {}) {
  if (!flagOn()) return { toolFamilies: [] };
  const raw = String(env.WORCA_ASK_REFINERY_CARD ?? '');
  const openCard = /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
  return {
    toolFamilies: [refineryToolFamily],
    refinery: {
      enabled: flagOn,
      openCard,
      listFeatures,
      validate: (feature, input) => validateProposal(feature, input),
      validateQuestion,
      questionExtras,
      questionsOf,
      preview: previewProposal,
      checkRequirement,
      checkGate,
      summarize,
      taskState,
      resultLevel,
      resultState,
      traceGaps,
      stageOf,
      gates: GATES,
      levels: LEVELS,
      editable: editableLevels,
      tasksEditable,
      taskEditable,
    },
  };
}
