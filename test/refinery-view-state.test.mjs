// The Refinery view's state without a DOM (ui/public/refinery/view.mjs with host null) and its pure derivations
// (ui/public/refinery/derive.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mountRefineryView, staleFields } from '../ui/public/refinery/view.mjs';
import { gapsDrawn, cardChip, columnsOf, developerSummary, gapsOf, gateSummary, groupFeatures, historyDays, isGap, missingRows, needsYou, nextStep, placeOf, proposalApplies, proposedRows, readOnlyNote, rfTabFor, staleIds, statusChips, trackSteps, treeChip, treeOrder, resultChip, treeRows, nestRows, markOf, vagueSpans } from '../ui/public/refinery/derive.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { renderDocument } from '../src/shared/refinery/documents.mjs';
import { createHash } from 'node:crypto';
import { cardChips } from '../src/shared/refinery/progress.mjs';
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

test('T-C3 nothing below: no chip before Software, "Nothing derives" from Software on; business never', () => {
  const early = seed(12);
  assert.deepEqual(isGap(early, req(early, 'STR-12-1')), []);
  const f = seed(10);
  assert.deepEqual(isGap(f, req(f, 'STR-10-3')), ['Nothing derives']);
  assert.deepEqual(isGap(f, req(f, 'BR-10-1')), []);
  const sys = { ...req(f, 'STR-10-1'), id: 'SYR-10-1', level: 'system', derivesFrom: ['STR-10-1'] };
  assert.deepEqual(isGap({ ...early, requirements: [...early.requirements, { ...sys, id: 'SYR-12-1', derivesFrom: ['STR-12-1'] }] }, { ...sys, id: 'SYR-12-1', derivesFrom: ['STR-12-1'] }), ['Nothing derives']);
});

test('T-C4 nothing above: "Derives from nothing" only when the trace check fails', () => {
  const f = seed(12);
  const r = { ...req(f, 'STR-12-1'), derivesFrom: [] };
  const lone = { ...f, requirements: f.requirements.map((x) => (x.id === r.id ? r : x)) };
  assert.deepEqual(isGap(lone, r), ['Derives from nothing']);
});

test('T-C5 "No task" from Plan on', () => {
  const f = seed(9);
  f.tasks = [];
  assert.deepEqual(isGap(f, req(f, 'SWR-9-1')), ['No task']);
  const g = seed(9);
  assert.deepEqual(isGap(g, req(g, 'SWR-9-1')), []);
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
  assert.equal(gateSummary(seed(7), 'dev').text, '0 of 1 verified');
  assert.equal(gateSummary(seed(6), 'po').text, '0 of 1 accepted');
  assert.equal(gateSummary(seed(6), 'dev').text, 'Waiting for the PO: accept feature.');
  const done = gateSummary(seed(5), 'po');
  assert.deepEqual([done.accepted, done.text], [true, '']);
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
  assert.deepEqual(rows.added.software, [{ index: 0, id: 'SWR-9-3', level: 'software', parents: [], statement: 'S' }]);
  assert.deepEqual(rows.added.tasks, [{ index: 1, id: 'T-9-2', parents: [], title: 'T' }]);
  const kept = proposedRows(f, { changes: [{ op: 'add_requirement', id: 'SWR-9-4', level: 'software', statement: 'S', derivesFrom: ['STR-9-1'], resolved: { derivesFrom: ['BR-9-1'] } },
    { op: 'add_task', id: 'T-9-3', title: 'T', satisfies: ['SWR-9-1'] }] });
  assert.deepEqual(kept.added.software[0].parents, ['BR-9-1'], 'resolved wins');
  assert.deepEqual(kept.added.tasks[0].parents, ['SWR-9-1']);
  assert.deepEqual([rows.changed['SWR-9-1'].text, rows.changed['SWR-9-1'].before], ['New', 'Old']);
  assert.equal(rows.changed['SWR-9-2'].text, null);
  assert.deepEqual(Object.keys(rows.changed), ['SWR-9-1', 'SWR-9-2']);
  assert.deepEqual([rows.changed['SWR-9-1'].index, rows.changed['SWR-9-2'].index], [2, 3]);
  const withRef = proposedRows(f, { changes: [{ op: 'add_requirement', ref: 'a', id: 'SWR-9-3', level: 'software', statement: 'S' }, { op: 'remove_requirement', id: 'SWR-9-2', before: { statement: 'Old' } }, { op: 'answer_question', id: 'Q-9-1', text: 'x' }] });
  assert.equal(withRef.added.software[0].ref, 'a');
  assert.deepEqual(withRef.removed, { 'SWR-9-2': { index: 1, statement: 'Old' } });
  assert.deepEqual(proposedRows(f, { changes: [{ op: 'edit_need', set: {} }, { op: 'record_result', id: 'SWR-9-1', outcome: 'passed', evidence: 'Read.', mode: 'dev' }] }).results, { 'SWR-9-1': { index: 1, outcome: 'passed', evidence: 'Read.' } });
});

