// The Refinery card over the cards route (ui/routes/chat/thread-cards.mjs, WORCA_MOCK): Apply writes the board whole or
// refuses with the reasons, Dismiss writes nothing; only a card with then "continue" (an interview's proposal) starts a
// turn on either; "Ask the developer" writes one open question; the flag and an isolated agent are refused.
// HOME is pinned to a temp dir.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { useTempHome } from './helpers/temp-home.mjs';
import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';
import { seedFeatures } from '../src/core/refinery/seed.mjs';
import { previewProposal, validateProposal } from '../src/shared/refinery/proposal.mjs';
import { DOORS, DRAFT_TEXT } from '../src/shared/refinery/chat-texts.mjs';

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

test('a record_result card with the gap warning applies through the route (warnings passed), and the board has the result and the event', async () => {
  const f = seedFeatures().find((x) => x.n === 6);
  const r = validateProposal(f, { feature: 6, summary: 'Accept STR-6-1', changes: [{ op: 'record_result', id: 'STR-6-1', outcome: 'accepted' }] });
  assert.deepEqual(r.errors, []);
  const proposal = previewProposal(f, r);
  assert.deepEqual(proposal.warnings, ['SWR-6-2 is a recorded gap: accepting STR-6-1 accepts it.']);
  const at = await seedCard(proposal);
  const res = await act(at, 'applied');
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.deepEqual(body.block.card.result, { ok: true, written: ['STR-6-1'] });
  const now = (await get('/api/refinery')).features.find((x) => x.n === 6);
  assert.deepEqual(now.requirements.find((x) => x.id === 'STR-6-1').result.gaps, ['SWR-6-2']);
  assert.equal(now.events.at(-1).what, 'STR-6-1 accepted with a gap: SWR-6-2 (proposed in Chat)');
  assert.equal(now.stage, 'validate');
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
async function answered(at, choice) {
  const res = await answer(at, choice);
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
  assert.deepEqual(questions.map((b) => b.card.refinery), [{ n: 15, suggested: 'users', why: 'The need speaks of people waiting for a review.', defer: true }], JSON.stringify(asked.blocks));
  assert.equal(cardsOf(asked, 'refinery-change').length, 0);
  assert.equal(existsSync(boardFile), false, 'a question writes nothing');
  store.updateThread(thread.id, { context: { view: 'runs' } });   // the person moved to another page
  const reply = await answered({ threadId: thread.id, cardId: questions[0].id });
  assert.deepEqual(cardsOf(reply, 'refinery-change').map((b) => [b.card.feature, b.card.then]), [[15, 'continue']], JSON.stringify(reply.blocks));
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


// ---- then "continue": Apply and Dismiss continue the interview ----------------------------------------------------

const withThen = () => ({ ...refineryCard(), then: 'continue' });
const userTexts = (threadId) => store.listMessages(threadId).filter((m) => m.role === 'user').map((m) => m.text);

test('a card with then continue: Apply starts a turn on the feature, with the event text', async () => {
  const at = await seedCard(withThen());
  const res = await act(at, 'applied');
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(typeof body.turn.assistantMessageId, 'string');
  const reply = await doneMessage(at.threadId, body.turn.assistantMessageId);
  assert.equal(reply.text, '[mock] That is all I need.');
  const ctx = store.getThread(at.threadId).context;
  assert.deepEqual([ctx.view, ctx.rfFeature], ['refinery', 15]);
  assert.match(userTexts(at.threadId).at(-1), /^\[worca event\] refinery card card_\w+ applied on #15\. Written: BR-15-1\. Continue\./);
});

test('a card with then continue: Dismiss starts a turn; with the flag off it dismisses and starts none', async () => {
  const at = await seedCard(withThen());
  const body = await (await act(at, 'dismissed')).json();
  assert.equal(body.block.state, 'dismissed');
  assert.equal(typeof body.turn.assistantMessageId, 'string');
  await doneMessage(at.threadId, body.turn.assistantMessageId);
  assert.match(userTexts(at.threadId).at(-1), /refinery card card_\w+ dismissed on #15\. Continue\./);
  process.env.WORCA_FLAGS = '-refinery';
  const off = await seedCard(withThen());
  const offBody = await (await act(off, 'dismissed')).json();
  assert.deepEqual([offBody.block.state, offBody.turn], ['dismissed', null]);
  assert.equal(store.listMessages(off.threadId).length, 1);
});

test('a refused Apply of a card with then continue starts no turn; a card without then starts none', async () => {
  const stale = await seedCard({ ...withThen(), feature: 999 });
  const res = await act(stale, 'applied');
  assert.equal(res.status, 404);
  assert.equal(store.listMessages(stale.threadId).length, 1);
  const plain = await seedCard();
  const body = await (await act(plain, 'applied')).json();
  assert.equal(body.turn, null);
  assert.equal(store.listMessages(plain.threadId).length, 1);
});

// ---- "Ask the developer" ------------------------------------------------------------------------------------------

const DQ = { ...QUESTION, refinery: { n: 15, defer: true } };
const defer = ({ threadId, cardId }) => post(`/api/ask/threads/${threadId}/cards/${cardId}`, { defer: true });
const questionsOn = async (n) => (await get('/api/refinery')).features.find((f) => f.n === n).questions || [];

test('defer on a choice card and on a text card passes the question on, flips the card and starts a turn', async () => {
  for (const card of [DQ, { type: 'question', answer: 'text', question: 'What goes wrong today?', refinery: { n: 15, defer: true } }]) {
    const at = await seedCard(card);
    const ws = new WebSocket(wsBase, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
    const frames = [];
    ws.on('message', (d) => frames.push(JSON.parse(String(d))));
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    try {
      const before = (await questionsOn(15)).length;
      const res = await defer(at);
      const body = await res.json();
      assert.equal(res.status, 200, JSON.stringify(body));
      const qs = await questionsOn(15);
      assert.equal(qs.length, before + 1);
      assert.equal(qs.at(-1).text, card.question);
      assert.deepEqual([body.block.state, body.block.card.deferred], ['answered', qs.at(-1).id]);
      assert.equal(typeof body.turn.assistantMessageId, 'string');
      const reply = await doneMessage(at.threadId, body.turn.assistantMessageId);
      assert.equal(reply.text, '[mock] Noted for the developer.');
      assert.equal(store.getThread(at.threadId).context.rfFeature, 15);
      await waitFor(() => frames.some((m) => m.type === 'refinery-changed'));
      assert.equal((await defer(at)).status, 409, 'a second press');
      assert.equal((await questionsOn(15)).length, before + 1);
    } finally { ws.close(); }
  }
});

test('defer refusals write nothing and leave the card proposed: no defer flag, flag off, feature gone, the cap, done', async () => {
  const none = await seedCard(QUESTION);
  assert.equal((await defer(none)).status, 400);
  const noFlag = await seedCard({ ...QUESTION, refinery: { n: 15 } });
  assert.equal((await defer(noFlag)).status, 400);
  const gone = await seedCard({ ...DQ, refinery: { n: 99, defer: true } });
  const goneRes = await defer(gone);
  assert.deepEqual([goneRes.status, (await goneRes.json()).code], [404, 'REFINERY_GONE']);
  assert.equal((await blockOf(gone)).state, 'proposed');
  const done = await seedCard({ ...DQ, refinery: { n: 5, defer: true } });
  const doneRes = await defer(done);
  assert.deepEqual([doneRes.status, (await doneRes.json()).code], [409, 'FEATURE_DONE']);
  assert.equal(existsSync(boardFile), false, 'nothing was written');
  const off = await seedCard(DQ);
  process.env.WORCA_FLAGS = '-refinery';
  const offRes = await defer(off);
  assert.deepEqual([offRes.status, (await offRes.json()).code], [404, 'REFINERY_OFF']);
  process.env.WORCA_FLAGS = 'refinery';
  assert.equal((await blockOf(off)).state, 'proposed');
  assert.equal(existsSync(boardFile), false);
  // The cap: 20 open questions on #15.
  await post('/api/refinery/features/15/requirements', { mode: 'po', level: 'business', ...BR, ref: undefined, op: undefined });
  const data = JSON.parse(readFileSync(boardFile, 'utf8'));
  data.features.find((f) => f.n === 15).questions = Array.from({ length: 20 }, (_, i) => ({ id: `Q-15-${i + 1}`, text: 'q', about: null, by: 'x', at: null, answer: null }));
  writeFileSync(boardFile, JSON.stringify(data));
  const full = await seedCard(DQ);
  const bytes = readFileSync(boardFile, 'utf8');
  const fullRes = await defer(full);
  assert.deepEqual([fullRes.status, (await fullRes.json()).code], [409, 'QUESTIONS_FULL']);
  assert.equal(readFileSync(boardFile, 'utf8'), bytes);
  assert.equal((await blockOf(full)).state, 'proposed');
  const other = await seedCard({ ...DQ, refinery: { n: 12, defer: true } });
  assert.equal((await defer(other)).status, 200, 'a refused press leaves nothing busy');
});

test('defer from inside the container is refused by the global gate', async () => {
  const at = await seedCard(DQ);
  process.env.WORCA_AGENT_USER = 'worca-agent';
  process.env.WORCA_AGENT_HOME = join(osHome, 'agent');
  try {
    const r = await defer(at);
    assert.deepEqual([r.status, (await r.json()).code], [403, 'AGENT_CALLER_BLOCKED']);
  } finally { delete process.env.WORCA_AGENT_USER; delete process.env.WORCA_AGENT_HOME; }
  assert.equal(existsSync(boardFile), false);
});

// ---- a person's edit of one proposed row ----
const edit = (at, index, set) => post(`/api/ask/threads/${at.threadId}/cards/${at.cardId}`, { edit: { index, set } });

test('an edit stores the new text, keeps proposed and then, starts no turn and leaves the board as it was; Apply writes it and the event says so', async () => {
  const at = await seedCard(withThen());
  const bytes = existsSync(boardFile) ? readFileSync(boardFile, 'utf8') : null;
  const before = (await snapshot(at.threadId)).messages.length;
  const res = await edit(at, 0, { statement: 'The organisation shall see every waiting review today.' });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  const block = await blockOf(at);
  assert.deepEqual([block.state, block.card.then, block.card.edited, block.card.result, block.error ?? null], ['proposed', 'continue', true, null, null]);
  assert.equal(block.card.changes[0].statement, 'The organisation shall see every waiting review today.');
  assert.equal(existsSync(boardFile) ? readFileSync(boardFile, 'utf8') : null, bytes, 'the board is as it was');
  assert.equal((await snapshot(at.threadId)).messages.length, before, 'no turn');
  const applied = await act(at, 'applied');
  assert.equal(applied.status, 200);
  assert.equal((await card15()).requirements[0].statement, 'The organisation shall see every waiting review today.');
  assert.match(userTexts(at.threadId).at(-1), /Written: BR-15-1\. The person edited it before applying\. Continue\./);
});

test('a failing edit answers 409 REFINERY_EDIT_REFUSED with the reasons and leaves the card as it was', async () => {
  const at = await seedCard();
  const was = JSON.stringify(await blockOf(at));
  const res = await edit(at, 0, { statement: 'The organisation shall see easy reviews.' });
  const body = await res.json();
  assert.equal(res.status, 409);
  assert.equal(body.code, 'REFINERY_EDIT_REFUSED');
  assert.ok(body.reasons.length >= 1);
  assert.equal(JSON.stringify(await blockOf(at)), was);
  assert.equal((await edit(at, 4, { statement: 'x' })).status, 409);
  assert.equal((await edit(at, 0, 'x')).status, 400);
  assert.equal(JSON.stringify(await blockOf(at)), was);
});

test('a row changed on the board, then an edit of another change: refused, and Apply still refuses', async () => {
  const f = seedFeatures().find((x) => x.n === 12);
  const fix = { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured in the test environment.' };
  const r = validateProposal(f, { feature: 12, summary: 'Fix', changes: [{ op: 'edit_requirement', id: 'STR-12-3', set: fix }] });
  assert.deepEqual(r.errors, []);
  const at = await seedCard(previewProposal(f, r));
  const moved = await fetch(`${base}/api/refinery/features/12/requirements/STR-12-3`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'po', statement: 'The notification shall change.' }) });
  assert.equal(moved.status, 200);
  const was = JSON.stringify(await blockOf(at));
  const res = await edit(at, 0, { acceptance: 'Measured twice.' });
  assert.equal(res.status, 409);
  assert.deepEqual((await res.json()).reasons, ['STR-12-3 changed since this was proposed.']);
  assert.equal(JSON.stringify(await blockOf(at)), was);
  assert.equal((await act(at, 'applied')).status, 409);
});

test('an edit after a refused Apply clears the error, so the card tells waiting again', async () => {
  const f = seedFeatures().find((x) => x.n === 12);
  const was = f.requirements.find((r) => r.id === 'STR-12-3').statement;
  const fix = { statement: 'The notification shall be sent within 60 seconds.', acceptance: 'Measured in the test environment.' };
  const r = validateProposal(f, { feature: 12, summary: 'Fix', changes: [{ op: 'edit_requirement', id: 'STR-12-3', set: fix }] });
  const at = await seedCard(previewProposal(f, r));
  const patch = (statement) => fetch(`${base}/api/refinery/features/12/requirements/STR-12-3`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'po', statement }) });
  assert.equal((await patch('The notification shall change.')).status, 200);
  assert.equal((await act(at, 'applied')).status, 409);
  const refused = await blockOf(at);
  assert.ok(refused.error, 'the refused Apply left an error');
  assert.equal((await patch(was)).status, 200);
  const res = await edit(at, 0, { acceptance: 'Measured twice.' });
  assert.equal(res.status, 200, JSON.stringify(await res.json()));
  const block = await blockOf(at);
  assert.deepEqual([block.state, block.error, block.card.result], ['proposed', null, null]);
});

test('an edit of a card that is no longer waiting is refused', async () => {
  const at = await seedCard();
  assert.equal((await act(at, 'dismissed')).status, 200);
  const res = await edit(at, 0, { statement: 'The organisation shall see every waiting review today.' });
  assert.equal(res.status, 409);
  assert.deepEqual([(await res.json()).code], ['REFINERY_EDIT_REFUSED']);
});

test('offline "with me": the developer\'s first question has a suggestion and writes nothing; its answer gives the proposal', async () => {
  const thread = await newThread();
  const sent = await post(`/api/ask/threads/${thread.id}/messages`, { text: DRAFT_TEXT.software, model: 'claude-opus-5-5', effort: 'high',
    context: { view: 'refinery', rfFeature: 15, rfTab: 'software', rfMode: 'dev' } });
  assert.ok(sent.ok, await sent.clone().text());
  const asked = await waitFor(async () => (await snapshot(thread.id)).messages.find((m) => m.role === 'assistant' && m.status === 'done'));
  const questions = cardsOf(asked, 'question');
  assert.deepEqual(questions.map((b) => [b.card.question, b.card.refinery.suggested]), [['Which parts of the software are involved?', 'service']], JSON.stringify(asked.blocks));
  assert.equal(cardsOf(asked, 'refinery-change').length, 0);
  assert.equal(existsSync(boardFile), false);
  const reply = await answered({ threadId: thread.id, cardId: questions[0].id }, 'service');
  assert.deepEqual(cardsOf(reply, 'refinery-change').map((b) => b.card.then), ['continue']);
});

// ---- offline: results proposed in Chat ----------------------------------------------------------------------

async function sayOn(rfFeature, rfMode, text) {
  const thread = await newThread();
  const sent = await post(`/api/ask/threads/${thread.id}/messages`, { text, model: 'claude-opus-5-5', effort: 'high',
    context: { view: 'refinery', rfFeature, rfTab: 'plan', rfMode } });
  assert.ok(sent.ok, await sent.clone().text());
  const reply = await waitFor(async () => (await snapshot(thread.id)).messages.find((m) => m.role === 'assistant' && m.status === 'done'));
  return { threadId: thread.id, reply };
}
const feature = async (n) => (await get('/api/refinery')).features.find((f) => f.n === n);

test('offline Check with Chat on #7: a record_result card; Apply records SWR-7-1 verified (proposed in Chat); the stage stays verify', async () => {
  const { threadId, reply } = await sayOn(7, 'dev', DOORS.verify);
  const [card] = cardsOf(reply, 'refinery-change');
  assert.deepEqual(card?.card.changes.map((c) => [c.op, c.id, c.outcome]), [['record_result', 'SWR-7-1', 'passed']], JSON.stringify(reply.blocks));
  assert.equal(existsSync(boardFile), false, 'a proposal writes nothing');
  assert.equal((await act({ threadId, cardId: card.id }, 'applied')).status, 200);
  const f = await feature(7);
  assert.equal(f.requirements.find((r) => r.id === 'SWR-7-1').status, 'verified');
  assert.equal(f.events.at(-1).what, 'SWR-7-1 verified (proposed in Chat)');
  assert.equal(f.stage, 'verify');
});

test('offline Go through them in Chat on #6: a question first, nothing written; its answer gives an accept card with the gap warning; Apply stores gaps', async () => {
  const { threadId, reply: asked } = await sayOn(6, 'po', DOORS.accept);
  const [question] = cardsOf(asked, 'question');
  assert.ok(question, JSON.stringify(asked.blocks));
  assert.equal(cardsOf(asked, 'refinery-change').length, 0);
  assert.equal(existsSync(boardFile), false, 'a question writes nothing');
  const reply = await answered({ threadId, cardId: question.id }, question.card.options[0].id);
  const [card] = cardsOf(reply, 'refinery-change');
  assert.deepEqual(card?.card.warnings, ['SWR-6-2 is a recorded gap: accepting STR-6-1 accepts it.'], JSON.stringify(reply.blocks));
  assert.equal(existsSync(boardFile), false);
  assert.equal((await act({ threadId, cardId: card.id }, 'applied')).status, 200);
  const f = await feature(6);
  assert.deepEqual(f.requirements.find((r) => r.id === 'STR-6-1').result.gaps, ['SWR-6-2']);
  assert.equal(f.stage, 'validate');
});
