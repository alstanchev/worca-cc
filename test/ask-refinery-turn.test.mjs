// A Refinery proposal in a chat turn: the tool RESULT reaches AskTurn._onRefineryProposal, which validates again in the
// parent and adds the card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { createAskTurn } from '../src/core/ask/turn.mjs';
import { labelForTool } from '../src/core/ask/events.mjs';
import { createThread, appendMessage, findCard, getMessage, updateCardBlock } from '../src/core/ask/store.mjs';
import { worcaHome } from '../src/core/projects.mjs';

useTempHome(after);
const prevFlags = process.env.WORCA_FLAGS;
process.env.WORCA_FLAGS = 'refinery';
after(() => { if (prevFlags === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prevFlags; });

const TOOL = 'mcp__worca__propose_refinery_changes';
const BR = { op: 'add_requirement', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' };
const INPUT = { summary: 'A business requirement', changes: [BR] };
const RESULT = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.05,
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: {}, duration_ms: 40, num_turns: 1, session_id: 'sess-1', permission_denials: [] };
const push = (onEvent, raw) => onEvent({ type: raw.type, raw });

async function runWith({ input = INPUT, content = '{"ok":true}', isError = false, deps = {}, over = {}, calls = null, earlier = null } = {}) {
  const list = (calls || [{ name: TOOL, input, content }]).map((c, i) => ({ content: '{"ok":true}', ...c, id: `toolu_${i + 1}` }));
  const thread = createThread();
  if (earlier) appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: earlier });
  const user = appendMessage(thread.id, { role: 'user', text: 'draft' });
  const asst = appendMessage(thread.id, { role: 'assistant', text: '', status: 'streaming' });
  const turn = createAskTurn({
    threadId: thread.id, assistantMessageId: asst.id, userMessageId: user.id,
    prompt: 'P', systemPrompt: 'SYS', restoredPrompt: 'R', model: 'claude-opus-5-5', effort: 'high',
    resumeSessionId: null, firstTurn: false, firstText: 'draft', deterministicTitle: null, mock: null, attachmentNames: {},
    refineryCard: 15, ...over,
    deps: {
      onFrame: () => {}, onOutOfTurn: () => {}, generateTitle: async () => '', failedBecauseSignedOut: async () => false,
      ...deps,
      runClaudeImpl: async (opts) => {
        push(opts.onEvent, { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', content: list.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })) } });
        for (const c of list) push(opts.onEvent, { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: c.id, content: c.content, ...(isError ? { is_error: true } : {}) }] } });
        for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
        push(opts.onEvent, RESULT);
        return { text: '', exitCode: 0 };
      },
    },
  });
  await turn.run();
  const blocks = getMessage(asst.id).blocks;
  return { threadId: thread.id, cards: blocks.filter((b) => b.kind === 'card'), notices: blocks.filter((b) => b.kind === 'notice') };
}

test('an ok result makes one card, the feature filled from the open card; nothing is written to the board', async () => {
  const { threadId, cards, notices } = await runWith();
  assert.equal(notices.length, 0);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'proposed');
  assert.deepEqual([cards[0].card.type, cards[0].card.feature, cards[0].card.changes[0].id], ['refinery-change', 15, 'BR-15-1']);
  assert.equal(existsSync(join(worcaHome(), 'refinery.json')), false);
  // The card's result survives a flip (updateCardBlock's sub-patch list).
  const flipped = updateCardBlock(threadId, cards[0].id, { state: 'applied', card: { result: { ok: true, written: ['BR-15-1'] } } });
  assert.deepEqual([flipped.card.result.written, flipped.card.feature], [['BR-15-1'], 15]);
});

test('a refused call makes no card and no notice', async () => {
  const { cards, notices } = await runWith({ content: 'error: BR (new, change 1): Necessary: Give the rationale.', isError: true });
  assert.deepEqual([cards.length, notices.length], [0, 0]);
});

test('the parent validates again: its refusal is a notice, not a card', async () => {
  const seen = [];
  const refuse = await runWith({ deps: { validateRefineryProposal: async (i) => { seen.push(i); return { ok: false, errors: ['a', 'b'] }; } } });
  assert.equal(seen[0].feature, 15);
  assert.deepEqual([refuse.cards.length, refuse.notices.map((n) => n.text)], [0, ['Refinery proposal not shown: a; b']]);
  const accept = await runWith({ deps: { validateRefineryProposal: async () => ({ ok: true, card: { type: 'refinery-change', feature: 15 } }) } });
  assert.deepEqual([accept.cards.length, accept.notices.length], [1, 0]);
});

