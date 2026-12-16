// Offline mode's Refinery drafts (src/core/refinery/mock-proposal.mjs): deterministic, and always valid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockRefineryProposal } from '../src/core/refinery/mock-proposal.mjs';
import { validateProposal } from '../src/shared/refinery/proposal.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { DOORS } from '../src/shared/refinery/chat-texts.mjs';

const fresh = (title) => ({ n: 16, title, need: 'Somebody needs this.', stage: 'need', seq: {}, requirements: [], tasks: [], events: [] });

test('every card that can be drafted gets a proposal that validates; the others name the person\'s step', () => {
  const cards = [...seedFeatures(), fresh('Cabinets software'), fresh('Make the export fast'), fresh('Read the data and store it so that it shall be easy <soon>')];
  let drafted = 0;
  for (const f of cards) {
    const out = mockRefineryProposal(f);
    assert.deepEqual(mockRefineryProposal(structuredClone(f)), out, `deterministic #${f.n}`);
    if (['need', 'stakeholder', 'software', 'plan', 'verify', 'validate'].includes(f.stage)) {
      const r = validateProposal(f, out.proposal);
      assert.deepEqual(r.errors, [], `#${f.n} ${f.title}`);
      assert.equal(out.firstStep, null);
      drafted += 1;
    } else {
      assert.equal(out.proposal, null, `#${f.n}`);
      assert.match(out.firstStep, /\.$/);
    }
  }
  assert.equal(drafted, 10);
});

test('what each stage drafts', () => {
  const at = (n) => mockRefineryProposal(seedFeatures().find((f) => f.n === n)).proposal.changes;
  assert.deepEqual(at(15).map((c) => c.level), ['business', 'stakeholder', 'stakeholder']);
  assert.equal(at(15)[0].statement, 'The organisation shall shorten the review wait.');
  assert.deepEqual(at(15)[1].derivesFrom, [at(15)[0].ref]);
  assert.deepEqual(at(12).map((c) => [c.level, c.derivesFrom]), [['stakeholder', ['BR-12-1']], ['stakeholder', ['BR-12-1']]]);
  assert.deepEqual(at(10).map((c) => [c.level, c.derivesFrom, c.method]), [['software', ['STR-10-3'], 'Test']]);
  assert.deepEqual(at(9).map((c) => [c.op, c.satisfies]), [['add_task', ['SWR-9-2']]]);
  assert.equal(mockRefineryProposal(fresh('Make the export fast')).proposal.changes[0].statement, 'The product shall meet the need of card #16.');
  assert.equal(mockRefineryProposal(seedFeatures().find((f) => f.n === 11)).firstStep, 'This card is ready for development. The developer has to pick it up before software requirements can be drafted.');
});

test('Verify drafts a pass per requirement that is to do or to check again; Validate an accept', () => {
  const seed = (n) => seedFeatures().find((f) => f.n === n);
  assert.deepEqual(mockRefineryProposal(seed(7)).proposal.changes, [{ op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: '[mock] The test of SWR-7-1 was read.' }]);
  const six = mockRefineryProposal(seed(6)).proposal;
  assert.deepEqual(six.changes, [{ op: 'record_result', id: 'STR-6-1', outcome: 'accepted' }]);
  assert.deepEqual(validateProposal(seed(6), six).warnings, ['SWR-6-2 is a recorded gap: accepting STR-6-1 accepts it.']);
});

test('nothing left to draft in Verify or Validate names the gate button', () => {
  const done = (n, ids) => {
    const f = structuredClone(seedFeatures().find((x) => x.n === n));
    for (const r of f.requirements) if (ids.includes(r.id)) r.result = { outcome: n === 7 ? 'passed' : 'accepted', evidence: 'x', version: 1, at: '2030-01-01T00:00:00.000Z' };
    return f;
  };
  assert.deepEqual(mockRefineryProposal(done(7, ['SWR-7-1'])), { proposal: null, firstStep: 'Every system and software requirement has a result. The developer has to press "Verification done".' });
  assert.deepEqual(mockRefineryProposal(done(6, ['STR-6-1'])), { proposal: null, firstStep: 'Every stakeholder requirement has a decision. The PO has to press "Accept feature".' });
});

test('a Verify draft stops at the proposal limit and skips what already has a result', () => {
  const f = structuredClone(seedFeatures().find((x) => x.n === 7));
  const base = f.requirements.find((r) => r.id === 'SWR-7-1');
  f.requirements.push(...Array.from({ length: 25 }, (_, i) => ({ ...structuredClone(base), id: `SWR-7-${i + 2}` })));
  base.result = { outcome: 'passed', evidence: 'x', version: 1, at: '2030-01-01T00:00:00.000Z' };
  const ids = mockRefineryProposal(f).proposal.changes.map((c) => c.id);
  assert.equal(ids.length, 20);
  assert.equal(ids[0], 'SWR-7-2');
});

test('the doors reach their arms: Check with Chat drafts, Go through them asks first', () => {
  assert.match(DOORS.verify, /\b(draft|derive|tasks|fix)\b/i);
  assert.doesNotMatch(DOORS.verify, /with me/i);
  assert.match(DOORS.accept, /with me/i);
});
