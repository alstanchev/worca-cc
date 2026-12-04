// The Refinery view's state without a DOM (ui/public/refinery/view.mjs with host null).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountRefineryView, staleFields } from '../ui/public/refinery/view.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';

function mount(initial = {}) {
  const map = new Map(Object.entries(initial));
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ features: seedFeatures() }) });
  return mountRefineryView({ doc: null, host: null, fetchImpl, storage });
}

test('context() reports ids only: the board, then the open card with its tab, row and mode', async () => {
  const dev = mount({ 'worca.refinery.mode': 'dev' });
  assert.deepEqual(dev.context(), { rfFeature: null, rfTab: null, rfRow: null, rfMode: 'dev', rfStage: null });
  await dev.show('12');
  assert.deepEqual(dev.context(), { rfFeature: 12, rfTab: 'software', rfRow: null, rfMode: 'dev', rfStage: 'stakeholder' });
  const po = mount();
  await po.show('12');
  assert.deepEqual(po.context(), { rfFeature: 12, rfTab: 'stakeholder', rfRow: null, rfMode: 'po', rfStage: 'stakeholder' });
  await po.show('');
  assert.deepEqual(po.context(), { rfFeature: null, rfTab: null, rfRow: null, rfMode: 'po', rfStage: null });
});

test('staleFields names the saved values that moved since the typing started', () => {
  const base = { statement: 'a', priority: 'High', derivesFrom: ['BR-1-1', 'BR-1-2'] };
  assert.deepEqual(staleFields(base, { ...base, derivesFrom: ['BR-1-2', 'BR-1-1'] }), [], 'a list in another order is the same list');
  assert.deepEqual(staleFields(base, { ...base, statement: 'b', derivesFrom: ['BR-1-1'] }), ['statement', 'derivesFrom']);
  assert.deepEqual(staleFields({ statement: 'a' }, { statement: 'a', derivesFrom: [], owner: '' }), [], 'an empty new control is not a change');
  assert.deepEqual(staleFields({ statement: 'a' }, { statement: 'a', derivesFrom: ['BR-1-1'] }), ['derivesFrom']);
});