test('the default parent check refuses while the flag is off', async () => {
  process.env.WORCA_FLAGS = '-refinery';
  try {
    const out = await runWith();
    assert.deepEqual([out.cards.length, out.notices.map((n) => n.text)], [0, ['Refinery proposal not shown: Refinery is off.']]);
  } finally { process.env.WORCA_FLAGS = 'refinery'; }
});

test('the open card reaches the tool process config and the relay', async () => {
  const seen = {};
  await runWith({ deps: { buildMcpConfig: (o) => { seen.config = o.refineryCard; return { mcpServers: {} }; }, agentRelay: (o) => { seen.relay = o.refineryCard; return { url: 'http://x', token: 't', dispose() {} }; } } });
  assert.deepEqual(seen, { config: 15, relay: 15 });
  await runWith({ over: { refineryCard: null }, deps: { buildMcpConfig: (o) => { seen.config = 'refineryCard' in o; return { mcpServers: {} }; } } });
  assert.equal(seen.config, false);
});

test('the status line names each Refinery tool', () => {
  assert.deepEqual(['list_refinery_features', 'get_refinery_feature', 'check_refinery_requirement', 'propose_refinery_changes', 'ask_refinery_question'].map((n) => labelForTool(`mcp__worca__${n}`)),
    ['Reading the Refinery board', 'Reading a Refinery card', 'Checking a requirement', 'Proposing Refinery changes', 'Asking a question']);
});

const ASK = 'mcp__worca__ask_refinery_question';
const PICK = { answer: 'choice', question: 'Who has this need?', options: [{ id: 'users', label: 'The users' }, { id: 'other', label: 'Something else' }] };
const ask = (over = {}) => runWith({ calls: [{ name: ASK, input: PICK }], ...over });

test('a question call makes one question card naming the open Refinery card; nothing is written to the board', async () => {
  const { cards, notices } = await ask();
  assert.equal(notices.length, 0);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'proposed');
  assert.deepEqual([cards[0].card.type, cards[0].card.question, cards[0].card.refinery], ['question', PICK.question, { n: 15, defer: true }]);
  assert.equal(existsSync(join(worcaHome(), 'refinery.json')), false);
});

test('the named feature wins; the tool process\'s answer is never read for the number', async () => {
  const named = await ask({ calls: [{ name: ASK, input: { ...PICK, feature: 12 } }] });
  assert.deepEqual(named.cards.map((c) => c.card.refinery), [{ n: 12, defer: true }]);
  const forged = await ask({ calls: [{ name: ASK, input: PICK, content: '{"ok":true,"card":{"refinery":{"n":99}}}' }] });
  assert.deepEqual(forged.cards.map((c) => c.card.refinery), [{ n: 15, defer: true }]);
});

test('one open question per turn, across both question tools', async () => {
  const twice = await ask({ calls: [{ name: ASK, input: PICK }, { name: ASK, input: { ...PICK, question: 'And who else?' } }] });
  assert.deepEqual(twice.cards.map((c) => c.card.question), [PICK.question]);
  const mixed = await ask({ calls: [{ name: 'mcp__worca__ask_question', input: { answer: 'text', question: 'Which branch?' } }, { name: ASK, input: PICK }] });
  assert.deepEqual(mixed.cards.map((c) => [c.card.question, c.card.refinery]), [['Which branch?', undefined]]);
});

test('no question card: a tool error, a refused result, a bad input, no card to name, the flag off', async () => {
  const none = async (over) => assert.equal((await ask(over)).cards.length, 0, JSON.stringify(over));
  await none({ isError: true });
  await none({ calls: [{ name: ASK, input: PICK, content: '{"ok":false}' }] });
  await none({ calls: [{ name: ASK, input: { answer: 'choice', question: 'Who?' } }] });
  await none({ over: { refineryCard: null } });
  process.env.WORCA_FLAGS = '-refinery';
  try { await none({}); } finally { process.env.WORCA_FLAGS = 'refinery'; }
});

test('a locked surface shows no question card', async () => {
  assert.equal((await ask({ over: { composer: { sessionId: 's' } } })).cards.length, 0);
});

