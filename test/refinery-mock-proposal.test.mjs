// Offline mode's Refinery drafts (src/core/refinery/mock-proposal.mjs): deterministic, and always valid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockRefineryProposal } from '../src/core/refinery/mock-proposal.mjs';
import { validateProposal } from '../src/shared/refinery/proposal.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';

const fresh = (title) => ({ n: 16, title, need: 'Somebody needs this.', stage: 'need', seq: {}, requirements: [], tasks: [], events: [] });

test('every card that can be drafted gets a proposal that validates; the others name the person\'s step', () => {
  const cards = [...seedFeatures(), fresh('Cabinets software'), fresh('Make the export fast'), fresh('Read the data and store it so that it shall be easy <soon>')];
  let drafted = 0;
  for (const f of cards) {
    const out = mockRefineryProposal(f);
    assert.deepEqual(mockRefineryProposal(structuredClone(f)), out, `deterministic #${f.n}`);
    if (['need', 'stakeholder', 'software', 'plan'].includes(f.stage)) {
      const r = validateProposal(f, out.proposal);
      assert.deepEqual(r.errors, [], `#${f.n} ${f.title}`);
      assert.equal(out.firstStep, null);
      drafted += 1;
    } else {
      assert.equal(out.proposal, null, `#${f.n}`);
      assert.match(out.firstStep, /\.$/);
    }
  }
  assert.equal(drafted, 8);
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
