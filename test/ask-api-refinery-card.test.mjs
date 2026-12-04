// The Refinery card over the cards route (ui/routes/chat/thread-cards.mjs, WORCA_MOCK): Apply writes the board whole or
// refuses with the reasons, Dismiss writes nothing, neither starts a turn; the flag and an isolated agent are refused.
// HOME is pinned to a temp dir.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { useTempHome } from './helpers/temp-home.mjs';
import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { previewProposal, validateProposal } from '../src/shared/refinery/proposal.mjs';
import { DOORS } from '../src/shared/refinery/chat-texts.mjs';

useTempHome(after);

let homeDir; let osHome; let mod; let store; let srv; let base; let wsBase; let boardFile;
const prevEnv = {};
const KEYS = ['WORCA_HOME', 'HOME', 'USERPROFILE', 'WORCA_MOCK', 'WORCA_FLAGS', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME'];
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const get = async (p) => (await fetch(`${base}${p}`)).json();
const snapshot = (id) => get(`/api/ask/threads/${id}`);
async function waitFor(pred, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-askrf-'));
  osHome = await mkdtemp(join(tmpdir(), 'worca-cc-askrf-os-'));
  for (const k of KEYS) prevEnv[k] = process.env[k];
  delete process.env.WORCA_AGENT_USER; delete process.env.WORCA_AGENT_HOME;
  Object.assign(process.env, { WORCA_HOME: homeDir, HOME: osHome, USERPROFILE: osHome, WORCA_MOCK: '1', WORCA_FLAGS: 'refinery' });
  mod = await import('../ui/server.mjs');
  store = await import('../src/core/ask/store.mjs');
  const { worcaHome } = await import('../src/core/projects.mjs');
  boardFile = join(worcaHome(), 'refinery.json');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
});
beforeEach(() => { process.env.WORCA_FLAGS = 'refinery'; rmSync(boardFile, { force: true }); });
after(async () => {
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  for (const [k, v] of Object.entries(prevEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  closeDbForTests();
  for (const d of [homeDir, osHome]) await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

const BR = { op: 'add_requirement', ref: 'a', level: 'business', statement: 'The organisation shall see every waiting review.', rationale: 'Waiting reviews block releases.', source: 'Retrospective' };
/** The card Chat would store for a new business requirement on seed #15. */
function refineryCard() {
  const f = seedFeatures().find((x) => x.n === 15);
  const r = validateProposal(f, { feature: 15, summary: 'A business requirement', changes: [BR] });
  assert.deepEqual(r.errors, []);
  return previewProposal(f, r);
}
const newThread = async () => (await (await post('/api/ask/threads', {})).json()).thread;
async function seedCard(card = refineryCard()) {
  const thread = await newThread();
  const cardId = `card_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id: cardId, state: 'proposed', card }] });
  return { threadId: thread.id, cardId };
}
const act = ({ threadId, cardId }, state) => post(`/api/ask/threads/${threadId}/cards/${cardId}`, { state });
const blockOf = async ({ threadId, cardId }) => (await snapshot(threadId)).messages.flatMap((m) => m.blocks || []).find((b) => b.id === cardId);
const card15 = async () => (await get('/api/refinery')).features.find((f) => f.n === 15);

test('apply writes the board, broadcasts refinery-changed and starts no turn', async () => {
  const at = await seedCard();
  assert.equal(existsSync(boardFile), false, 'a proposed card wrote nothing');
  const ws = new WebSocket(wsBase, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const frames = [];
  ws.on('message', (d) => frames.push(JSON.parse(String(d))));
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  try {
    const before = (await snapshot(at.threadId)).messages.length;
    const res = await act(at, 'applied');
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.turn, null);
    assert.equal(body.block.state, 'applied');
    assert.deepEqual(body.block.card.result, { ok: true, written: ['BR-15-1'] });
    const f = await card15();
    assert.deepEqual([f.stage, f.requirements.map((r) => [r.id, r.owner])], ['stakeholder', [['BR-15-1', 'PO']]]);
    await waitFor(() => frames.some((m) => m.type === 'refinery-changed'));
    assert.equal((await snapshot(at.threadId)).messages.length, before);
    assert.equal((await act(at, 'applied')).status, 409, 'once only');
    assert.equal((await act(at, 'declined')).status, 400);
  } finally { ws.close(); }
});

test('a proposal whose card carries a warning applies: an agreed requirement gets its next version', async () => {
  assert.equal((await post('/api/refinery/features/9/reopen', { mode: 'po', why: 'One more case' })).status, 200);
  const f = (await get('/api/refinery')).features.find((x) => x.n === 9);
  const old = f.requirements.find((r) => r.id === 'STR-9-1');
  const r = validateProposal(f, { feature: 9, summary: 'Reword STR-9-1', changes: [{ op: 'edit_requirement', id: 'STR-9-1', set: { acceptance: 'A request for test-1 returns the version.' } }] });
  assert.deepEqual(r.errors, []);
  const proposal = previewProposal(f, r);
  assert.equal(proposal.warnings.length, 1);
  const at = await seedCard(proposal);
  const res = await act(at, 'applied');
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.deepEqual([body.block.state, body.block.card.result], ['applied', { ok: true, written: ['STR-9-1'] }]);
  const now = (await get('/api/refinery')).features.find((x) => x.n === 9).requirements.find((x) => x.id === 'STR-9-1');
  assert.deepEqual([now.version, now.acceptance], [old.version + 1, 'A request for test-1 returns the version.']);
});

test('a stale card answers 409 with the reasons, stays proposed and changes nothing', async () => {
  const at = await seedCard();
  // The board moves on first: the need is agreed with a requirement of the person's own.
  await post('/api/refinery/features/15/requirements', { mode: 'po', level: 'business', ...BR, ref: undefined, op: undefined });
  await post('/api/refinery/features/15/requirements', { mode: 'po', level: 'stakeholder', statement: 'A reviewer shall see the age of every waiting review.',
    rationale: 'Old reviews are picked first.', source: 'Retrospective', acceptance: 'The list shows the age.', derivesFrom: ['BR-15-1'] });
  assert.equal((await post('/api/refinery/features/15/gates/agree-stakeholder', { mode: 'po' })).status, 200);
  const bytes = readFileSync(boardFile, 'utf8');
  const before = (await snapshot(at.threadId)).messages.length;
  const res = await act(at, 'applied');
  const body = await res.json();
  assert.equal(res.status, 409);
  assert.equal(body.code, 'REFINERY_STALE');
  assert.deepEqual(body.reasons, ['The stakeholder requirements are agreed. The PO has to reopen them before they can change.']);
  assert.equal(body.error, body.reasons.join(' '));
  const block = await blockOf(at);
  assert.deepEqual([block.state, block.card.result], ['proposed', { ok: false, reasons: body.reasons }]);
  assert.equal(block.error, body.error);
  assert.equal(readFileSync(boardFile, 'utf8'), bytes);
  assert.equal((await snapshot(at.threadId)).messages.length, before);
});

test('a vanished Refinery card answers 404 and the chat card stays proposed', async () => {
  const at = await seedCard({ ...refineryCard(), feature: 999 });
  const res = await act(at, 'applied');
  assert.deepEqual([res.status, (await res.json()).code], [404, 'REFINERY_GONE']);
  assert.equal((await blockOf(at)).state, 'proposed');
});

test('dismiss writes nothing and starts no turn', async () => {
  const at = await seedCard();
  const body = await (await act(at, 'dismissed')).json();
  assert.deepEqual([body.block.state, body.turn], ['dismissed', null]);
  assert.equal(existsSync(boardFile), false);
  assert.equal((await snapshot(at.threadId)).messages.length, 1);
});

test('an isolated agent cannot apply; with the flag off nothing applies and dismiss still works', async () => {
  const at = await seedCard();
  process.env.WORCA_AGENT_USER = 'worca-agent';
  process.env.WORCA_AGENT_HOME = join(osHome, 'agent');
  try {
    const r = await act(at, 'applied');
    // The server's agent gate answers first (the route keeps its own check, as the other cards do).
    assert.deepEqual([r.status, (await r.json()).code], [403, 'AGENT_CALLER_BLOCKED']);
  } finally { delete process.env.WORCA_AGENT_USER; delete process.env.WORCA_AGENT_HOME; }
  process.env.WORCA_FLAGS = '-refinery';
  const off = await act(at, 'applied');
  assert.deepEqual([off.status, await off.json()], [404, { error: 'Refinery is off.', code: 'REFINERY_OFF' }]);
  assert.equal((await fetch(`${base}/api/refinery`)).status, 404);
  assert.equal(existsSync(boardFile), false);
  assert.equal((await (await act(at, 'dismissed')).json()).block.state, 'dismissed');
});

test('offline mode: asking for a draft on an open card yields a card, and applying it moves the card on', async () => {
  const thread = await newThread();
  const say = async (text, rfFeature = 15) => {
    const n = (await snapshot(thread.id)).messages.length;
    const res = await post(`/api/ask/threads/${thread.id}/messages`, { text, model: 'claude-opus-5-5', effort: 'high',
      context: { view: 'refinery', rfFeature, rfTab: 'stakeholder', rfMode: 'po' } });
    assert.ok(res.ok, await res.clone().text());
    return waitFor(async () => (await snapshot(thread.id)).messages.slice(n).find((m) => m.role === 'assistant' && m.status === 'done'));
  };
  const reply = await say('Draft the stakeholder requirements from the need');
  const card = (reply.blocks || []).find((b) => b.kind === 'card');
  assert.equal(card?.card.type, 'refinery-change', JSON.stringify(reply.blocks));
  assert.equal(existsSync(boardFile), false, 'a proposal writes nothing');
  const agreed = await say('Agree the requirements for me');
  assert.match(agreed.text, /That step is yours: press "Agree stakeholder requirements" on the card\./);
  assert.equal((agreed.blocks || []).some((b) => b.kind === 'card'), false);
  assert.equal((await act({ threadId: thread.id, cardId: card.id }, 'applied')).status, 200);
  const f = await card15();
  assert.deepEqual([f.stage, f.requirements.length], ['stakeholder', 3]);
});


// ---- the interview: a question card that names its Refinery card -------------------------------------------------

const QUESTION = { type: 'question', answer: 'choice', question: 'Who has this need?', options: [{ id: 'users', label: 'The users' }, { id: 'other', label: 'Something else' }] };
const answer = ({ threadId, cardId }, choice = 'users') => post(`/api/ask/threads/${threadId}/cards/${cardId}`, { choice });
const doneMessage = (threadId, id) => waitFor(async () => (await snapshot(threadId)).messages.find((m) => m.id === id && m.status === 'done'));
const cardsOf = (message, type) => (message.blocks || []).filter((b) => b.kind === 'card' && b.card.type === type);
/** Answers a question card and waits for the reply it starts. */
async function answered(at) {
  const res = await answer(at);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.deepEqual([body.block.state, typeof body.turn.assistantMessageId], ['answered', 'string']);
  return doneMessage(at.threadId, body.turn.assistantMessageId);
}
async function seedQuestion(context, card = QUESTION) {
  const at = await seedCard(card);
  store.updateThread(at.threadId, { context });
  return at;
}

test('offline interview: a question on the card, and its answer returns to that card from any page; nothing is written before Apply', async () => {
  const thread = await newThread();
  assert.equal(existsSync(boardFile), false);
  const sent = await post(`/api/ask/threads/${thread.id}/messages`, { text: DOORS.interview, model: 'claude-opus-5-5', effort: 'high',
    context: { view: 'refinery', rfFeature: 15, rfTab: 'need', rfMode: 'po' } });
  assert.ok(sent.ok, await sent.clone().text());
  const asked = await waitFor(async () => (await snapshot(thread.id)).messages.find((m) => m.role === 'assistant' && m.status === 'done'));
  const questions = cardsOf(asked, 'question');
  assert.deepEqual(questions.map((b) => b.card.refinery), [{ n: 15 }], JSON.stringify(asked.blocks));
  assert.equal(cardsOf(asked, 'refinery-change').length, 0);
  assert.equal(existsSync(boardFile), false, 'a question writes nothing');
  store.updateThread(thread.id, { context: { view: 'runs' } });   // the person moved to another page
  const reply = await answered({ threadId: thread.id, cardId: questions[0].id });
  assert.deepEqual(cardsOf(reply, 'refinery-change').map((b) => b.card.feature), [15], JSON.stringify(reply.blocks));
  assert.equal(existsSync(boardFile), false, 'an answer and a proposal write nothing');
});

test('a question card without a Refinery card continues on the chat\'s own context', async () => {
  const at = await seedQuestion({});
  const reply = await answered(at);
  assert.match(reply.text, /^Got it: /);
  assert.equal(cardsOf(reply, 'refinery-change').length, 0);
  assert.notEqual(store.getThread(at.threadId).context?.view, 'refinery');
});

test('flag off: the answer turn gets no Refinery context', async () => {
  const at = await seedQuestion({}, { ...QUESTION, refinery: { n: 15 } });
  process.env.WORCA_FLAGS = '-refinery';
  const reply = await answered(at);
  assert.equal(cardsOf(reply, 'refinery-change').length, 0);
  assert.notEqual(store.getThread(at.threadId).context?.view, 'refinery');
});

test('the answer turn drops the other card\'s tab and row, and keeps the mode', async () => {
  const at = await seedQuestion({ view: 'refinery', rfFeature: 12, rfTab: 'software', rfRow: 'SW-12-1', rfMode: 'po' }, { ...QUESTION, refinery: { n: 15 } });
  await answered(at);
  const ctx = store.getThread(at.threadId).context;
  assert.deepEqual([ctx.rfFeature, ctx.rfTab ?? null, ctx.rfRow ?? null, ctx.rfMode], [15, null, null, 'po']);
});