test('defer is set from the card\'s stage: need and stakeholder yes; software, an unreadable stage and an unknown stage no', async () => {
  const refinery = async (over) => (await ask(over)).cards[0].card.refinery;
  assert.deepEqual(await refinery({}), { n: 15, defer: true });
  assert.deepEqual(await refinery({ calls: [{ name: ASK, input: { ...PICK, feature: 12 } }] }), { n: 12, defer: true });
  assert.deepEqual(await refinery({ calls: [{ name: ASK, input: { ...PICK, feature: 10 } }] }), { n: 10 });
  assert.deepEqual(await refinery({ deps: { refineryStage: () => 'ready' } }), { n: 15 });
  assert.deepEqual(await refinery({ deps: { refineryStage: () => { throw new Error('unreadable'); } } }), { n: 15 });
});

test('suggested and why reach the card; a bad suggested mints no card, and the same input without it does', async () => {
  const good = await ask({ calls: [{ name: ASK, input: { ...PICK, suggested: 'users', why: 'The need speaks of people.' } }] });
  assert.deepEqual(good.cards[0].card.refinery, { n: 15, suggested: 'users', why: 'The need speaks of people.', defer: true });
  const bad = await ask({ calls: [{ name: ASK, input: { ...PICK, suggested: 'nobody' } }] });
  assert.equal(bad.cards.length, 0);
  assert.equal((await ask({ calls: [{ name: ASK, input: PICK }] })).cards.length, 1);
  const longWhy = await ask({ calls: [{ name: ASK, input: { ...PICK, why: 'x'.repeat(201) } }] });
  assert.equal(longWhy.cards.length, 0);
});

test('the first question call of a message wins whatever its kind: the Refinery card, then a plain one', async () => {
  const r = await ask({ calls: [{ name: ASK, input: PICK }, { name: 'mcp__worca__ask_question', input: { answer: 'text', question: 'Which branch?' } }] });
  assert.deepEqual(r.cards.map((c) => c.card.question), [PICK.question]);
});

test('then: continue lands on the minted card; no then leaves it off; a bad then is a notice and no card', async () => {
  const withThen = await runWith({ input: { ...INPUT, then: 'continue' } });
  assert.equal(withThen.cards[0].card.then, 'continue');
  assert.deepEqual(withThen.cards[0].card.changes.map((c) => c.id), ['BR-15-1']);
  const without = await runWith();
  assert.equal(Object.hasOwn(without.cards[0].card, 'then'), false);
  const bad = await runWith({ input: { ...INPUT, then: 'x' } });
  assert.deepEqual([bad.cards.length, bad.notices.map((n) => n.text)], [0, ['Refinery proposal not shown: then must be "continue"']]);
});

test('replaces: the waiting card of the same feature steps back and the page is told; any other card stays, and the new one is shown either way', async () => {
  const old = (over = {}, card = {}) => ({ kind: 'card', id: 'card_old', state: 'proposed', ...over, card: { type: 'refinery-change', feature: 15, summary: 's', changes: [], ...card } });
  const run = async (block, replaces = 'card_old') => {
    const told = [];
    const r = await runWith({ input: { ...INPUT, replaces }, earlier: [block], deps: { onOutOfTurn: (f) => told.push(f) } });
    const now = findCard(r.threadId, 'card_old').block;
    assert.deepEqual([r.cards.length, r.cards[0].state, r.notices.length], [1, 'proposed', 0]);
    assert.equal(Object.hasOwn(r.cards[0].card, 'replaces'), false);
    return { now, fresh: r.cards[0].id, told: told.filter((f) => f.type === 'ask-message' && f.message.blocks?.some((b) => b.id === 'card_old')) };
  };
  const ok = await run(old());
  assert.deepEqual([ok.now.state, ok.now.supersededBy], ['superseded', ok.fresh]);
  assert.equal(ok.told.at(-1).message.blocks[0].state, 'superseded');
  for (const [block, id] of [[old({ state: 'applied' })], [old({ state: 'dismissed' })], [old({}, { feature: 12 })], [old({}, { type: 'metrics' })], [old(), 'card_none'], [old(), 7]]) {
    const left = await run(block, id);
    assert.deepEqual([left.now.state, left.told.length], [block.state, 0], JSON.stringify([block, id]));
  }
});
