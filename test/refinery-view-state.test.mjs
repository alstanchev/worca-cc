// The Refinery view's state without a DOM (ui/public/refinery/view.mjs with host null) and its pure derivations
// (ui/public/refinery/derive.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mountRefineryView, staleFields } from '../ui/public/refinery/view.mjs';
import { cardChip, chainOf, columnsOf, dotsOf, gapsOf, gateSummary, groupFeatures, historyDays, isGap, levelsToDraw, proposalApplies, proposedRows, rfTabFor, staleIds, statusChips, trackSteps, traceText, vagueSpans } from '../ui/public/refinery/derive.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { LATER } from '../ui/public/refinery/shared.mjs';
import { STAGES } from '../src/shared/refinery/model.mjs';
import { summarize } from '../src/shared/refinery/checks.mjs';
import { previewProposal, validateProposal } from '../src/shared/refinery/proposal.mjs';

const seed = (n, over = {}) => ({ ...seedFeatures().find((f) => f.n === n), ...over });
const req = (f, id) => f.requirements.find((r) => r.id === id);

function mount(initial = {}) {
  const map = new Map(Object.entries(initial));
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ features: seedFeatures() }) });
  return mountRefineryView({ doc: null, host: null, fetchImpl, storage });
}

test('T-S1 every file of the page stays at or under 1000 lines (the cap of tools/split-by-feature)', () => {
  const dir = new URL('../ui/public/refinery/', import.meta.url);
  for (const name of readdirSync(dir)) assert.ok(readFileSync(new URL(name, dir), 'utf8').split('\n').length <= 1000, name);
});

