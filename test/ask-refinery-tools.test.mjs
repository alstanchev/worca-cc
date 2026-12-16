// Chat's Refinery tools (src/core/ask/refinery-tools.mjs, refinery-deps.mjs).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { ASK_LIMITS } from '../src/core/ask/limits.mjs';
import { createAskTools } from '../src/core/ask/tools.mjs';
import { refineryToolFamily } from '../src/core/ask/refinery-tools.mjs';
import { defaultRefineryDeps } from '../src/core/ask/refinery-deps.mjs';
import { validateQuestion } from '../src/core/ask/question-card.mjs';
import { defaultSecurityDeps } from '../src/core/ask/security-deps.mjs';
import { mergeToolFamilies } from '../src/core/ask/mcp-stdio.mjs';
import { worcaHome } from '../src/core/projects.mjs';

useTempHome(after);
const prevFlags = process.env.WORCA_FLAGS;
beforeEach(() => { process.env.WORCA_FLAGS = 'refinery'; });
after(() => { if (prevFlags === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prevFlags; });

const NAMES = ['list_refinery_features', 'get_refinery_feature', 'check_refinery_requirement', 'propose_refinery_changes', 'ask_refinery_question'];
const make = (refinery) => createAskTools({ limits: ASK_LIMITS, redact: (s) => s, ...(refinery ? { refinery } : {}), toolFamilies: [refineryToolFamily] });
const mine = (tools) => tools.list().map((t) => t.name).filter((n) => n.includes('refinery'));
const real = (over = {}) => ({ ...defaultRefineryDeps({ env: {} }).refinery, ...over });
const BR = { op: 'add_requirement', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' };

test('exactly five tools: none passes a gate, reopens or removes; no bundle, no tools', () => {
  assert.deepEqual(mine(make(real())), NAMES);
  assert.deepEqual(mine(make(null)), []);
});

test('flag off in the tool process: nothing listed, and a handler refuses', async () => {
  assert.deepEqual(mine(make(real({ enabled: () => false }))), []);
  const family = refineryToolFamily({ deps: { refinery: real({ enabled: () => false }) }, SCHEMA: { obj: () => ({}), s: () => ({}), i: () => ({}) }, str: String, AskToolError: Error });
  for (const name of NAMES) await assert.rejects(async () => family.handlers[name]({}), /Refinery is off\./);
});

test('the readers: the board, one card with failing rows, gate, gaps and editable levels', async () => {
  const tools = make(real({ openCard: 10 }));
  const board = await tools.call('list_refinery_features', {});
  assert.deepEqual(board.features.find((f) => f.feature === 15), { feature: 15, title: 'Shorten the review wait', stage: 'Need', turn: 'PO',
    business: 0, stakeholder: 0, system: 0, software: 0, tasks: 0, toFix: 0, suspect: 0, work: { done: 0, check: 0, working: 0, held: 0, failed: 0, todo: 0 }, reopened: false });
  const out = await tools.call('get_refinery_feature', {});   // feature: the open card
  assert.equal(out.feature.n, 10);
  assert.deepEqual(out.requirements.find((r) => r.id === 'SWR-10-2').failing.map((c) => c.label), ['Verifiable']);
  assert.deepEqual([out.gate.key, out.gate.mode], ['agree-software', 'dev']);
  assert.ok(out.gate.open.length > 0);
  assert.deepEqual(out.gaps.underived, ['STR-10-3']);
  assert.deepEqual(out.editable, { po: [], dev: ['system', 'software'], tasks: false });
  assert.equal(out.reopened, null);
  assert.equal((await tools.call('get_refinery_feature', { feature: 9 })).feature.n, 9);
  assert.ok(out.tasks.every((t) => typeof t.editable === 'boolean'), 'every task says whether the developer may edit it');
  const build = await tools.call('get_refinery_feature', { feature: 8 });
  assert.deepEqual(build.tasks.map((t) => t.editable), [true, true], 'in Build a task with no run is editable');
  assert.equal(out.feature.project, null);
  const built = real();
  const boardNow = built.listFeatures();
  const eight = boardNow.find((f) => f.n === 8);
  eight.project = { key: 'app', name: 'App' };
  Object.assign(eight.tasks[0], { run: { runId: 'r', status: 'paused' }, live: { waiting: false } });
  const read = await make({ ...built, listFeatures: () => boardNow }).call('get_refinery_feature', { feature: 8 });
  assert.deepEqual(read.feature.project, { key: 'app', name: 'App' });
  assert.deepEqual(read.tasks.map((t) => [t.id, t.state, Object.hasOwn(t, 'live')]), [['T-8-1', 'held', false], ['T-8-2', 'todo', false]]);
  await assert.rejects(tools.call('get_refinery_feature', { feature: 99 }), /^AskToolError: No such Refinery card: #99\./);
  await assert.rejects(make(real()).call('get_refinery_feature', {}), /Name the card: no Refinery card is open\./);
});

test('check_refinery_requirement answers the rows as if added, and writes nothing', async () => {
  let reads = 0;
  const deps = real({ openCard: 12 });
  const tools = make({ ...deps, listFeatures: () => { reads += 1; return deps.listFeatures(); } });
  const out = await tools.call('check_refinery_requirement', { level: 'stakeholder', statement: 'It shall be fast.' });
  assert.equal(out.id, 'STR-12-4');
  assert.deepEqual(out.rows.filter((r) => !r.ok && !r.byPerson).map((r) => r.key), ['necessary', 'unambiguous', 'verifiable', 'correct']);
  assert.equal(out.rows.find((r) => r.key === 'conforming').ok, true);
  assert.equal(reads, 1);
  assert.equal(existsSync(join(worcaHome(), 'refinery.json')), false);
  await assert.rejects(tools.call('check_refinery_requirement', { level: 'epic', statement: 'x' }), /level must be one of/);
});

test('propose: a card on success; every problem one per line on refusal; nothing written', async () => {
  const tools = make(real({ openCard: 15 }));
  const ok = await tools.call('propose_refinery_changes', { summary: 'A business requirement', changes: [BR] });
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.card.type, ok.card.feature, ok.card.changes[0].id], ['refinery-change', 15, 'BR-15-1']);
  await assert.rejects(tools.call('propose_refinery_changes', { summary: 's', changes: [{ ...BR, statement: 'The organisation shall see easy reviews.', rationale: '' }, { op: 'pass_gate' }] }), (err) => {
    assert.equal(err.name, 'AskToolError');
    assert.deepEqual(err.message.split('\n'), ['BR (new, change 1): Necessary: Give the rationale.', 'BR (new, change 1): Unambiguous: "easy" (subjective)', 'Change 2: unknown op "pass_gate".']);
    return true;
  });
  await assert.rejects(tools.call('propose_refinery_changes', { feature: 99, summary: 's', changes: [BR] }), /No such Refinery card: #99\./);
  await assert.rejects(make(real()).call('propose_refinery_changes', { summary: 's', changes: [BR] }), /Name the card/);
  assert.equal(existsSync(join(worcaHome(), 'refinery.json')), false);
});

test('defaultRefineryDeps: the flag comes from the process, the open card from the given env', () => {
  const open = (v) => defaultRefineryDeps({ env: v === undefined ? {} : { WORCA_ASK_REFINERY_CARD: v } }).refinery.openCard;
  assert.deepEqual(['12', '0', 'x', undefined].map(open), [12, null, null, null]);
  const deps = defaultRefineryDeps({ env: {} });
  process.env.WORCA_FLAGS = '-refinery';
  assert.equal(deps.refinery.enabled(), false, 're-read per call');
  assert.deepEqual(defaultRefineryDeps({ env: { WORCA_FLAGS: 'refinery' } }), { toolFamilies: [] });
});

test('the merged families keep the security tools', () => {
  const sec = defaultSecurityDeps({ env: {} });
  const rf = defaultRefineryDeps({ env: {} });
  const names = createAskTools({ limits: ASK_LIMITS, redact: (s) => s, ...sec, ...rf, toolFamilies: mergeToolFamilies(sec, rf) }).list().map((t) => t.name);
  for (const n of ['get_security_posture', ...NAMES]) assert.ok(names.includes(n), n);
  const src = readFileSync(new URL('../src/core/ask/refinery-deps.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE)\b/);
});

const PICK = { answer: 'choice', question: 'Who has this need?', options: [{ id: 'users', label: 'The users' }, { id: 'other', label: 'Something else' }] };
const TEXT = { answer: 'text', question: 'What goes wrong today?' };

test('ask: a valid pick and a valid text become a question card naming the Refinery card; the open card is the default', async () => {
  const tools = make(real({ openCard: 15 }));
  for (const input of [PICK, TEXT]) {
    const out = await tools.call('ask_refinery_question', input);
    assert.equal(out.ok, true);
    assert.deepEqual([out.card.type, out.card.answer, out.card.question, out.card.refinery], ['question', input.answer, input.question, { n: 15 }]);
  }
  assert.equal((await tools.call('ask_refinery_question', { ...PICK, feature: 12 })).card.refinery.n, 12);
  assert.equal(existsSync(join(worcaHome(), 'refinery.json')), false);
});

test('ask: every refusal of the question reaches the model as the tool error', async () => {
  const tools = make(real({ openCard: 15 }));
  for (const input of [
    { answer: 'choice', question: 'Who?' },
    { ...TEXT, options: PICK.options },
    { ...PICK, options: [{ id: 'Not an id!', label: 'A' }, PICK.options[1]] },
    { ...TEXT, question: 'x'.repeat(301) },
  ]) {
    const expected = validateQuestion(input);
    assert.equal(expected.ok, false, JSON.stringify(input));
    await assert.rejects(tools.call('ask_refinery_question', input), (err) => {
      assert.deepEqual([err.name, err.message], ['AskToolError', expected.errors.join('\n')]);
      return true;
    });
  }
});

test('ask: no card to name, or an unknown one, is refused', async () => {
  const tools = make(real());
  await assert.rejects(tools.call('ask_refinery_question', TEXT), /Name the card: no Refinery card is open\./);
  assert.equal((await tools.call('ask_refinery_question', { ...TEXT, feature: 15 })).card.refinery.n, 15);
  await assert.rejects(tools.call('ask_refinery_question', { ...TEXT, feature: 999 }), /No such Refinery card: #999\./);
});

test('ask: suggested and why reach card.refinery; a suggested that is no option, a text outside 1–2000 and a long why are refused', async () => {
  const tools = make(real({ openCard: 15 }));
  const pick = await tools.call('ask_refinery_question', { ...PICK, suggested: 'users', why: 'The need speaks of people.' });
  assert.deepEqual(pick.card.refinery, { n: 15, suggested: 'users', why: 'The need speaks of people.' });
  assert.equal((await tools.call('ask_refinery_question', { ...TEXT, suggested: '  Slow reviews.  ' })).card.refinery.suggested, 'Slow reviews.');
  await assert.rejects(tools.call('ask_refinery_question', { ...PICK, suggested: 'nobody' }), /suggested must be the id of one of the options/);
  await assert.rejects(tools.call('ask_refinery_question', { ...TEXT, suggested: 'x'.repeat(2001) }), /suggested must be 1–2000 characters/);
  await assert.rejects(tools.call('ask_refinery_question', { ...PICK, why: 'x'.repeat(201) }), /why must be one line of 1–200 characters/);
  await assert.rejects(tools.call('ask_refinery_question', { ...PICK, why: 'two\nlines' }), /why must be one line/);
});

test('propose: then "continue" is carried on the card; any other then is refused while the same proposal passes', async () => {
  const tools = make(real({ openCard: 15 }));
  const input = { summary: 'A business requirement', changes: [BR] };
  assert.equal((await tools.call('propose_refinery_changes', input)).ok, true);
  assert.equal((await tools.call('propose_refinery_changes', { ...input, then: 'continue' })).card.then, 'continue');
  assert.equal(Object.hasOwn((await tools.call('propose_refinery_changes', input)).card, 'then'), false);
  await assert.rejects(tools.call('propose_refinery_changes', { ...input, then: 'later' }), /then must be "continue" or left out/);
});

test('propose: replaces passes the checks and is not put on the card; one that is no text is refused', async () => {
  const { tools, input } = { tools: make(real({ openCard: 15 })), input: { summary: 'A business requirement', changes: [BR] } };
  const r = await tools.call('propose_refinery_changes', { ...input, replaces: 'card_1' });
  assert.deepEqual([r.ok, Object.hasOwn(r.card, 'replaces')], [true, false]);
  await assert.rejects(tools.call('propose_refinery_changes', { ...input, replaces: 7 }), /replaces must be the id of a card/);
});

test('get_refinery_feature returns the card\'s questions', async () => {
  const out = await make(real()).call('get_refinery_feature', { feature: 10 });
  assert.deepEqual(out.questions.map((q) => q.id), ['Q-10-1', 'Q-10-2']);
  assert.deepEqual((await make(real()).call('get_refinery_feature', { feature: 15 })).questions, []);
});

test('get_refinery_feature gives each requirement its resultState; business null', async () => {
  const out = await make(real()).call('get_refinery_feature', { feature: 6 });
  const states = Object.fromEntries(out.requirements.map((r) => [r.id, r.resultState]));
  assert.deepEqual(states, { 'BR-6-1': null, 'STR-6-1': 'todo', 'SWR-6-1': 'passed', 'SWR-6-2': 'gap' });
  assert.equal(out.requirements.find((r) => r.id === 'SWR-6-2').result.outcome, 'gap', 'the stored result passes through');
});

test('propose: a record_result card on #7 in Verify; a record_result in the wrong stage is an error line; nothing written', async () => {
  const tools = make(real({ openCard: 7 }));
  const change = { op: 'record_result', id: 'SWR-7-1', outcome: 'passed', evidence: 'test/export.test.mjs checks the file.' };
  const ok = await tools.call('propose_refinery_changes', { summary: 'One result', changes: [change] });
  assert.deepEqual([ok.card.type, ok.card.feature, ok.card.changes[0].op, ok.card.changes[0].mode], ['refinery-change', 7, 'record_result', 'dev']);
  await assert.rejects(tools.call('propose_refinery_changes', { summary: 's', changes: [{ op: 'record_result', id: 'STR-7-1', outcome: 'accepted' }] }),
    /Change 1: Results on stakeholder requirements are recorded in Validate\./);
  assert.equal(existsSync(join(worcaHome(), 'refinery.json')), false);
  const defs = make(real()).list();
  assert.match(defs.find((t) => t.name === 'propose_refinery_changes').description, /record_result/);
  assert.match(defs.find((t) => t.name === 'propose_refinery_changes').inputSchema.properties.changes.items.description, /op:"record_result"/);
});
