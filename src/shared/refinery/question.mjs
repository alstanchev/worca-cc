// src/shared/refinery/question.mjs — Refinery: the questions Chat passes to the developer (`f.questions`), the extras
// of an interview's question card (`suggested`, `why`) and the texts of the events that continue an interview. Pure:
// no clock, no I/O, no import from outside src/shared (the browser is served nothing else).

export const QUESTIONS_MAX = 20;
export const SUGGESTED_MAX = 2000;
export const QUESTION_TEXT_MAX = 300;
export const WHY_MAX = 200;
export const ANSWER_MAX = 2000;

/** The feature's questions; a feature without the key has none. */
export function questionsOf(f) { return Array.isArray(f?.questions) ? f.questions : []; }
/** The questions nobody has answered yet. */
export function openQuestions(f) { return questionsOf(f).filter((q) => !q.answer); }

const oneLine = (v, max) => typeof v === 'string' && v.trim() !== '' && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v);

/**
 * The model's `suggested` and `why` against the card `validateQuestion` built from the same input.
 * @returns {{ok: true, extras: {suggested?: string, why?: string}} | {ok: false, errors: string[]}} Never throws.
 */
export function questionExtras(input, card) {
  const i = input && typeof input === 'object' ? input : {};
  const errors = [];
  const extras = {};
  if (i.suggested !== undefined && i.suggested !== null) {
    if (card?.answer === 'choice') {
      if (typeof i.suggested === 'string' && (card.options || []).some((o) => o.id === i.suggested)) extras.suggested = i.suggested;
      else errors.push('suggested must be the id of one of the options');
    } else if (typeof i.suggested === 'string' && i.suggested.trim().length >= 1 && i.suggested.trim().length <= SUGGESTED_MAX) {
      extras.suggested = i.suggested.trim();
    } else {
      errors.push(`suggested must be 1–${SUGGESTED_MAX} characters`);
    }
  }
  if (i.why !== undefined && i.why !== null) {
    if (oneLine(i.why, WHY_MAX)) extras.why = i.why.trim();
    else errors.push(`why must be one line of 1–${WHY_MAX} characters`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, extras };
}

/** A question's text as one line, cut to what the store accepts. */
export function questionLine(t) { return String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, QUESTION_TEXT_MAX); }

/** The event that continues the chat after "Ask the developer". */
export function questionDeferredPrompt({ cardId, card, questionId }) {
  return `[worca event] question card ${cardId} passed to the developer as ${questionId}. The question was ${JSON.stringify(card.question)}. Do not ask it again.`;
}

/** The event that continues an interview after Apply or Dismiss on its proposal. */
export function refineryCardEventPrompt({ cardId, state, feature, written, edited }) {
  if (state === 'applied') {
    const ids = Array.isArray(written) && written.length ? ` Written: ${written.join(', ')}.` : '';
    const by = edited ? ' The person edited it before applying.' : '';
    return `[worca event] refinery card ${cardId} applied on #${feature}.${ids}${by} Continue.`;
  }
  return `[worca event] refinery card ${cardId} dismissed on #${feature}. Continue.`;
}
