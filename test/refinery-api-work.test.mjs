// Refinery: turning tasks into work over HTTP, against a real server in mock mode: the routes, the server's call of
// the run hook and the broadcast.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';

useTempHome(after);

let homeDir; let osHome; let mod; let base; let ws; let boardFile; let projectKey;
const frames = [];
const prevEnv = {};
const KEYS = ['WORCA_HOME', 'HOME', 'USERPROFILE', 'WORCA_MOCK', 'WORCA_FLAGS', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME'];

async function req(method, path, body) {
  const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const card = async () => (await req('GET', '/api/refinery')).body.features.find((f) => f.n === 8);
const stored = () => JSON.parse(readFileSync(boardFile, 'utf8')).features.find((f) => f.n === 8);
const changes = () => frames.filter((m) => m.type === 'refinery-changed').length;
const start = (id, body = {}) => req('POST', `/api/refinery/features/8/tasks/${id}/start`, { mode: 'dev', workflowId: 'wf_default', ...body });
async function waitFor(pred, what, ms = 60000) {
  const t0 = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
async function answer(entry) {
  const pq = entry.pendingQuestion;
  const payload = pq.kind === 'workflow' ? { decision: 'accept' } : pq.kind === 'gate' ? { decision: 'continue' }
    : { answers: (pq.questions || []).map((q) => ({ id: q.id, choice: (q.options && q.options[0]) || 'yes' })) };
  const r = await req('POST', '/api/answer', { runId: entry.id, id: pq.id, payload });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-rfwork-'));
  osHome = await mkdtemp(join(tmpdir(), 'worca-cc-rfwork-os-'));
  for (const k of KEYS) prevEnv[k] = process.env[k];
  delete process.env.WORCA_AGENT_USER; delete process.env.WORCA_AGENT_HOME;
  Object.assign(process.env, { WORCA_HOME: homeDir, HOME: osHome, USERPROFILE: osHome, WORCA_MOCK: '1', WORCA_FLAGS: 'refinery' });
  mod = await import('../ui/server.mjs');
  const { addProject, listProjects, worcaHome } = await import('../src/core/projects.mjs');
  boardFile = join(worcaHome(), 'refinery.json');
  const repo = gitDir('rf-work');
  const folder = await mkdtemp(join(osHome, 'plain-'));
  await addProject({ name: 'rf-git', path: repo });
  await addProject({ name: 'rf-folder', path: folder, vcs: 'none' });
  projectKey = (await listProjects()).find((p) => p.name === 'rf-git').key;
  await new Promise((r) => mod.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${mod.server.address().port}`;
  ws = new WebSocket(`ws://127.0.0.1:${mod.server.address().port}/ws`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  ws.on('message', (d) => frames.push(JSON.parse(String(d))));
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  rmSync(boardFile, { force: true });
});
after(async () => {
  ws?.close();
  for (const e of mod?.runs.values() || []) { try { e.orch?.stop?.(); } catch { /* over */ } }
  await Promise.allSettled([...(mod?.runs.values() || [])].map((e) => e.launch));
  if (mod?.server) {
    await Promise.race([
      new Promise((r) => { mod.server.close(r); mod.server.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  for (const [k, v] of Object.entries(prevEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  closeDbForTests();
  for (const d of [homeDir, osHome]) await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

test('the picker lists git projects only', async () => {
  const r = await req('GET', '/api/refinery/projects');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.projects, [{ key: projectKey, name: 'rf-git' }]);
});

test('PUT project then the board shows it; an unknown key is 400', async () => {
  const bad = await req('PUT', '/api/refinery/features/8/project', { project: 'nope', mode: 'dev' });
  assert.deepEqual([bad.status, bad.body.error], [400, 'No such project in Worca.']);
  const before = changes();
  const ok = await req('PUT', '/api/refinery/features/8/project', { project: projectKey, mode: 'dev' });
  assert.equal(ok.status, 200);
  assert.deepEqual((await card()).project, { key: projectKey, name: 'rf-git' });
  await waitFor(() => changes() > before, 'the broadcast');
});

test('the preview returns the text, where it starts from and the default workflow', async () => {
  const r = await req('GET', '/api/refinery/features/8/tasks/T-8-1/run-text?note=Mind%20the%20callers');
  assert.equal(r.status, 200);
  assert.match(r.body.prompt, /^# T-8-1: /);
  assert.match(r.body.prompt, /## Note from Developer\nMind the callers/);
  assert.deepEqual([r.body.startsFrom, r.body.sourceBranch, r.body.workflowId, r.body.earlier], ["the project's current branch", null, 'wf_auto', []]);
  assert.equal((await req('GET', '/api/refinery/features/8/tasks/T-8-9/run-text')).status, 404);
});

test('a refusal from the run handler answers its status and words, and stores nothing', async () => {
  const r = await start('T-8-1', { workflowId: 'wf_nope' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'RUN_REFUSED');
  assert.match(r.body.error, /wf_nope/);
  assert.equal(stored().tasks[0].run, undefined);
  const early = await start('T-8-2');
  assert.deepEqual([early.status, early.body.code, early.body.ids], [409, 'EARLIER_NOT_DONE', ['T-8-1']]);
});

test('a start reaches the run handler; the board follows the mock run to done without a second request', async () => {
  const r = await start('T-8-1');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const first = r.body.features.find((f) => f.n === 8).tasks[0].run;
  assert.ok(['starting', 'running'].includes(first.status), first.status);
  const entry = mod.runs.get(first.runId);
  assert.ok(entry, 'the run is the server\'s');

  // It parks at a question: "Waiting for you", told by a broadcast, never stored.
  await waitFor(() => entry.pendingQuestion, 'a question');
  await waitFor(() => {
    const asked = frames.findIndex((m) => m.type === 'question' && m.runId === first.runId);
    return asked >= 0 && frames.slice(asked + 1).some((m) => m.type === 'refinery-changed');
  }, 'a broadcast for the question');
  const waiting = (await card()).tasks[0];
  assert.equal(waiting.live.waiting, true);
  assert.equal(waiting.live.href, `#running/${first.runId}`);
  assert.ok(Object.hasOwn(waiting.live, 'costUsd'));
  assert.ok(waiting.run.pipelineId, 'a pipeline row appeared');
  assert.ok(!readFileSync(boardFile, 'utf8').includes('"live"'));

  const before = changes();
  let answered = null;
  await waitFor(async () => {
    const pq = entry.pendingQuestion;
    if (pq && pq.id !== answered) { answered = pq.id; await answer(entry); }
    return stored().tasks[0].done;
  }, 'the task to be done');
  await waitFor(() => changes() > before, 'the broadcast');
  const t = (await card()).tasks[0];
  assert.equal(t.done.how, 'run');
  assert.ok(t.run.branch, 'the run\'s own branch');
  assert.equal(t.run.status, 'done');
  await entry.launch;
});

test('done by hand on the second task; "Work is done" moves the card to Verify', async () => {
  const early = await req('POST', '/api/refinery/features/8/gates/finish-build', { mode: 'dev' });
  assert.equal(early.status, 422);
  assert.deepEqual(early.body.checks.map((c) => c.key), ['tasks-done']);
  const blank = await req('POST', '/api/refinery/features/8/tasks/T-8-2/done', { mode: 'dev', note: '' });
  assert.equal(blank.status, 400);
  assert.equal((await req('POST', '/api/refinery/features/8/tasks/T-8-2/done', { mode: 'dev', note: 'In the console' })).status, 200);
  const auto = await req('POST', '/api/refinery/features/8/auto', { mode: 'po', on: true });
  assert.equal(auto.status, 403);
  const on = await req('POST', '/api/refinery/features/8/auto', { mode: 'dev', on: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.features.find((f) => f.n === 8).autoOff.why, 'No task is left.');
  const passed = await req('POST', '/api/refinery/features/8/gates/finish-build', { mode: 'dev' });
  assert.equal(passed.status, 200);
  assert.equal(passed.body.features.find((f) => f.n === 8).stage, 'verify');
});

test('A-round: Verify, Fix in Build, a fix run, Verify again, Validate, Done', async () => {
  const rec = (id, body, mode = 'dev') => req('POST', `/api/refinery/features/8/requirements/${id}/result`, { mode, ...body });
  const at = async () => (await card());
  assert.equal((await rec('SWR-8-1', { outcome: 'failed', evidence: '' })).status, 400);
  const bad = await rec('SWR-8-1', { outcome: 'accepted', evidence: 'x' });
  assert.equal(bad.status, 400);
  assert.equal((await rec('SWR-8-1', { outcome: 'passed', evidence: 'x' }, 'po')).status, 403);
  assert.equal((await rec('SWR-8-1', { outcome: 'failed', evidence: 'It accepts two ids.' })).status, 200);
  assert.equal((await rec('SWR-8-2', { outcome: 'passed', evidence: 'One transaction.' })).status, 200);
  const early = await req('POST', '/api/refinery/features/8/gates/finish-verify', { mode: 'dev' });
  assert.equal(early.status, 422);
  assert.deepEqual(early.body.checks.map((c) => c.key), ['failed']);
  const fix = await req('POST', '/api/refinery/features/8/fix', { mode: 'dev', ids: ['SWR-8-1'] });
  assert.equal(fix.status, 200);
  assert.deepEqual([(await at()).stage, (await at()).tasks.at(-1).id], ['build', 'T-8-3']);
  const r = await start('T-8-3');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const run = r.body.features.find((f) => f.n === 8).tasks[2].run;
  assert.equal(run.sourceBranch, stored().tasks[0].run.branch, 'it starts from the branch of the last task done by a run');
  const entry = mod.runs.get(run.runId);
  let answered = null;
  await waitFor(async () => {
    const pq = entry.pendingQuestion;
    if (pq && pq.id !== answered) { answered = pq.id; await answer(entry); }
    return stored().tasks[2].done;
  }, 'the fix task to be done');
  await entry.launch;
  assert.equal((await req('POST', '/api/refinery/features/8/gates/finish-build', { mode: 'dev' })).status, 200);
  const stateOf = async (id) => (await at()).requirements.find((x) => x.id === id);
  assert.equal((await stateOf('SWR-8-1')).result.outcome, 'failed');
  assert.equal((await req('POST', '/api/refinery/features/8/gates/finish-verify', { mode: 'dev' })).status, 422, 'the fixed requirement is to check again');
  assert.equal((await rec('SWR-8-1', { outcome: 'passed', evidence: 'Refused now.' })).status, 200);
  assert.equal((await rec('SWR-8-2', { outcome: 'passed', evidence: 'Still one transaction.' })).status, 200);
  assert.equal((await req('POST', '/api/refinery/features/8/gates/finish-verify', { mode: 'dev' })).status, 200);
  const noGaps = await rec('STR-8-1', { outcome: 'accepted', evidence: '' }, 'po');
  assert.equal(noGaps.status, 200);
  assert.equal((await req('POST', '/api/refinery/features/8/gates/accept', { mode: 'po' })).status, 200);
  assert.equal((await at()).stage, 'done');
});

test('a gap changed since the PO looked answers GAPS_CHANGED', async () => {
  const r = await req('POST', '/api/refinery/features/6/requirements/STR-6-1/result', { mode: 'po', outcome: 'accepted', gaps: [] });
  assert.deepEqual([r.status, r.body.code], [409, 'GAPS_CHANGED']);
});

test('with the flag off the routes answer 404', async () => {
  process.env.WORCA_FLAGS = '-refinery';
  try {
    const calls = [
      ['GET', '/api/refinery/projects'],
      ['PUT', '/api/refinery/features/8/project', { mode: 'dev' }],
      ['GET', '/api/refinery/features/8/tasks/T-8-1/run-text'],
      ['POST', '/api/refinery/features/8/tasks/T-8-1/start', { mode: 'dev' }],
      ['POST', '/api/refinery/features/8/tasks/T-8-1/done', { mode: 'dev' }],
      ['POST', '/api/refinery/features/8/auto', { mode: 'dev', on: true }],
      ['POST', '/api/refinery/features/8/requirements/SWR-8-1/result', { mode: 'dev' }],
      ['POST', '/api/refinery/features/8/fix', { mode: 'dev' }],
      ['POST', '/api/refinery/features/8/send-back', { mode: 'po' }],
    ];
    for (const [method, path, body] of calls) {
      const r = await req(method, path, body);
      assert.deepEqual([r.status, r.body], [404, { error: 'not found' }], `${method} ${path}`);
    }
  } finally { process.env.WORCA_FLAGS = 'refinery'; }
});

test('the answer route: flag off 404, PO 403, a feature before Ready 409, a good answer 200', async () => {
  const url = '/api/refinery/features/10/questions/Q-10-1/answer';
  process.env.WORCA_FLAGS = '-refinery';
  try {
    const off = await req('POST', url, { mode: 'dev', text: 'CSV' });
    assert.deepEqual([off.status, off.body], [404, { error: 'not found' }]);
  } finally { process.env.WORCA_FLAGS = 'refinery'; }
  const before = changes();
  const po = await req('POST', url, { mode: 'po', text: 'CSV' });
  assert.equal(po.status, 403);
  const early = await req('POST', '/api/refinery/features/15/questions/Q-15-1/answer', { mode: 'dev', text: 'CSV' });
  assert.equal(early.status, 409);
  assert.equal(changes(), before);
  const ok = await req('POST', url, { mode: 'dev', text: 'CSV' });
  assert.equal(ok.status, 200);
  const q = ok.body.features.find((f) => f.n === 10).questions.find((x) => x.id === 'Q-10-1');
  assert.equal(q.answer.text, 'CSV');
  await waitFor(() => changes() > before, 'a refinery-changed frame');
  const stored10 = JSON.parse(readFileSync(boardFile, 'utf8')).features.find((f) => f.n === 10);
  assert.equal(stored10.questions.find((x) => x.id === 'Q-10-1').answer.text, 'CSV');
});

test('the sample routes: flag off 404; removing leaves the added card, adding puts the sample back beside it', async () => {
  process.env.WORCA_FLAGS = '-refinery';
  try {
    for (const method of ['POST', 'DELETE']) assert.equal((await req(method, '/api/refinery/sample')).status, 404, method);
  } finally { process.env.WORCA_FLAGS = 'refinery'; }
  const added = (await req('POST', '/api/refinery/features', { mode: 'po', title: 'Mine' })).body.features.at(-1);
  const own = (r) => r.body.features.filter((f) => f.n > 15).map((f) => f.title);
  const gone = await req('DELETE', '/api/refinery/sample', { mode: 'po' });
  assert.equal(gone.status, 200);
  assert.deepEqual([gone.body.features.filter((f) => f.n <= 15), own(gone).includes(added.title)], [[], true]);
  const back = await req('POST', '/api/refinery/sample', { mode: 'po' });
  assert.deepEqual([back.status, back.body.features.filter((f) => f.n <= 15).length, own(back)], [200, 10, own(gone)]);
});
