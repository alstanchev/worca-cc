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

test('a waiting suggestion says it can be talked over; Discuss or change starts the message and sends nothing', () => {
  const { el, calls, button } = build({ id: 'card_1', state: 'proposed', card: card() });
  assert.equal(el.querySelector('.ask-rfcard-hint').textContent, 'Nothing is written yet. Talk it over with Chat, or edit it on the Refinery page.');
  button('Discuss or change').click();
  assert.deepEqual(calls, ['About SWR-9-1 and SWR-9-3:', 'focus']);
  const text = (changes) => { const b = build({ id: 'c', state: 'proposed', card: { ...card(), changes } }); b.button('Discuss or change').click(); return b.calls[0]; };
  assert.equal(text([{ op: 'edit_need', set: { need: 'x' } }]), 'About the need:');
  assert.equal(text([1, 2, 3, 4, 5].map((n) => ({ op: 'add_requirement', level: 'software', id: `SWR-9-${n}`, statement: 's' }))), 'About this suggestion:');
});

test('superseded: one line, no buttons, and the page lets go of its proposed rows', () => {
  const { seen, el } = listen({ id: 'card_1', state: 'superseded', card: card() });
  assert.equal(el.textContent, 'Replaced by a newer suggestion.');
  assert.equal(el.querySelector('button'), null);
  assert.deepEqual(seen.map((d) => [d.cardId, d.state]), [['card_1', 'dismissed']]);
});

