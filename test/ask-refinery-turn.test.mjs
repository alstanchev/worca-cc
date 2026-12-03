// A Refinery proposal in a chat turn: the tool RESULT reaches AskTurn._onRefineryProposal, which validates again in the
// parent and adds the card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { createAskTurn } from '../src/core/ask/turn.mjs';
import { labelForTool } from '../src/core/ask/events.mjs';
import { createThread, appendMessage, getMessage, updateCardBlock } from '../src/core/ask/store.mjs';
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

async function runWith({ input = INPUT, content = '{"ok":true}', isError = false, deps = {}, over = {} } = {}) {
  const thread = createThread();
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
        push(opts.onEvent, { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_1', name: TOOL, input }] } });
        push(opts.onEvent, { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content, ...(isError ? { is_error: true } : {}) }] } });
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
  assert.deepEqual(['list_refinery_features', 'get_refinery_feature', 'check_refinery_requirement', 'propose_refinery_changes'].map((n) => labelForTool(`mcp__worca__${n}`)),
    ['Reading the Refinery board', 'Reading a Refinery card', 'Checking a requirement', 'Proposing Refinery changes']);
});
