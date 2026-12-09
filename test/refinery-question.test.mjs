// The pure side of the questions Chat passes to the developer (src/shared/refinery/question.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUESTIONS_MAX, SUGGESTED_MAX, openQuestions, questionDeferredPrompt, questionExtras, questionLine, questionsOf, refineryCardEventPrompt } from '../src/shared/refinery/question.mjs';
import { QUESTION_LIMITS, validateQuestion } from '../src/core/ask/question-card.mjs';

const CHOICE = validateQuestion({ answer: 'choice', question: 'Who?', options: [{ id: 'users', label: 'Users' }, { id: 'other', label: 'Something else' }] }).card;
const TEXT = validateQuestion({ answer: 'text', question: 'What goes wrong?' }).card;

test('questionExtras: a choice takes an option id; a text takes 1–2000 characters; everything absent gives no extras', () => {
  assert.deepEqual(questionExtras({ suggested: 'users' }, CHOICE), { ok: true, extras: { suggested: 'users' } });
  assert.deepEqual(questionExtras({ suggested: 'nobody' }, CHOICE), { ok: false, errors: ['suggested must be the id of one of the options'] });
  assert.deepEqual(questionExtras({ suggested: 7 }, CHOICE).ok, false);
  assert.deepEqual(questionExtras({ suggested: '  Slow.  ' }, TEXT), { ok: true, extras: { suggested: 'Slow.' } });
  assert.equal(questionExtras({ suggested: 'x'.repeat(2000) }, TEXT).ok, true);
  assert.deepEqual(questionExtras({ suggested: 'x'.repeat(2001) }, TEXT), { ok: false, errors: ['suggested must be 1–2000 characters'] });
  assert.equal(questionExtras({ suggested: '   ' }, TEXT).ok, false);
  assert.deepEqual(questionExtras({}, CHOICE), { ok: true, extras: {} });
  assert.deepEqual(questionExtras({ suggested: null, why: null }, TEXT), { ok: true, extras: {} });
  assert.deepEqual(questionExtras(undefined, TEXT), { ok: true, extras: {} });
});

test('questionExtras: why is one line of 1–200 characters', () => {
  assert.deepEqual(questionExtras({ why: ' The need says so. ' }, TEXT), { ok: true, extras: { why: 'The need says so.' } });
  assert.equal(questionExtras({ why: 'x'.repeat(200) }, TEXT).ok, true);
  for (const why of ['x'.repeat(201), 'two\nlines', '', '  ', 5]) assert.deepEqual(questionExtras({ why }, TEXT), { ok: false, errors: ['why must be one line of 1–200 characters'] }, JSON.stringify(why));
  assert.equal(questionExtras({ suggested: 'nobody', why: 'x'.repeat(201) }, CHOICE).errors.length, 2);
});

test('questionsOf and openQuestions read a feature without the key as none', () => {
  const answered = { id: 'Q-1-2', answer: { text: 'a' } };
  const open = { id: 'Q-1-1', answer: null };
  assert.deepEqual([questionsOf({}), questionsOf(null), questionsOf({ questions: 'x' })], [[], [], []]);
  assert.deepEqual(openQuestions({ questions: [open, answered] }), [open]);
  assert.equal(QUESTIONS_MAX, 20);
});

test('questionLine makes one line, cut to 300', () => {
  assert.equal(questionLine('  a\n  b\t c '), 'a b c');
  assert.equal(questionLine('x'.repeat(400)).length, 300);
  assert.equal(questionLine(null), '');
});

test('the event texts', () => {
  assert.equal(questionDeferredPrompt({ cardId: 'card_1', card: { question: 'Which "queue"?' }, questionId: 'Q-15-1' }),
    '[worca event] question card card_1 passed to the developer as Q-15-1. The question was "Which \\"queue\\"?". Do not ask it again.');
  assert.equal(refineryCardEventPrompt({ cardId: 'card_2', state: 'applied', feature: 15, written: ['BR-15-1', 'Q-15-1'] }), '[worca event] refinery card card_2 applied on #15. Written: BR-15-1, Q-15-1. Continue.');
  assert.equal(refineryCardEventPrompt({ cardId: 'card_2', state: 'applied', feature: 15, written: [] }), '[worca event] refinery card card_2 applied on #15. Continue.');
  assert.equal(refineryCardEventPrompt({ cardId: 'card_2', state: 'applied', feature: 15, written: ['BR-15-1'], edited: true }), '[worca event] refinery card card_2 applied on #15. Written: BR-15-1. The person edited it before applying. Continue.');
  assert.equal(refineryCardEventPrompt({ cardId: 'card_2', state: 'dismissed', feature: 15 }), '[worca event] refinery card card_2 dismissed on #15. Continue.');
});

test('a suggested text may be as long as an answer', () => {
  assert.equal(SUGGESTED_MAX, QUESTION_LIMITS.answerText);
});
