// The walkthrough's data: walkthrough-data.mjs is what tools/build-refinery-walkthrough.mjs makes by playing the path
// through the real Refinery store, starting from a board with no features.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildWalkthrough, walkthroughSource } from '../tools/build-refinery-walkthrough.mjs';

const file = fileURLToPath(new URL('../ui/public/refinery/walkthrough-data.mjs', import.meta.url));
const load = async () => (await import('../ui/public/refinery/walkthrough-data.mjs')).WALKTHROUGH_DATA;

test('the committed file equals a new build', async () => {
  assert.equal(walkthroughSource(await buildWalkthrough()), readFileSync(file, 'utf8'),
    'ui/public/refinery/walkthrough-data.mjs is out of date. Rebuild it: node tools/build-refinery-walkthrough.mjs');
});

test('it starts from a board with no features, and number 1 is the only card after', async () => {
  const { boards } = await load();
  assert.deepEqual(boards.empty, []);
  const stages = [['need', 'need'], ['stakeholder', 'stakeholder'], ['ready', 'ready'], ['software', 'software'], ['derived', 'software'],
    ['plan', 'plan'], ['project', 'plan'], ['tasked', 'plan'], ['build', 'build'], ['running', 'build'], ['built', 'build'], ['verify', 'verify'],
    ['syr', 'verify'], ['swr', 'verify'], ['validate', 'validate'], ['accepted', 'validate'], ['done', 'done']];
  assert.deepEqual(Object.keys(boards), ['empty', ...stages.map(([k]) => k)]);
  for (const [key, stage] of stages) {
    assert.equal(boards[key].length, 1, key);
    assert.equal(boards[key][0].n, 1, key);
    assert.equal(boards[key][0].stage, stage, key);
  }
});

test('the mock text is the agreed one', async () => {
  const { boards, question, projects } = await load();
  const f = boards.done[0];
  assert.equal(f.title, 'Reset a forgotten password');
  assert.equal(f.need, 'People who forget their password call support and wait up to a day.');
  assert.deepEqual(question, { question: 'How should people get back in?', suggested: 'With a link sent to their email address.' });
  const pick = (id, keys) => { const r = f.requirements.find((x) => x.id === id); return Object.fromEntries(keys.map((k) => [k, r[k]])); };
  assert.deepEqual(f.requirements.map((r) => r.id), ['BR-1-1', 'STR-1-1', 'SYR-1-1', 'SWR-1-1']);
  assert.deepEqual(pick('BR-1-1', ['statement', 'source', 'rationale', 'priority', 'derivesFrom']), {
    statement: 'The shop shall let a person who forgot the password sign in again without a call to support.',
    source: 'Support lead', rationale: 'Password calls take a large share of the support time.', priority: 'High', derivesFrom: [] });
  assert.deepEqual(pick('STR-1-1', ['statement', 'acceptance', 'source', 'rationale', 'priority', 'derivesFrom']), {
    statement: 'A registered person shall be able to set a new password through a link sent by email within one minute.',
    acceptance: 'A person asks for a link, gets the email within one minute and signs in with a new password.',
    source: 'Support lead', rationale: 'Forgotten passwords are the most common reason for a support call.', priority: 'High', derivesFrom: ['BR-1-1'] });
  assert.deepEqual(pick('SYR-1-1', ['statement', 'method', 'criterion', 'rationale', 'difficulty', 'risk', 'priority', 'derivesFrom']), {
    statement: 'The shop shall email a single-use reset link to the registered address within one minute of the request.', method: 'Demonstration',
    criterion: 'A person asks for a reset and receives one email with one link within one minute.', rationale: 'The link proves that the person owns the address.',
    difficulty: 'Medium', risk: 'Low', priority: 'High', derivesFrom: ['STR-1-1'] });
  assert.deepEqual(pick('SWR-1-1', ['statement', 'method', 'criterion', 'rationale', 'difficulty', 'risk', 'priority', 'derivesFrom']), {
    statement: 'The account service shall refuse a reset link that is older than 30 minutes.', method: 'Test',
    criterion: 'A test opens a link 31 minutes after sending and gets the expired page.', rationale: 'An old link in a mailbox is a way in for somebody else.',
    difficulty: 'Low', risk: 'Low', priority: 'High', derivesFrom: ['SYR-1-1'] });
  const t = f.tasks[0];
  assert.deepEqual([t.id, t.title, t.description, t.size, t.satisfies], ['T-1-1', 'Send reset links that expire', 'Send a single-use link by email and refuse it after 30 minutes.', 'M', ['SWR-1-1']]);
  assert.deepEqual(f.requirements.filter((r) => r.level !== 'business').map((r) => r.result.evidence), ['Tried it with my own account.', 'One email with one link arrived after 20 seconds.', 'The link was refused after 31 minutes.']);
  assert.deepEqual([f.poOwner, f.devOwner], ['Maria', 'Ivan']);
  assert.deepEqual(f.project, { key: 'web-shop', name: 'web-shop' });
  assert.equal(f.startBranch, 'main');
  assert.deepEqual(projects, [{ key: 'web-shop', name: 'web-shop' }]);
});

test('every card says what Apply writes, and the run text is the task\'s', async () => {
  const { cards, runText } = await load();
  assert.deepEqual(Object.keys(cards), ['interview', 'revised', 'derive', 'tasks']);
  assert.equal(Object.hasOwn(cards.interview, 'written'), false, 'it is talked over, never applied');
  assert.deepEqual(cards.interview.changes.map((c) => c.id), ['BR-1-1', 'STR-1-1']);
  assert.deepEqual(cards.revised.written, ['BR-1-1', 'STR-1-1']);
  assert.deepEqual(cards.derive.written, ['SYR-1-1', 'SWR-1-1']);
  assert.deepEqual(cards.tasks.written, ['T-1-1']);
  assert.equal(runText.workflowId, 'wf_default');
  assert.match(runText.prompt, /Send reset links that expire/);
});

test('a build leaves the env, the clock and the temp dir as it found them, and two builds are equal', async () => {
  const home = process.env.WORCA_HOME;
  const homes = () => readdirSync(tmpdir()).filter((x) => x.startsWith('worca-refinery-walkthrough-')).length;
  const before = homes();
  const t0 = Date.now();
  const a = await buildWalkthrough();
  assert.equal(process.env.WORCA_HOME, home);
  assert.ok(Math.abs(Date.now() - t0) < 120_000, 'the clock is the real one again');
  assert.equal(homes(), before, 'the temporary home is gone');
  assert.deepEqual(a, await buildWalkthrough());
});