/** Builds `block` in a document that records the `refinery:proposal` events; `defaultView` may be replaced. */
function listen(block, { view, postCard } = {}) {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const seen = [];
  window.document.addEventListener('refinery:proposal', (e) => seen.push(e.detail));
  const doc = view === undefined ? window.document : new Proxy(window.document, { get: (t, k) => (k === 'defaultView' ? view : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  const { el } = buildRefineryCard(block, { doc, postCard: postCard || (async () => ({})), appendToComposer: () => {}, focusComposer: () => {} });
  return { seen, el, window };
}

test('T-K1 the card tells the page its state: waiting, applied, dismissed, refused (both ways), with feature, card, summary and changes', () => {
  const c = card();
  const detail = (state) => ({ feature: 9, cardId: 'card_1', state, summary: 'Cover the 404', changes: c.changes });
  assert.deepEqual(listen({ id: 'card_1', state: 'proposed', card: c }).seen, [detail('waiting')]);
  assert.deepEqual(listen({ id: 'card_1', state: 'applied', card: { ...c, result: { ok: true, written: ['SWR-9-1'] } } }).seen, [detail('applied')]);
  assert.deepEqual(listen({ id: 'card_1', state: 'dismissed', card: c }).seen, [detail('dismissed')]);
  assert.deepEqual(listen({ id: 'card_1', state: 'proposed', card: { ...c, result: { ok: false, reasons: ['x'] } } }).seen.map((d) => d.state), ['refused']);
  assert.deepEqual(listen({ id: 'card_1', state: 'proposed', error: 'x', card: c }).seen.map((d) => d.state), ['refused']);
  const noEvent = listen({ id: 'card_1', state: 'proposed', card: c }, { view: { ...Object.create(null) } });
  assert.deepEqual(noEvent.seen, []);
  assert.ok(noEvent.el.querySelector('.ask-rfcard-apply'), 'the card is still built');
});

test('T-K2 a rejected Apply with reasons tells the page it was refused; one without reasons does not', async () => {
  const reasons = listen({ id: 'card_1', state: 'proposed', card: card() }, { postCard: async () => { throw Object.assign(new Error('x'), { body: { reasons: ['Closed.'] } }); } });
  reasons.el.querySelector('.ask-rfcard-apply').click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(reasons.seen.map((d) => d.state), ['waiting', 'refused']);
  const plain = listen({ id: 'card_1', state: 'proposed', card: card() }, { postCard: async () => { throw new Error('offline'); } });
  plain.el.querySelector('.ask-rfcard-apply').click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(plain.seen.map((d) => d.state), ['waiting']);
});

test('an add_question change is drawn as a question for the developer, with the requirement it is about', () => {
  const f = seedFeatures().find((x) => x.n === 15);
  const r = validateProposal(f, { feature: 15, summary: 'Pass a question on', changes: [
    { op: 'add_requirement', ref: 'a', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' },
    { op: 'add_question', text: 'Which queue does the list read?', about: 'a' },
  ] });
  assert.deepEqual(r.errors, []);
  const { el } = build({ id: 'card_1', state: 'proposed', card: previewProposal(f, r) });
  assert.match(el.textContent, /Q-15-1.*Question for the developer.*Which queue does the list read\?.*About.*BR-15-1/s);
});

// ---- editing a proposed row, answer and removal changes ----
const flush = () => new Promise((r) => setImmediate(r));
/** One document holding `n` builds of one block; `fire` sends the page's edit event and collects the answers. */
function editDoc(block, postCards) {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const doc = window.document;
  const built = postCards.map((postCard) => buildRefineryCard(block, { doc, postCard, appendToComposer: () => {}, focusComposer: () => {} }));
  const results = [];
  const proposals = [];
  doc.addEventListener('refinery:proposal-edit-result', (e) => results.push(e.detail));
  doc.addEventListener('refinery:proposal', (e) => proposals.push(e.detail.state));
  const fire = (detail) => {
    const d = { cardId: block.id, index: 0, set: { criterion: 'Changed.' }, taken: false, ...detail };
    doc.dispatchEvent(new window.CustomEvent('refinery:proposal-edit', { detail: d }));
    return d;
  };
  return { built, results, proposals, fire, doc };
}

test('the card takes refinery:proposal-edit for its own id once, posts { edit } and answers with the result', async () => {
  const posted = [];
  const block = { id: 'card_1', state: 'proposed', card: card() };
  const h = editDoc(block, [async (b, body) => { posted.push(body); return {}; }]);
  assert.equal(h.fire({ cardId: 'card_2' }).taken, false);
  assert.equal(h.fire({ taken: true }).taken, true);
  assert.deepEqual(posted, [], 'another card, and an event already taken');
  assert.equal(h.fire().taken, true);
  await flush();
  assert.deepEqual(posted, [{ edit: { index: 0, set: { criterion: 'Changed.' } } }]);
  assert.deepEqual(h.results, [{ cardId: 'card_1', index: 0, ok: true }]);
});

test('two builds of one block post once; a disposed card does not take the event', async () => {
  const posted = [];
  const post = async (b, body) => { posted.push(body); return {}; };
  const h = editDoc({ id: 'card_1', state: 'proposed', card: card() }, [post, post]);
  h.fire();
  await flush();
  assert.equal(posted.length, 1);
  for (const b of h.built) b.dispose();
  assert.equal(h.fire().taken, false);
});

test('an edit refused with reasons shows "Not changed:" without Ask again, tells no refusal; another failure answers with the message', async () => {
  const block = { id: 'card_1', state: 'proposed', card: card() };
  const h = editDoc(block, [async () => { throw Object.assign(new Error('x'), { body: { reasons: ['Too long.'] } }); }]);
  h.fire();
  await flush();
  assert.match(h.built[0].el.textContent, /Not changed:.*Too long\./s);
  assert.equal([...h.built[0].el.querySelectorAll('button')].some((b) => b.textContent === 'Ask again'), false);
  assert.deepEqual(h.results, [{ cardId: 'card_1', index: 0, ok: false, reasons: ['Too long.'] }]);
  assert.deepEqual(h.proposals, [], 'no refinery:proposal after the build');
  assert.equal(h.built[0].el.querySelector('.ask-rfcard-apply').disabled, false);
  const o = editDoc(block, [async () => { throw new Error('offline'); }]);
  o.fire();
  await flush();
  assert.deepEqual(o.results, [{ cardId: 'card_1', index: 0, ok: false, error: 'offline' }]);
});

test('Edited by you, an answer and a removal are drawn, and the written text says Answered and Removed', () => {
  const f = { ...seedFeatures().find((x) => x.n === 10) };
  f.requirements.push({ ...f.requirements.find((r) => r.id === 'SWR-10-2'), id: 'SWR-10-3', derivesFrom: [], statement: 'The service shall keep a loose row.' });
  const r = validateProposal(f, { feature: 10, summary: 'Tidy', changes: [{ op: 'answer_question', id: 'Q-10-2', text: 'A new answer' }, { op: 'remove_requirement', id: 'SWR-10-3' }] });
  assert.deepEqual(r.errors, []);
  const stored = { ...previewProposal(f, r), edited: true };
  const { el } = build({ id: 'card_1', state: 'proposed', card: stored });
  assert.equal(el.querySelector('.ask-rfcard-edited').textContent, 'Edited by you');
  assert.match(el.textContent, /Q-10-2.*Answer.*A new answer.*SWR-10-3.*Remove/s);
  assert.equal([...el.querySelectorAll('del')].at(-1).textContent, 'The service shall keep a loose row.');
  assert.equal(build({ id: 'card_1', state: 'proposed', card: card() }).el.querySelector('.ask-rfcard-edited'), null);
  const done = build({ id: 'card_1', state: 'applied', card: { ...stored, result: { ok: true, written: ['Q-10-2', 'SWR-10-3'] } } });
  assert.match(done.el.textContent, /Answered Q-10-2\. Removed SWR-10-3\./);
});

test('a card given its own events tells the page there, and takes and answers an edit there', async () => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const doc = window.document;
  const events = new window.EventTarget();
  const heard = { doc: [], events: [] };
  for (const type of ['refinery:proposal', 'refinery:proposal-edit-result']) {
    doc.addEventListener(type, (e) => heard.doc.push(e.type));
    events.addEventListener(type, (e) => heard.events.push(e.type));
  }
  const bodies = [];
  const { dispose } = buildRefineryCard({ id: 'card_1', state: 'proposed', card: card() }, { doc, events, postCard: async (b, body) => { bodies.push(body); }, appendToComposer() {}, focusComposer() {} });
  assert.deepEqual(heard.events, ['refinery:proposal']);
  const ask = (target) => { const detail = { cardId: 'card_1', index: 1, set: { statement: 'x' }, taken: false }; target.dispatchEvent(new window.CustomEvent('refinery:proposal-edit', { detail })); return detail.taken; };
  assert.equal(ask(doc), false, 'an edit asked on the document is not this card\'s');
  assert.equal(ask(events), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(bodies.length, 1);
  assert.deepEqual(heard.events, ['refinery:proposal', 'refinery:proposal-edit-result']);
  assert.deepEqual(heard.doc, []);
  dispose();
  assert.equal(ask(events), false, 'dispose takes the listener off the same target');
});

const resultCard = (n, ...changes) => {
  const f = seedFeatures().find((x) => x.n === n);
  const r = validateProposal(f, { feature: n, summary: 'Results', changes });
  assert.deepEqual(r.errors, []);
  return previewProposal(f, r);
};

test('a record_result card shows the id, "Verified" and the evidence, and Applies as Developer', () => {
  const { el } = build({ id: 'card_1', state: 'proposed', card: resultCard(7, { op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: 'test/export.test.mjs checks the file.' }) });
  const row = el.querySelector('.ask-rfcard-change');
  assert.equal(row.querySelector('.ask-rfcard-id').textContent, 'SWR-7-1');
  assert.equal(row.querySelector('.ask-mcard-change-label').textContent, 'Verified');
  assert.equal(row.querySelector('.ask-rfcard-text').textContent, 'test/export.test.mjs checks the file.');
  assert.equal(el.querySelector('.ask-mcard-target').textContent, 'Applies as Developer');
  // The page cannot edit a proposed result, so the card does not point there.
  assert.equal(el.querySelector('.ask-rfcard-hint').textContent, 'Nothing is written yet. Talk it over with Chat.');
});

test('an accept card shows "Accepted", no evidence line, the gap warning, and Applies as PO', () => {
  const { el } = build({ id: 'card_1', state: 'proposed', card: resultCard(6, { op: 'record_result', id: 'STR-6-1', outcome: 'accepted' }) });
  assert.equal(el.querySelector('.ask-rfcard-change .ask-mcard-change-label').textContent, 'Accepted');
  assert.equal(el.querySelector('.ask-rfcard-change .ask-rfcard-text'), null);
  assert.equal(el.querySelector('.ask-rfcard-warn').textContent, 'SWR-6-2 is a recorded gap: accepting STR-6-1 accepts it.');
  assert.equal(el.querySelector('.ask-mcard-target').textContent, 'Applies as PO');
});

test('applied: a written result reads "Recorded SWR-7-1."', () => {
  const c = resultCard(7, { op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: 'Read.' });
  const { el } = build({ id: 'card_1', state: 'applied', card: { ...c, result: { ok: true, written: ['SWR-7-1'] } } });
  assert.match(el.querySelector('.ask-rfcard-done').textContent, /^Recorded SWR-7-1\. Open the card$/);
});