test('T-X1 context() reports ids only, five keys: the list, then the open feature in each mode', async () => {
  const dev = mount({ 'worca.refinery.mode': 'dev' });
  assert.deepEqual(dev.context(), { rfFeature: null, rfTab: null, rfRow: null, rfMode: 'dev', rfStage: null });
  await dev.show('12');
  assert.deepEqual(dev.context(), { rfFeature: 12, rfTab: 'software', rfRow: null, rfMode: 'dev', rfStage: 'stakeholder' });
  const po = mount();
  await po.show('12');
  assert.deepEqual(po.context(), { rfFeature: 12, rfTab: 'stakeholder', rfRow: null, rfMode: 'po', rfStage: 'stakeholder' });
  assert.equal(Object.keys(po.context()).length, 5);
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

test('T-L1 groupFeatures: by whose turn it is, done last, empty groups left out, newest first', () => {
  const features = seedFeatures();
  const po = groupFeatures(features, 'po');
  assert.deepEqual(po.map((g) => g.label), ['Your turn', 'With the developer', 'Done']);
  assert.deepEqual(po[0].features.map((f) => f.n), [15, 14, 12, 6]);
  assert.deepEqual(po[2].features.map((f) => f.n), [5]);
  const dev = groupFeatures(features, 'dev');
  assert.equal(dev[1].label, 'With the PO');
  assert.deepEqual(dev[1].features.map((f) => f.n), [15, 14, 12, 6]);
  assert.deepEqual(groupFeatures(features.filter((f) => f.n === 5), 'po').map((g) => g.key), ['done']);
});

test('T-L2 trackSteps: nine steps, filled up to the stage', () => {
  assert.deepEqual(trackSteps('need'), [true, ...Array(8).fill(false)]);
  assert.deepEqual(trackSteps('plan').filter(Boolean).length, 5);
  assert.deepEqual(trackSteps('done'), Array(9).fill(true));
});

test('T-R1 levelsToDraw: by mode and stage', () => {
  const keys = (f, mode, p) => levelsToDraw(f, mode, p).map((l) => l.key);
  const po = levelsToDraw(seed(12), 'po');
  assert.deepEqual(po.map((l) => l.key), ['business', 'stakeholder', 'software']);
  assert.equal(po[2].locked, 'Opens once these are agreed.');
  assert.ok(po[0].editable && po[1].editable);
  const ready = levelsToDraw(seed(11), 'dev');
  assert.deepEqual(ready.map((l) => l.key), ['business', 'stakeholder', 'tasks']);
  assert.equal(ready[0].note, 'read only: these belong to the PO');
  assert.equal(ready[2].locked, 'Tasks are written once the software requirements are agreed.');
  const sw = levelsToDraw(seed(10), 'dev');
  assert.deepEqual(sw.map((l) => [l.key, l.editable]), [['business', false], ['stakeholder', false], ['system', true], ['software', true], ['tasks', false]]);
  const build = levelsToDraw(seed(8), 'po');
  assert.equal(build.find((l) => l.key === 'stakeholder').note, 'agreed · read only');
  assert.equal(build.find((l) => l.key === 'software').note, 'read only: these belong to the Developer');
  assert.deepEqual(keys(seed(9), 'dev').at(-1), 'tasks');
  assert.equal(levelsToDraw(seed(9), 'dev').at(-1).editable, true);
  assert.ok(!keys(seed(12), 'po').includes('tasks'));
});

test('T-R2 statusChips: unsaved, version, then the one state', () => {
  const f = seed(12);
  const r = { ...req(f, 'STR-12-1') };
  const tones = (x, d = false) => statusChips(f, x, d).map((c) => `${c.text}|${c.tone}`);
  const bad = req(f, 'STR-12-3');
  assert.match(tones(bad)[0], /^\d+ to fix\|warn$/);
  assert.deepEqual(tones({ ...r, suspect: true, version: 2 }, true), ['Unsaved|warn', 'Version 2|grey', 'Suspect|warn']);
  for (const status of ['agreed', 'verified', 'validated']) assert.deepEqual(tones({ ...r, status }), [`${status[0].toUpperCase()}${status.slice(1)}|slate`]);
  const clean = { ...r, statement: 'The system shall notify the owner.', rationale: 'Because.', source: 'Owner', type: 'Functional', owner: 'Maria', priority: 'High', acceptance: 'A notification arrives.' };
  assert.deepEqual(tones(clean), ['Passes|ok']);
  assert.deepEqual(tones({ ...clean, agreedVersion: 1 }), ['Changed|ok']);
});

test('T-R3 dotsOf: one dot per check', () => {
  const f = seed(12);
  const dots = dotsOf(f, req(f, 'STR-12-3'));
  assert.equal(dots.length, 8);
  assert.ok(dots.includes('fail') && dots.includes('pass'));
  assert.equal(dots.at(-1), 'person');
});

test('T-R4 vagueSpans: the checks\' words, the same boundary, merged, round-trips', () => {
  const text = 'The notification shall be sent quickly and it shall be easy to read.';
  const spans = vagueSpans(text);
  assert.deepEqual(spans.filter((s) => s.mark).map((s) => s.text), ['quickly', 'it', 'easy']);
  assert.equal(spans.map((s) => s.text).join(''), text);
  assert.deepEqual(vagueSpans('Each item shall be kept.').filter((s) => s.mark), [], '"it" inside "item"');
  const merged = vagueSpans('It shall be easy to use daily.');
  assert.deepEqual(merged.filter((s) => s.mark).map((s) => s.text), ['It', 'easy to use']);
  assert.deepEqual(vagueSpans(''), []);
});

test('T-C1/C2 chainOf: ancestors, the row, descendants; a level-skipping parent is one step', () => {
  const f = seed(10, { stage: 'plan' });
  const chain = chainOf(f, 'STR-10-1');
  assert.deepEqual(chain.filter((x) => x.kind !== 'gap').map((x) => [x.id, x.depth, x.kind]),
    [['BR-10-1', 0, 'up'], ['STR-10-1', 1, 'self'], ['SWR-10-1', 2, 'down'], ['SWR-10-2', 2, 'down']]);
  const skip = chainOf(f, 'SWR-10-2');
  assert.deepEqual(skip.map((x) => [x.id, x.depth, x.kind]), [['BR-10-1', 0, 'up'], ['STR-10-1', 1, 'up'], ['SWR-10-2', 2, 'self'], [null, 3, 'gap']]);
  assert.equal(skip.at(-1).chip, 'No task');
});

test('T-C3 nothing below: no chip before Software, "Nothing derives" from Software on; business never', () => {
  const early = seed(12);
  assert.deepEqual(isGap(early, req(early, 'STR-12-1')), []);
  const f = seed(10);
  assert.deepEqual(isGap(f, req(f, 'STR-10-3')), ['Nothing derives']);
  assert.equal(chainOf(f, 'STR-10-3').at(-1).chip, 'Nothing derives');
  assert.deepEqual(isGap(f, req(f, 'BR-10-1')), []);
  const sys = { ...req(f, 'STR-10-1'), id: 'SYR-10-1', level: 'system', derivesFrom: ['STR-10-1'] };
  assert.deepEqual(isGap({ ...early, requirements: [...early.requirements, { ...sys, id: 'SYR-12-1', derivesFrom: ['STR-12-1'] }] }, { ...sys, id: 'SYR-12-1', derivesFrom: ['STR-12-1'] }), ['Nothing derives']);
});

test('T-C4 nothing above: "Derives from nothing" only when the trace check fails', () => {
  const f = seed(12);
  const r = { ...req(f, 'STR-12-1'), derivesFrom: [] };
  const lone = { ...f, requirements: f.requirements.map((x) => (x.id === r.id ? r : x)) };
  assert.deepEqual(isGap(lone, r), ['Derives from nothing']);
  assert.deepEqual(chainOf(lone, r.id).map((x) => [x.kind, x.chip]), [['gap', 'Derives from nothing'], ['self', undefined]]);
});

test('T-C5 "No task" from Plan on, and a task\'s chain', () => {
  const f = seed(9);
  f.tasks = [];
  assert.deepEqual(isGap(f, req(f, 'SWR-9-1')), ['No task']);
  assert.equal(traceText(f, req(f, 'SWR-9-1')), 'No task');
  const g = seed(9);
  assert.equal(traceText(g, req(g, 'SWR-9-1')), 'T-9-1');
  assert.equal(traceText(g, g.tasks[0]), 'for SWR-9-1');
  assert.deepEqual(chainOf(g, 'T-9-1').map((x) => [x.id, x.depth, x.kind]), [['SWR-9-1', 0, 'up'], ['T-9-1', 1, 'self']]);
  const early = seed(10);
  assert.deepEqual(isGap(early, req(early, 'SWR-10-1')), []);
});

test('T-G1 gapsOf: only when the mode may edit', () => {
  assert.deepEqual(gapsOf(seed(12), 'po'), []);
  assert.deepEqual(gapsOf(seed(10), 'dev').map((g) => [g.id, g.chip]), [['STR-10-3', 'Nothing derives']]);
  assert.deepEqual(gapsOf(seed(8), 'po'), []);
});

test('T-H1 gateSummary: counts, first open check, the other mode, later stages', () => {
  const dev = gateSummary(seed(10), 'dev');
  assert.equal(dev.gate, 'agree-software');
  assert.match(dev.text, /^\d of 2 pass · \d to fix$/);
  assert.equal(dev.enabled, false);
  const po = gateSummary(seed(12), 'po');
  assert.match(po.text, /^\d of 4 pass · \d to fix$/);
  const other = gateSummary(seed(12), 'dev');
  assert.deepEqual([other.gate, other.text, other.enabled], [null, 'Waiting for the PO: agree stakeholder requirements.', false]);
  const empty = gateSummary(seed(15), 'po');
  assert.equal(empty.text, 'At least one stakeholder requirement');
  const ok = gateSummary(seed(11, { stage: 'stakeholder' }), 'po');
  assert.deepEqual([ok.text, ok.enabled], ['3 of 3 pass', true]);
  assert.equal(gateSummary(seed(7), 'dev').text, LATER);
  const done = gateSummary(seed(5), 'po');
  assert.deepEqual([done.accepted, done.text], [true, LATER]);
});

test('T-D2 historyDays: newest first by local day, HH:MM, the later push first on a tie, year only when it differs', () => {
  const at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi).toISOString();
  const events = [{ at: at(2026, 11, 4, 9, 5), who: 'a', what: 'first' }, { at: at(2026, 11, 4, 9, 5), who: 'b', what: 'second' },
    { at: at(2026, 11, 3, 23, 59), who: 'c', what: 'earlier' }, { at: at(2025, 0, 2, 8, 0), who: 'd', what: 'old' }];
  const days = historyDays(events, new Date(2026, 11, 5));
  assert.deepEqual(days.map((d) => d.label), ['4 Dec', '3 Dec', '2 Jan 2025']);
  assert.deepEqual(days[0].rows, [{ time: '09:05', what: 'second', who: 'b' }, { time: '09:05', what: 'first', who: 'a' }]);
  assert.deepEqual(historyDays([], new Date()), []);
});

test('T-X2 rfTabFor: every case of D28, never traces', () => {
  const f12 = seed(12);
  const tab = (f, mode, view = 'list', row = null) => rfTabFor({ f, mode, view, row });
  assert.equal(tab(f12, 'po', 'documents'), 'documents');
  assert.equal(tab(f12, 'dev', 'history'), 'documents');
  assert.equal(tab(f12, 'po', 'list', 'BR-12-1'), 'stakeholder');
  assert.equal(tab(seed(10), 'po', 'list', 'SWR-10-1'), 'software');
  assert.equal(tab(seed(9), 'po', 'list', 'T-9-1'), 'plan');
  assert.equal(tab(seed(15), 'po'), 'need');
  assert.equal(tab(f12, 'po'), 'stakeholder');
  assert.equal(tab(seed(9), 'dev'), 'plan');
  assert.equal(tab(f12, 'dev'), 'software');
  assert.equal(tab(null, 'po'), null);
  for (const f of seedFeatures()) for (const mode of ['po', 'dev']) assert.notEqual(tab(f, mode), 'traces');
});

/** The proposal the chat card would carry for feature 9 at Software, edited and added to. */
function proposal(over = {}) {
  const f = { ...seed(9), stage: 'software' };
  const raw = { feature: 9, summary: 'Cover the 404', changes: [
    { op: 'edit_requirement', id: 'SWR-9-1', set: { statement: 'The API shall return the version of a known environment.' } },
    { op: 'add_requirement', level: 'software', statement: 'The API shall log an unknown environment identifier.', rationale: 'Support.', difficulty: 'Low', risk: 'Low', method: 'Test', criterion: 'A log line.', derivesFrom: ['STR-9-1'] }] };
  const card = previewProposal(f, validateProposal(f, raw));
  return { f, p: { feature: 9, cardId: 'card_1', summary: card.summary, changes: card.changes, ...over } };
}

test('T-Q3 proposalApplies: true as is; each refusal changes one thing', () => {
  const { f, p } = proposal();
  assert.equal(proposalApplies(f, p), true);
  const moved = structuredClone(f);
  req(moved, 'SWR-9-1').statement = 'Somebody else wrote this.';
  assert.deepEqual(staleIds(moved, p.changes, p.changes.map((c) => c.before || null)), ['SWR-9-1']);
  assert.equal(proposalApplies(moved, p), false, 'the edited field changed');
  const taken = structuredClone(f);
  taken.seq = { ...taken.seq, software: (taken.seq?.software || 0) + 1 };
  assert.equal(proposalApplies(taken, p), false, 'an added id was taken');
  assert.equal(proposalApplies({ ...f, n: 99 }, p), false, 'another feature');
  assert.equal(proposalApplies(f, { ...p, feature: 99 }), false);
  assert.equal(proposalApplies({ ...f, stage: 'done' }, p), false, 'a done feature');
  assert.equal(proposalApplies(f, { ...p, summary: undefined }), false, 'no summary');
  const edit = { ...p, changes: p.changes.filter((c) => c.op === 'edit_requirement') };
  assert.equal(proposalApplies(f, edit), true, 'an edit-only proposal applies');
  assert.equal(proposalApplies({ ...f, stage: 'done' }, edit), false, 'a done feature (edit only)');
  assert.equal(proposalApplies(f, { ...edit, summary: undefined }), false, 'no summary (edit only)');
  assert.equal(proposalApplies(null, p), false);
});

test('T-Q4 proposedRows: adds at their level, tasks, edits with and without statement, no need', () => {
  const f = { ...seed(9), stage: 'plan' };
  const rows = proposedRows(f, { changes: [
    { op: 'add_requirement', id: 'SWR-9-3', level: 'software', statement: 'S' }, { op: 'add_task', id: 'T-9-2', title: 'T' },
    { op: 'edit_requirement', id: 'SWR-9-1', set: { statement: 'New' }, before: { statement: 'Old' } },
    { op: 'edit_requirement', id: 'SWR-9-2', set: { rationale: 'x' }, before: { rationale: '' } },
    { op: 'edit_need', set: { need: 'n' }, before: { need: 'm' } }] });
  assert.deepEqual(rows.added.software, [{ id: 'SWR-9-3', statement: 'S', level: 'software' }]);
  assert.deepEqual(rows.added.tasks, [{ id: 'T-9-2', title: 'T' }]);
  assert.deepEqual([rows.changed['SWR-9-1'].text, rows.changed['SWR-9-1'].before], ['New', 'Old']);
  assert.equal(rows.changed['SWR-9-2'].text, null);
  assert.deepEqual(Object.keys(rows.changed), ['SWR-9-1', 'SWR-9-2']);
});

test('T-B1 columnsOf: nine columns in stage order, newest first, mine by mode, unknown stage in the last', () => {
  const cols = columnsOf(seedFeatures(), 'po');
  assert.deepEqual(cols.map((c) => c.key), STAGES.map((x) => x.key));
  assert.deepEqual(cols[0].features.map((f) => f.n), [15, 14]);
  for (const c of cols) assert.ok(c.features.every((f) => f.stage === c.key));
  assert.equal(cols.flatMap((c) => c.features).length, seedFeatures().length);
  const mineOf = (mode) => columnsOf([], mode).filter((c) => c.mine).map((c) => c.key);
  assert.deepEqual(mineOf('po'), ['need', 'stakeholder', 'validate']);
  assert.deepEqual(mineOf('dev'), ['ready', 'software', 'plan', 'build', 'verify']);
  assert.equal(cols[2].short, 'Ready');
  assert.equal(cols[2].label, 'Ready for development');
  assert.deepEqual(columnsOf([seed(15, { stage: 'archived' })], 'po')[8].features.map((f) => f.n), [15]);
  const none = columnsOf(null, 'po');
  assert.equal(none.length, 9);
  assert.ok(none.every((c) => c.features.length === 0));
});

test('T-B2 cardChip: each rule wins over the one below it', () => {
  const build = (tasks, over = {}) => ({ ...seed(8), tasks, ...over });
  const t0 = seed(8).tasks;
  const k = summarize(seed(12)).toFix;
  assert.ok(k > 0);
  assert.deepEqual(cardChip({ ...seed(12), reopened: true }, 'po'), { text: 'Reopened', tone: 'warn' });
  assert.deepEqual(cardChip(seed(12), 'po'), { text: `${k} to fix`, tone: 'warn' });
  const failing = new Set(seed(12).requirements.filter((r) => summarize({ ...seed(12), requirements: [r] }).toFix > 0).map((r) => r.id));
  const both = { ...seed(12), requirements: seed(12).requirements.map((r) => (failing.has(r.id) ? r : { ...r, suspect: true })) };
  assert.ok(summarize(both).suspect > 0 && summarize(both).toFix === k);
  assert.deepEqual(cardChip(both, 'po'), { text: `${k} to fix`, tone: 'warn' });
  const suspect = seed(5, { requirements: seed(5).requirements.map((r, i) => (i === 0 ? { ...r, suspect: true } : r)) });
  assert.equal(summarize(suspect).toFix, 0);
  assert.ok(summarize(suspect).suspect > 0);
  assert.deepEqual(cardChip(suspect, 'po'), { text: `${summarize(suspect).suspect} suspect`, tone: 'warn' });
  assert.deepEqual(cardChip(seed(5), 'po'), { text: 'Accepted', tone: 'ok' });
  assert.equal(cardChip(seed(15), 'po'), null);
  const waiting = build([{ ...t0[0], run: { runId: 'r', status: 'running' }, live: { waiting: true } }, t0[1]]);
  assert.deepEqual(cardChip(waiting, 'dev'), { text: 'Waiting for you', tone: 'warn' });
  assert.deepEqual(cardChip(waiting, 'po'), { text: '0 of 2 done', tone: '' });
  const failed = build([{ ...t0[0], run: { runId: 'r', status: 'error' } }, t0[1]]);
  assert.deepEqual(cardChip(failed, 'dev'), { text: 'Failed', tone: 'warn' });
  assert.deepEqual(cardChip(failed, 'po'), { text: 'Did not finish', tone: 'warn' });
  assert.deepEqual(cardChip(build([{ ...t0[0], run: { runId: 'r', status: 'paused' } }, t0[1]]), 'dev'), { text: 'Paused', tone: 'warn' });
  assert.deepEqual(cardChip(build(t0), 'dev'), { text: '0 of 2 done', tone: '' });
  const done = { how: 'hand', by: 'I', at: 'x' };
  assert.deepEqual(cardChip(build(t0.map((t) => ({ ...t, done }))), 'dev'), { text: '2 of 2 done', tone: 'ok' });
});

test('T-B12 the layout is read at mount without showing in context()', () => {
  for (const initial of [{ 'worca.refinery.layout': 'bogus' }, {}, { 'worca.refinery.layout': 'list' }]) {
    assert.equal(Object.keys(mount(initial).context()).length, 5);
    assert.ok(!('rfLayout' in mount(initial).context()));
  }
});