test('S-proposed-result: the tree row of a proposed result is proposed, its chip is Proposed, and Needs you keeps it', () => {
  const f = seed(7);
  const proposal = { feature: 7, cardId: 'c', summary: 's', changes: [{ op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: 'Read.', mode: 'dev' }] };
  for (const needsOnly of [false, true]) {
    const row = treeRows(f, { mode: 'dev', needsOnly, proposal }).find((r) => r.id === 'SWR-7-1');
    assert.equal(row.proposed, true, String(needsOnly));
    assert.deepEqual(row.chip, { text: 'Proposed', tone: 'blue' });
  }
  assert.equal(treeRows(f, { mode: 'dev' }).find((r) => r.id === 'SWR-7-1').proposed, undefined, 'without the proposal it is not');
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

const rowsOf = (f, mode, o = {}) => treeRows(f, { mode, ...o });
const ids = (rows) => rows.filter((r) => r.kind === 'node').map((r) => r.id);
const chipOf = (rows, id) => rows.find((r) => r.id === id)?.chip?.text;

test('S-tree-order: roots, children, two parents, numbers, tasks', () => {
  const rows = rowsOf(seed(10), 'dev');
  assert.deepEqual(rows.map((r) => [r.id, r.depth]), [['BR-10-1', 0], ['STR-10-1', 1], ['SWR-10-1', 2], ['SWR-10-2', 2], ['STR-10-2', 1], ['SWR-10-1', 2], ['STR-10-3', 1]]);
  const keys = rows.filter((r) => r.id === 'SWR-10-1').map((r) => r.key);
  assert.deepEqual(keys, ['/BR-10-1/STR-10-1/SWR-10-1', '/BR-10-1/STR-10-2/SWR-10-1'], 'S-tree-two-parents');
  assert.deepEqual(rowsOf(seed(9), 'dev').filter((r) => r.id.startsWith('T-')).map((r) => r.id), ['T-9-1']);
  assert.deepEqual(ids(rowsOf(seed(8), 'dev')).slice(-4), ['SWR-8-1', 'T-8-1', 'SWR-8-2', 'T-8-2']);
  const f = seed(9);
  const swr = (id) => ({ ...req(f, 'SWR-9-1'), id, derivesFrom: ['STR-9-1'] });
  const many = { ...f, requirements: [...f.requirements, swr('SWR-9-10'), swr('SWR-9-3')] };
  assert.deepEqual(ids(rowsOf(many, 'dev')).filter((i) => i.startsWith('SWR')), ['SWR-9-1', 'SWR-9-2', 'SWR-9-3', 'SWR-9-10']);
  assert.deepEqual(treeOrder(seed(10), 'dev'), ['BR-10-1', 'STR-10-1', 'SWR-10-1', 'SWR-10-2', 'STR-10-2', 'STR-10-3']);
});

test('S-tree-no-business and S-tree-unlinked', () => {
  const f = seed(12);
  const none = { ...f, requirements: f.requirements.filter((r) => r.level !== 'business').map((r) => ({ ...r, derivesFrom: [] })) };
  for (const mode of ['po', 'dev']) {
    const rows = rowsOf(none, mode);
    assert.ok(rows.every((r) => r.kind === 'node' && r.depth === 0), mode);
    assert.equal(rows.length, 3);
  }
  const g = seed(9);
  const lone = { ...g, requirements: g.requirements.map((r) => (r.id.startsWith('SWR') ? { ...r, derivesFrom: ['STR-9-9'] } : r)), tasks: [...g.tasks, { ...g.tasks[0], id: 'T-9-2', satisfies: ['SWR-9-9'] }] };
  const rows = rowsOf(lone, 'dev');
  const at = rows.findIndex((r) => r.kind === 'group');
  assert.ok(at > 0 && rows[at].text === 'Not linked to anything above');
  assert.deepEqual(ids(rows.slice(at)), ['SWR-9-1', 'T-9-1', 'SWR-9-2', 'T-9-2']);
  assert.ok(ids(rows.slice(0, at)).includes('STR-9-1'));
  const dropped = { ...lone, requirements: lone.requirements.map((r) => (r.id === 'STR-9-1' ? { ...r, status: 'dropped' } : r)) };
  assert.ok(!ids(rowsOf(dropped, 'dev')).includes('STR-9-1'), 'dropped rows are never drawn');
  assert.ok(!rowsOf(seed(10), 'dev').some((r) => r.kind === 'group'));
  const po = rowsOf({ ...lone, requirements: [...lone.requirements, { ...req(g, 'STR-9-1'), id: 'STR-9-7', derivesFrom: ['BR-9-9'] }] }, 'po');
  assert.deepEqual(ids(po.slice(po.findIndex((r) => r.kind === 'group'))), ['STR-9-7'], 'PO levels only under the heading');
});

test('S-tree-cycle: two requirements deriving from each other end the walk, each drawn once', () => {
  const f = seed(10);
  const loop = { ...f, requirements: [...f.requirements, { ...req(f, 'SWR-10-2'), id: 'SWR-10-8', derivesFrom: ['SWR-10-9'] }, { ...req(f, 'SWR-10-2'), id: 'SWR-10-9', derivesFrom: ['SWR-10-8'] }] };
  const rows = rowsOf(loop, 'dev');
  assert.equal(rows.filter((r) => r.id === 'SWR-10-8').length, 1);
  assert.equal(rows.filter((r) => r.id === 'SWR-10-9').length, 1);
  assert.ok(rows.findIndex((r) => r.kind === 'group') < rows.findIndex((r) => r.id === 'SWR-10-8'));
});

test('S-tree-fold: folding hides the branch at that path only', () => {
  const rows = rowsOf(seed(10), 'dev', { folded: new Set(['/BR-10-1/STR-10-1']) });
  assert.deepEqual(ids(rows), ['BR-10-1', 'STR-10-1', 'STR-10-2', 'SWR-10-1', 'STR-10-3']);
  const row = rows.find((r) => r.id === 'STR-10-1');
  assert.deepEqual([row.hasKids, row.open], [true, false]);
  assert.equal(rows.find((r) => r.id === 'STR-10-2').open, true);
  assert.equal(rows.find((r) => r.id === 'STR-10-3').hasKids, false);
});

test('S-tree-chips: gaps, state, unsaved, tasks', () => {
  const rows = rowsOf(seed(10), 'dev', { hasDraft: (id) => id === 'SWR-10-2' });
  assert.equal(chipOf(rows, 'STR-10-3'), 'Nothing derives');
  assert.equal(chipOf(rows, 'BR-10-1'), 'Agreed');
  assert.equal(rows.find((r) => r.id === 'SWR-10-2').unsaved, true);
  assert.equal(chipOf(rowsOf(seed(9), 'dev'), 'SWR-9-2'), 'No task');
  const f = seed(12);
  const lone = { ...f, requirements: f.requirements.map((r) => (r.id === 'STR-12-1' ? { ...r, derivesFrom: [] } : r)) };
  assert.equal(chipOf(rowsOf(lone, 'po'), 'STR-12-1'), 'Derives from nothing');
  const g = seed(9);
  const task = (over) => ({ ...g, tasks: [{ ...g.tasks[0], ...over }] });
  assert.equal(chipOf(rowsOf(task({ suspect: true }), 'dev'), 'T-9-1'), 'Suspect');
  const b = seed(8);
  const wait = { ...b, tasks: [{ ...b.tasks[0], run: { runId: 'r', status: 'running' }, live: { waiting: true } }, b.tasks[1]] };
  assert.equal(chipOf(rowsOf(wait, 'dev'), 'T-8-1'), 'Waiting for you');
  assert.equal(chipOf(rowsOf(wait, 'po', { unfolded: new Set(['/BR-8-1/STR-8-1/developer']) }), 'T-8-1'), 'Being built');
  const early = { ...seed(10), stage: 'software', tasks: [{ ...g.tasks[0], id: 'T-10-1', satisfies: ['SWR-10-1'] }] };
  assert.equal(chipOf(rowsOf(early, 'dev'), 'T-10-1'), undefined, 'no chip on a task before Plan');
  assert.equal(treeChip(early, early.tasks[0], 'dev'), null);
});

test('S-tree-proposed: additions under proposed parents, changes with the proposed text', () => {
  const f = { ...seed(9), stage: 'software' };
  const p = { changes: [
    { op: 'add_requirement', id: 'BR-9-2', level: 'business', statement: 'New business' },
    { op: 'add_requirement', id: 'STR-9-5', level: 'stakeholder', statement: 'A', derivesFrom: ['BR-9-2'] },
    { op: 'add_requirement', id: 'STR-9-6', level: 'stakeholder', statement: 'B', resolved: { derivesFrom: ['BR-9-2'] } },
    { op: 'add_task', id: 'T-9-7', title: 'Task', satisfies: ['SWR-9-1'] },
    { op: 'edit_requirement', id: 'SWR-9-1', set: { statement: 'Changed text' }, before: { statement: 'x' } }] };
  const rows = rowsOf(f, 'dev', { proposal: p });
  const br = rows.findIndex((r) => r.id === 'BR-9-2');
  assert.deepEqual(rows.slice(br, br + 3).map((r) => [r.id, r.depth, r.proposed, r.chip.text]), [['BR-9-2', 0, true, 'Proposed'], ['STR-9-5', 1, true, 'Proposed'], ['STR-9-6', 1, true, 'Proposed']]);
  const task = rows.find((r) => r.id === 'T-9-7');
  assert.deepEqual([task.proposed, task.depth > rows.find((r) => r.id === 'SWR-9-1').depth], [true, true]);
  const edited = rows.find((r) => r.id === 'SWR-9-1');
  assert.deepEqual([edited.text, edited.chip.text, edited.proposed], ['Changed text', 'Proposed', true]);
  assert.ok(treeOrder(f, 'dev', p).includes('STR-9-6'));
});

test('S-poline: the PO line by stage, once-counted summary, unfolding', () => {
  const line = (f, o = {}) => rowsOf(f, 'po', o).find((r) => r.kind === 'fold');
  assert.equal(line(seed(12)), undefined, 'no line before ready');
  assert.equal(line(seed(11)).text, 'Developer: nothing yet');
  assert.match(line(seed(10)).text, /being written$/);
  const nine = seed(9);
  const noTasks = { ...nine, tasks: [] };
  assert.match(line(noTasks).text, /tasks being written$/);
  const eight = line(seed(8));
  assert.deepEqual([eight.text, eight.done, eight.total], ['Developer: 2 software requirements · 0 of 2 tasks done', 0, 2]);
  assert.match(line(nine).text, /^Developer: 2 software requirements · 0 of 1 tasks done$/);
  const one = seed(10, { stage: 'software' });
  assert.match(line({ ...one, requirements: one.requirements.filter((r) => r.id !== 'SWR-10-2') }).text, /^Developer: 1 software requirement · being written$/);
  assert.ok(!ids(rowsOf(seed(8), 'po')).includes('SWR-8-1'));
  const open = rowsOf(seed(8), 'po', { unfolded: new Set(['/BR-8-1/STR-8-1/developer']) });
  const fold = open.findIndex((r) => r.kind === 'fold');
  assert.deepEqual(open.slice(fold + 1).map((r) => [r.id, r.depth, r.chip?.text]), [['SWR-8-1', 3, 'Agreed'], ['T-8-1', 4, 'To do'], ['SWR-8-2', 3, 'Agreed'], ['T-8-2', 4, 'To do']]);
  assert.equal(open[fold].open, true);
});

test('S-devsummary-once: counted once through two system requirements and a two-requirement task', () => {
  const f = seed(8);
  const sw = req(f, 'SWR-8-1');
  const g = { ...f, requirements: [...f.requirements, { ...sw, id: 'SYR-8-1', level: 'system', derivesFrom: ['STR-8-1'] }, { ...sw, id: 'SYR-8-2', level: 'system', derivesFrom: ['STR-8-1'] }]
    .map((r) => (r.id === 'SWR-8-1' ? { ...r, derivesFrom: ['SYR-8-1', 'SYR-8-2'] } : r)), tasks: [{ ...f.tasks[0], satisfies: ['SWR-8-1', 'SWR-8-2'] }] };
  assert.deepEqual(developerSummary(g, 'STR-8-1'), { system: 2, software: 2, tasks: 1, done: 0 });
});

test('S-needs: each stage keeps what needs the mode and its ancestors', () => {
  const needs = (f, mode) => ids(rowsOf(f, mode, { needsOnly: true }));
  assert.deepEqual(needs(seed(10), 'dev'), ['BR-10-1', 'STR-10-1', 'SWR-10-2', 'STR-10-3']);
  assert.deepEqual(needs(seed(9), 'dev'), ['BR-9-1', 'STR-9-1', 'SWR-9-2']);
  const nine = seed(9);
  assert.ok(needs({ ...nine, tasks: [{ ...nine.tasks[0], suspect: true }] }, 'dev').includes('T-9-1'));
  assert.ok(needs({ ...nine, tasks: [{ ...nine.tasks[0], satisfies: [] }] }, 'dev').includes('T-9-1'));
  const b = seed(8);
  const run = (status, extra = {}) => ({ ...b, tasks: [{ ...b.tasks[0], run: { runId: 'r', status }, ...extra }, b.tasks[1]] });
  for (const status of ['error', 'stopped', 'paused', 'interrupted']) assert.ok(needs(run(status), 'dev').includes('T-8-1'), status);
  assert.ok(needs(run('running', { live: { waiting: true } }), 'dev').includes('T-8-1'));
  assert.ok(!needs(run('running'), 'dev').includes('T-8-1'));
  assert.deepEqual(needs(b, 'dev'), []);
  assert.deepEqual(needs(seed(12), 'po'), ['BR-12-1', 'STR-12-3']);
  assert.equal(needsYou(seed(10), req(seed(10), 'SWR-10-2'), 'po'), false, 'a developer row never needs the PO');
  assert.equal(needsYou(seed(10), { proposed: true }, 'po'), true);
});

test('S-placeof: the keys above a row and the PO line', () => {
  assert.deepEqual(placeOf(seed(10), 'dev', 'SWR-10-1'), { keys: ['/BR-10-1', '/BR-10-1/STR-10-1'], poLine: null });
  assert.deepEqual(placeOf(seed(8), 'po', 'T-8-1'), { keys: ['/BR-8-1', '/BR-8-1/STR-8-1', '/BR-8-1/STR-8-1/developer/SWR-8-1'], poLine: '/BR-8-1/STR-8-1/developer' });
  assert.equal(placeOf(seed(10), 'dev', 'SWR-0-0'), null);
});

test('S-next: every case of the next-step line', () => {
  const n = (f, mode) => nextStep(f, mode);
  assert.deepEqual(n(seed(5), 'po'), { tone: 'green', kicker: 'Done', text: 'Accepted.', goTo: null });
  assert.deepEqual([n(seed(7), 'po').kicker, n(seed(6), 'dev').kicker], ['With the developer', 'With the PO']);
  assert.deepEqual(n(seed(10), 'po'), { tone: 'blue', kicker: 'With the developer', text: gateSummary(seed(10), 'po').text, goTo: null });
  assert.equal(n(seed(12), 'dev').kicker, 'With the PO');
  const five = n(seed(10), 'dev');
  assert.deepEqual(five, { tone: 'amber', kicker: 'Next step', text: '1 requirement to fix and 1 gap to close before you can agree software requirements.', goTo: 'SWR-10-2' });
  assert.equal(n(seed(9), 'dev').text, '1 gap to close before you can create tasks.');
  assert.equal(n(seed(9), 'dev').goTo, 'SWR-9-2');
  const orphan = { ...seed(10), requirements: seed(10).requirements.map((r) => (r.id === 'SWR-10-2' ? { ...r, derivesFrom: [] } : r)) };
  assert.equal(n(orphan, 'dev').text, '2 gaps to close before you can agree software requirements.', 'a row that fails and derives from nothing is counted once, as a gap');
  assert.equal(n(orphan, 'dev').goTo, 'STR-10-3');
  const f10 = seed(10);
  const onlyGap = { ...f10, requirements: f10.requirements.map((r) => (r.id === 'SWR-10-2' ? { ...req(f10, 'SWR-10-1'), id: 'SWR-10-2', derivesFrom: ['STR-10-1'] } : r)) };
  assert.match(n(onlyGap, 'dev').text, /^1 gap to close before/);
  const syr = { ...req(f10, 'SWR-10-1'), id: 'SYR-10-1', level: 'system', derivesFrom: ['STR-10-1'] };
  const treeFirst = { ...onlyGap, requirements: [...onlyGap.requirements, syr] };
  assert.equal(n(treeFirst, 'dev').goTo, 'SYR-10-1', 'the button goes to the first gap in tree order, not level order');
  const lone = { ...seed(12), requirements: seed(12).requirements.map((r) => (r.id === 'STR-12-3' ? { ...r, statement: 'The system shall notify the owner.', rationale: 'Because.', source: 'Owner', type: 'Functional', owner: 'Maria', priority: 'High', acceptance: 'A notification arrives.' } : { ...r, statement: 'The system shall notify the owner.', rationale: 'Because.', source: 'Owner', type: 'Functional', owner: 'Maria', priority: 'High', acceptance: 'A notification arrives.' })) };
  const suspect = { ...lone, requirements: lone.requirements.map((r) => (r.id === 'STR-12-2' ? { ...r, suspect: true } : r)) };
  assert.deepEqual([n(suspect, 'po').text.startsWith('Not yet: Every suspect requirement is confirmed.'), n(suspect, 'po').goTo], [true, 'STR-12-2']);
  const clear = n({ ...lone, stage: 'ready' }, 'dev');
  assert.equal(clear.kicker, 'Next step');
  const ready = nextStep(seed(11), 'dev');
  assert.deepEqual([ready.tone, ready.text], ['green', 'Every check passes. Pick up.']);
  const sw = { ...seed(10), requirements: seed(10).requirements.filter((r) => r.id !== 'STR-10-3') };
  const swFixed = { ...sw, requirements: sw.requirements.map((r) => (r.id === 'SWR-10-2' ? { ...r, ...req(sw, 'SWR-10-1'), id: 'SWR-10-2', derivesFrom: ['STR-10-1'] } : r)) };
  assert.equal(nextStep(swFixed, 'dev').text, 'Every check passes. Agree software requirements.');
});

test('S-next-build: failed, waits, built, todo, done, none', () => {
  const b = seed(8);
  const [t1, t2] = b.tasks;
  const withTasks = (tasks, over = {}) => nextStep({ ...b, tasks, ...over }, 'dev');
  const run = (t, status, extra = {}) => ({ ...t, run: { runId: 'r', status }, ...extra });
  assert.deepEqual(withTasks([run(t1, 'error'), t2]), { tone: 'red', kicker: 'Next step', text: 'T-8-1 failed. Start it again or mark it done by hand.', goTo: 'T-8-1' });
  assert.equal(withTasks([run(t1, 'stopped'), t2]).tone, 'red');
  assert.deepEqual(withTasks([run(t1, 'paused'), t2]).text, 'T-8-1 waits for you.');
  assert.equal(withTasks([run(t1, 'running', { live: { waiting: true } }), t2]).tone, 'amber');
  assert.deepEqual([withTasks([run(t1, 'running'), t2]).tone, withTasks([run(t1, 'running'), t2]).text], ['blue', 'T-8-1 is being built.']);
  assert.deepEqual(withTasks(b.tasks), { tone: 'amber', kicker: 'Next step', text: 'Pick the project.', goTo: null });
  const project = { key: 'p', name: 'P' };
  assert.deepEqual(withTasks(b.tasks, { project }), { tone: 'amber', kicker: 'Next step', text: 'Start T-8-1.', goTo: 'T-8-1' });
  const auto = withTasks(b.tasks, { project, auto: true });
  assert.deepEqual([auto.tone, auto.goTo], ['blue', null]);
  assert.match(auto.text, /^T-8-1 starts as soon/);
  const done = { how: 'hand', by: 'I', at: '2026-12-01' };
  assert.deepEqual(withTasks(b.tasks.map((t) => ({ ...t, done }))), { tone: 'green', kicker: 'Next step', text: 'Every task is done. Press Work is done.', goTo: null });
  const none = withTasks([]);
  assert.deepEqual([none.tone, none.text.startsWith('Not yet: Every task is done. There is no task.')], ['amber', true]);
  assert.equal(withTasks([{ ...t1, done, suspect: true }, { ...t2, done }]).text.startsWith('Not yet:'), true, 'a task to confirm is not done');
});

test('S-missing: rows that fail, checks that name none, nothing for the other mode', () => {
  assert.deepEqual(missingRows(seed(10), 'dev'), [{ id: 'SWR-10-2', text: 'SWR-10-2 fails Verifiable.' },
    { id: null, text: 'Complete: every stakeholder requirement is derived. Nothing derives from: STR-10-3.' }]);
  assert.deepEqual(missingRows(seed(10), 'po'), []);
  const f = seed(10);
  const bad = { ...f, requirements: f.requirements.map((r) => (r.id === 'SWR-10-1' ? { ...r, statement: 'It shall be fast.', criterion: '' } : r)) };
  const line = missingRows(bad, 'dev').find((m) => m.id === 'SWR-10-1').text;
  assert.equal(line, 'SWR-10-1 fails Unambiguous and Verifiable.');
  const worse = { ...f, requirements: f.requirements.map((r) => (r.id === 'SWR-10-1' ? { ...r, statement: 'fast', criterion: '', rationale: '' } : r)) };
  assert.equal(missingRows(worse, 'dev').find((m) => m.id === 'SWR-10-1').text, 'SWR-10-1 fails Necessary, Unambiguous, Complete and Verifiable.');
  assert.deepEqual(missingRows(seed(15), 'po').map((m) => m.id), [null]);
});

test('S-readonly-note: the notes of a level and of the tasks', () => {
  assert.equal(readOnlyNote(seed(12), 'po', 'stakeholder'), null);
  assert.equal(readOnlyNote(seed(11), 'dev', 'business'), 'read only: this belongs to the PO');
  assert.equal(readOnlyNote(seed(10), 'dev', 'stakeholder'), 'read only: this belongs to the PO');
  assert.equal(readOnlyNote(seed(8), 'po', 'stakeholder'), 'agreed · read only');
  assert.equal(readOnlyNote(seed(8), 'po', 'software'), 'read only: this belongs to the Developer');
  assert.equal(readOnlyNote(seed(8), 'dev', 'software'), 'agreed · read only');
  assert.equal(readOnlyNote(seed(12), 'po', 'software'), 'read only: this belongs to the Developer');
  assert.equal(readOnlyNote({ ...seed(10), stage: 'software' }, 'po', 'software'), 'read only: this belongs to the Developer');
  assert.equal(readOnlyNote(seed(10), 'dev', 'system'), null);
  assert.equal(readOnlyNote(seed(9), 'dev', 'tasks'), null);
  assert.equal(readOnlyNote(seed(9), 'po', 'tasks'), 'read only: this belongs to the Developer');
  assert.equal(readOnlyNote(seed(10), 'dev', 'tasks'), 'Tasks are written once the software requirements are agreed.');
  assert.equal(readOnlyNote(seed(8), 'dev', 'tasks'), null);
});

test('S-reopened-po: gaps and the next step leave out rows the PO tree does not draw', () => {
  const f = seed(9, { stage: 'stakeholder', reopened: { from: 'plan', who: 'po', why: 'x' } });
  f.requirements = [...f.requirements, { ...req(f, 'SWR-9-1'), id: 'SYR-9-1', level: 'system', derivesFrom: ['STR-9-1'] }, { ...req(f, 'SWR-9-1'), id: 'SWR-9-3', derivesFrom: ['STR-9-9'] }];
  assert.ok(gapsOf(f, 'po').some((g) => g.id === 'SYR-9-1' || g.id === 'SWR-9-3'), 'the raw gaps do hold them');
  assert.deepEqual(gapsDrawn(f, 'po').filter((g) => /^S[YW]R/.test(g.id)), []);
  f.requirements = f.requirements.filter((r) => r.id !== 'STR-9-1');
  const n = nextStep(f, 'po');
  assert.match(n.text, /At least one stakeholder requirement/);
  assert.doesNotMatch(n.text, /gap/);
  assert.ok(!['SYR-9-1', 'SWR-9-3'].includes(n.goTo));
});

const rec = (f, id, outcome, at = '2026-12-09T00:00:00.000Z', extra = {}) => {
  const r = req(f, id);
  r.result = { outcome, evidence: 'saw it', method: 'Test', version: 1, by: 'x', at, ...extra };
  return f;
};
const resChipOf = (f, id) => resultChip(f, req(f, id));

test('S-chip-1 the result chip: words, tones and where it shows', () => {
  const seven = seed(7);
  assert.deepEqual(resChipOf(seven, 'SWR-7-1'), { text: 'To verify', tone: 'grey' });
  assert.equal(resChipOf(seven, 'STR-7-1'), null, 'a stakeholder row before Validate, no result');
  assert.equal(resChipOf(seven, 'BR-7-1'), null);
  assert.deepEqual(resChipOf(rec(seed(7), 'SWR-7-1', 'passed'), 'SWR-7-1'), { text: 'Verified', tone: 'ok' });
  assert.deepEqual(resChipOf(rec(seed(7), 'SWR-7-1', 'failed'), 'SWR-7-1'), { text: 'Failed', tone: 'red' });
  assert.deepEqual(resChipOf(rec(seed(7), 'SWR-7-1', 'gap'), 'SWR-7-1'), { text: 'Gap', tone: 'warn' });
  const again = rec(seed(7), 'SWR-7-1', 'passed', '2026-11-01T00:00:00.000Z');
  assert.deepEqual(resChipOf(again, 'SWR-7-1'), { text: 'Check again', tone: 'warn' });
  const six = seed(6);
  assert.deepEqual(resChipOf(six, 'STR-6-1'), { text: 'To accept', tone: 'grey' });
  assert.deepEqual(resChipOf(rec(seed(6), 'STR-6-1', 'accepted', '2026-12-09T00:00:00.000Z'), 'STR-6-1'), { text: 'Accepted', tone: 'ok' });
  assert.deepEqual(resChipOf(rec(seed(6), 'STR-6-1', 'rejected'), 'STR-6-1'), { text: 'Not accepted', tone: 'red' });
  assert.equal(resChipOf(seed(9), 'SWR-9-1'), null, 'Plan');
  assert.equal(resChipOf(seed(8), 'SWR-8-1'), null, 'Build, no result');
  assert.equal(resChipOf(rec(seed(8), 'SWR-8-1', 'failed'), 'SWR-8-1').text, 'Failed');
  assert.equal(resChipOf(rec(seed(7), 'STR-7-1', 'accepted'), 'STR-7-1').text, 'Accepted', 'a stakeholder result shows before Validate');
});

test('S-chip-2 the tree chip: gap, then Suspect, then the result chip', () => {
  const f = seed(6);
  assert.equal(treeChip(f, req(f, 'SWR-6-1'), 'dev').text, 'Verified');
  req(f, 'SWR-6-1').suspect = true;
  assert.equal(treeChip(f, req(f, 'SWR-6-1'), 'dev').text, 'Suspect');
  assert.equal(statusChips(f, req(f, 'SWR-6-2'), true).map((c) => c.text).join('|'), 'Unsaved|Gap');
});

test('S-needs Needs you per mode and stage', () => {
  const seven = seed(7);
  assert.equal(needsYou(seven, req(seven, 'SWR-7-1'), 'dev'), true);
  assert.equal(needsYou(seven, req(seven, 'SWR-7-1'), 'po'), false);
  assert.equal(needsYou(rec(seed(7), 'SWR-7-1', 'passed'), req(rec(seed(7), 'SWR-7-1', 'passed'), 'SWR-7-1'), 'dev'), false);
  const failed = rec(seed(7), 'SWR-7-1', 'failed');
  assert.equal(needsYou(failed, req(failed, 'SWR-7-1'), 'dev'), true);
  assert.equal(needsYou(rec(seed(7), 'SWR-7-1', 'gap'), req(rec(seed(7), 'SWR-7-1', 'gap'), 'SWR-7-1'), 'dev'), false);
  const six = seed(6);
  assert.equal(needsYou(six, req(six, 'STR-6-1'), 'po'), true);
  assert.equal(needsYou(six, req(six, 'STR-6-1'), 'dev'), false);
  assert.equal(needsYou(six, req(six, 'SWR-6-1'), 'dev'), false);
  const rejected = rec(seed(6), 'STR-6-1', 'rejected', '2026-12-09T00:00:00.000Z');
  assert.equal(needsYou(rejected, req(rejected, 'STR-6-1'), 'po'), true);
});

test('S-next-verify every case of the Verify line', () => {
  const f = seed(7);
  assert.deepEqual(nextStep(f, 'dev'), { tone: 'amber', kicker: 'Next step', text: 'Check SWR-7-1. 0 of 1 verified.', goTo: 'SWR-7-1' });
  const failed = rec(seed(7), 'SWR-7-1', 'failed');
  assert.deepEqual(nextStep(failed, 'dev'), { tone: 'red', kicker: 'Next step', text: 'SWR-7-1 failed. Fix it in Build, record a gap or change the requirement.', goTo: 'SWR-7-1' });
  assert.deepEqual(nextStep(rec(seed(7), 'SWR-7-1', 'gap'), 'dev'), { tone: 'green', kicker: 'Next step', text: 'Every check passes. Verification done.', goTo: null });
});

test('S-next-verify names the first open row in tree order, a repeat check included', () => {
  const f = seed(7);
  const second = { ...req(f, 'SWR-7-1'), id: 'SWR-7-2' };
  f.requirements.push(second);
  const order = treeOrder(f, 'dev');
  const [early, late] = ['SWR-7-1', 'SWR-7-2'].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  f.requirements = [req(f, late), ...f.requirements.filter((r) => r.id !== late)];
  assert.equal(nextStep(f, 'dev').goTo, early);
  rec(f, early, 'passed');
  assert.equal(nextStep(f, 'dev').goTo, late);
  f.tasks[0].satisfies = ['SWR-7-1', 'SWR-7-2'];
  req(f, early).result.at = '2000-01-01T00:00:00.000Z';
  assert.equal(nextStep(f, 'dev').goTo, early, 'a task finished after the result asks again; it comes first in tree order');
});

test('S-next-validate every case of the Validate line', () => {
  const f = seed(6);
  assert.deepEqual(nextStep(f, 'po'), { tone: 'amber', kicker: 'Next step', text: 'Decide on STR-6-1. 0 of 1 accepted.', goTo: 'STR-6-1' });
  assert.deepEqual(nextStep(rec(seed(6), 'STR-6-1', 'rejected'), 'po'), { tone: 'red', kicker: 'Next step', text: 'STR-6-1 is not accepted. Send the feature back to the developer.', goTo: 'STR-6-1' });
  assert.deepEqual(nextStep(rec(seed(6), 'STR-6-1', 'accepted'), 'po'), { tone: 'green', kicker: 'Next step', text: 'Every check passes. Accept feature.', goTo: null });
});

test('S-devline the PO fold row ends with the verified count', () => {
  const rows = treeRows(seed(6), { mode: 'po', unfolded: new Set() });
  assert.match(rows.find((r) => r.kind === 'fold').text, / · 1 of 2 verified$/);
  assert.doesNotMatch(treeRows(seed(8), { mode: 'po' }).find((r) => r.kind === 'fold').text, /verified/);
});

test('S-card the board chip is the first warn chip, the list shows every chip', () => {
  assert.deepEqual(cardChip(seed(6), 'po'), { text: '1 gap', tone: 'warn' });
  assert.deepEqual(cardChips(seed(6), 'po').map((c) => c.text), ['0 of 1 accepted', '1 gap']);
});

const hash = (t) => createHash('sha256').update(t).digest('hex');
test('S-doc-1 a feature with no result renders exactly as before', () => {
  assert.equal(hash(renderDocument('SRS', seed(7))), 'a806c1d336e70ddcc2d5e67e9d6caf6c2569ba0c3e272bdadc61414df7da45c0');
  assert.equal(hash(renderDocument('StRS', seed(7))), '8dff339265e2455b401b7fa1d765f92cdeb78ae7a294490f8d95f6f235dd7935');
});

test('S-doc-2/3 results reach the SRS and the StRS', () => {
  const srs = renderDocument('SRS', seed(6));
  assert.match(srs, /\| Requirement \| Method \| Passes when \| Result \| Evidence \|/);
  assert.match(srs, /\| SWR-6-1 \|.*\| Verified \| Reran test-2 alone/);
  assert.match(srs, /\| Gap \| Gap: The log line is written/);
  const st = renderDocument('StRS', seed(5));
  assert.match(st, /\| Acceptance \| Accepted \|\n\| Accepted by \| Maria \(PO\), 2026-12-02 \|/);
  assert.doesNotMatch(renderDocument('StRS', seed(7)), /Accepted by/);
  const gap = rec(seed(6), 'STR-6-1', 'accepted', '2026-12-09T00:00:00.000Z', { gaps: ['SWR-6-2'], evidence: '' });
  assert.match(renderDocument('StRS', gap), /Accepted with the gap SWR-6-2/);
});

const flat = (nodes) => nodes.flatMap((n) => [n.row, ...flat(n.kids)]);
test('S-nest-order: a pre-order walk of nestRows gives treeRows back, each kid one level down', () => {
  const folds = [{}, { folded: new Set(['/BR-10-1']) }, { needsOnly: true }];
  for (let n = 5; n <= 15; n++) for (const mode of ['po', 'dev']) for (const o of folds) {
    const rows = rowsOf(seed(n), mode, o);
    const nested = nestRows(rows);
    assert.deepEqual(flat(nested).map((r) => r.key), rows.map((r) => r.key), `${n} ${mode}`);
    const check = (nodes) => nodes.forEach((x) => x.kids.forEach((k) => { assert.equal(k.row.depth, x.row.depth + 1); check([k]); }));
    check(nested);
  }
});

test('S-nest-shape: two parents, the developer line, the unlinked group', () => {
  const find = (nodes, key) => nodes.flatMap((n) => [n, ...find(n.kids, key)]).filter((n) => n.row.key === key);
  const dev = nestRows(rowsOf(seed(10), 'dev'));
  for (const parent of ['/BR-10-1/STR-10-1', '/BR-10-1/STR-10-2']) assert.deepEqual(find(dev, parent)[0].kids.map((k) => k.row.id), parent.endsWith('1') ? ['SWR-10-1', 'SWR-10-2'] : ['SWR-10-1']);
  const f = seed(8);
  const po = nestRows(rowsOf(f, 'po', { unfolded: new Set(['/BR-8-1/STR-8-1/developer']) }));
  const str = find(po, '/BR-8-1/STR-8-1')[0];
  const fold = str.kids.find((k) => k.row.kind === 'fold');
  assert.ok(fold && fold.kids.length > 0);
  const g = seed(9);
  const lone = { ...g, requirements: g.requirements.map((r) => (r.id.startsWith('SWR') ? { ...r, derivesFrom: ['STR-9-9'] } : r)), tasks: [...g.tasks, { ...g.tasks[0], id: 'T-9-2', satisfies: ['SWR-9-9'] }] };
  const rows = rowsOf(lone, 'dev');
  const tree = nestRows(rows);
  const at = tree.findIndex((n) => n.row.kind === 'group');
  assert.ok(at > 0);
  assert.equal(tree[at].kids.length, 0);
  assert.deepEqual(tree.slice(at + 1).map((n) => n.row.id), ['SWR-9-1', 'SWR-9-2', 'T-9-2'], 'the roots under the group are top-level');
  assert.deepEqual(tree[at + 1].kids.map((k) => k.row.id), ['T-9-1'], 'their own kids hang on them');
});

test('S-mark: the tone of a chip maps to a status dot', () => {
  const map = { warn: 'amber', ok: 'green', peach: 'peach', red: 'red', blue: 'blue', slate: 'grey', grey: 'grey-ring' };
  for (const [tone, dot] of Object.entries(map)) assert.equal(markOf({ text: 'x', tone }), dot, tone);
  assert.equal(markOf(null), 'todo');
  assert.equal(markOf({ text: 'x', tone: '' }), 'grey-ring');
  assert.equal(markOf({ text: 'x', tone: 'odd' }), 'grey-ring');
});
