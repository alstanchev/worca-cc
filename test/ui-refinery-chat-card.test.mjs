// The chat's Refinery card builder (ui/public/refinery/chat-card.mjs) in jsdom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildRefineryCard } from '../ui/public/refinery/chat-card.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { previewProposal, validateProposal } from '../src/shared/refinery/proposal.mjs';

function card() {
  const f = { ...seedFeatures().find((x) => x.n === 9), stage: 'software' };
  return previewProposal(f, validateProposal(f, { feature: 9, summary: 'Cover the 404', changes: [
    { op: 'edit_requirement', id: 'SWR-9-1', set: { criterion: 'A request returns the version.' } },
    { op: 'add_requirement', level: 'software', statement: 'The configuration API shall log an unknown environment identifier.', rationale: 'Needed for support.',
      difficulty: 'Low', risk: 'Low', method: 'Test', criterion: 'A log line is written.', derivesFrom: ['STR-9-1'] },
  ] }));
}
function build(block, postCard = async () => ({})) {
  const calls = [];
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { el } = buildRefineryCard(block, { doc: window.document, postCard: (b, body) => { calls.push(body); return postCard(); },
    appendToComposer: (t) => calls.push(t), focusComposer: () => calls.push('focus') });
  return { el, calls, button: (name) => [...el.querySelectorAll('button')].find((b) => b.textContent === name) };
}

test('proposed: adds, edits with the old text struck, warnings, both buttons', () => {
  const { el, calls, button } = build({ id: 'card_1', state: 'proposed', card: card() });
  assert.match(el.querySelector('a.ask-rfcard-title').textContent, /^Refinery · #9 Expose/);
  assert.equal(el.querySelector('a.ask-rfcard-title').getAttribute('href'), '#refinery/9');
  assert.match(el.textContent, /Cover the 404.*Applies as Developer/s);
  assert.equal(el.querySelector('del').textContent, 'A request for a known environment returns status 200 with the version.');
  assert.match(el.textContent, /SWR-9-3.*Software requirement.*Passes when.*A log line is written.*Derives from.*STR-9-1/s);
  assert.match(el.querySelector('.ask-rfcard-warn').textContent, /SWR-9-1 is agreed/);
  button('Apply').click();
  button('Dismiss').click();
  assert.deepEqual(calls[0], { state: 'applied' });
});

test('refused: the reasons and Ask again, which fills the composer without sending', async () => {
  const refused = build({ id: 'card_1', state: 'proposed', error: 'x', card: { ...card(), result: { ok: false, reasons: ['SWR-9-1 changed since this was proposed.'] } } });
  assert.match(refused.el.textContent, /SWR-9-1 changed since this was proposed\./);
  refused.button('Ask again').click();
  assert.deepEqual(refused.calls, ['The card changed. Please propose that again.', 'focus']);
  const live = build({ id: 'card_1', state: 'proposed', card: card() }, async () => { throw Object.assign(new Error('x'), { status: 409, body: { reasons: ['Closed.'] } }); });
  live.button('Apply').click();
  await new Promise((r) => setImmediate(r));
  assert.match(live.el.textContent, /Closed\./);
  assert.ok(live.button('Ask again'));
});

test('applied and dismissed', () => {
  const applied = build({ id: 'card_1', state: 'applied', card: { ...card(), result: { ok: true, written: ['SWR-9-1', 'SWR-9-3'] } } });
  assert.match(applied.el.textContent, /Added SWR-9-3\. Changed SWR-9-1\./);
  assert.equal(applied.el.querySelector('button'), null);
  assert.equal(build({ id: 'card_1', state: 'dismissed', card: card() }).el.textContent, 'Dismissed.');
});
