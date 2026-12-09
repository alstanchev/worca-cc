// ui/public/refinery/questions.mjs — the questions card of the Overview: what Chat passed on to the developer (f.questions).
// The developer answers from Ready for development to Validate; the PO reads the same list with the answers.

import { stageBefore } from '../../../src/shared/refinery/model.mjs';
import { questionsOf } from '../../../src/shared/refinery/question.mjs';
import { chip } from './shared.mjs';
import { idLink } from './rows.mjs';

/** The developer may answer now: Developer mode, in a stage from Ready for development to Validate. */
const answerable = (s, f) => s.mode === 'dev' && !stageBefore(f.stage, 'ready') && f.stage !== 'done';

function answerForm(ctx, f, q) {
  const { h, s, drafts, write } = ctx;
  const key = `question:${f.n}:${q.id}`;
  const input = h('input', { type: 'text', name: 'text', maxlength: 2000, placeholder: 'Your answer', 'aria-label': `Answer: ${q.text}`, value: q.answer?.text || '' });
  const form = h('form', { class: 'rf-question-answer', onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) { s.msg = 'Write an answer first.'; ctx.paint(); return; }
    void write('POST', `/api/refinery/features/${f.n}/questions/${q.id}/answer`, { text }, () => { drafts.dropDraft(key); s.answering = null; });
  } }, input, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Answer' }));
  drafts.remember(form, key);
  return form;
}

/** The card, or null when the feature has no question. */
export function questionsCard(ctx, f) {
  const { h, s, paint } = ctx;
  const all = questionsOf(f);
  if (!all.length) return null;
  const dev = s.mode === 'dev';
  const may = answerable(s, f);
  const rows = all.map((q) => {
    const date = q.at ? String(q.at).slice(0, 10) : '';
    const mine = `${f.n}:${q.id}`;
    return h('div', { class: 'rf-question', 'data-question': q.id },
      h('div', { class: 'rf-question-head' }, h('span', { class: 'rf-id', text: q.id }), h('span', { class: 'rf-stmt', text: q.text }), q.answer ? chip(h, 'Answered', 'ok') : chip(h, 'Open', 'warn')),
      h('p', { class: 'rf-note' }, 'Asked in the interview', q.about ? [' about ', idLink(ctx, f, q.about)] : null, ` · passed on by ${q.by}${date ? ` · ${date}` : ''}`),
      q.answer ? h('p', { class: 'rf-question-reply', text: `${q.answer.by}: ${q.answer.text}` }) : null,
      may && !q.answer ? answerForm(ctx, f, q) : null,
      may && q.answer && s.answering !== mine ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Change', onclick: () => { s.answering = mine; paint(); } }) : null,
      may && q.answer && s.answering === mine ? answerForm(ctx, f, q) : null);
  });
  return h('div', {}, h('div', { class: 'rf-qhead' },
    h('h2', { class: 'rf-h', text: dev ? 'Questions from the PO' : 'Questions you passed to the developer' }),
    h('span', { class: 'rf-note', text: dev ? 'They do not block the gate. An answer goes back to the PO.' : 'The developer answers them while writing the software requirements.' })),
  h('div', { class: 'rf-card' }, rows));
}
