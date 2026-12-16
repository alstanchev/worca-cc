// tools/build-refinery-walkthrough.mjs — the data of the Refinery walkthrough. Plays its path (a password reset, from a
// need to an accepted feature) through the real Refinery store in a temporary home with a fixed clock, starting from a
// board file with no features, takes the board after every write and writes ui/public/refinery/walkthrough-data.mjs.
// A refused write stops the build with its message.
//
// Run: `node tools/build-refinery-walkthrough.mjs` (writes) / `node tools/build-refinery-walkthrough.mjs --check` (compares)

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mock } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../ui/public/refinery/walkthrough-data.mjs', import.meta.url));
const START = Date.parse('2026-12-01T08:00:00.000Z');
const PO = { mode: 'po', who: 'Maria' };
const DEV = { mode: 'dev', who: 'Ivan' };
const RUN_ID = '4e7c10a1';
const PROJECT = { key: 'web-shop', name: 'web-shop' };

const BUSINESS = { op: 'add_requirement', level: 'business', ref: 'br',
  statement: 'The shop shall let a person who forgot the password sign in again without a call to support.',
  source: 'Support lead', rationale: 'Password calls take a large share of the support time.', priority: 'High' };
const stakeholder = (statement, acceptance) => ({ op: 'add_requirement', level: 'stakeholder', derivesFrom: ['br'], statement, acceptance,
  source: 'Support lead', rationale: 'Forgotten passwords are the most common reason for a support call.', priority: 'High' });

/** What Chat proposes: `interview` is talked over and proposed again as `revised`; every other one is applied. */
const PROPOSALS = {
  interview: { summary: 'One business and one stakeholder requirement.', changes: [BUSINESS, stakeholder(
    'A registered person shall be able to set a new password through a link sent by email.',
    'A person opens the link, sets a new password and signs in with the new password.')] },
  revised: { summary: 'The email now has to arrive within one minute.', changes: [BUSINESS, stakeholder(
    'A registered person shall be able to set a new password through a link sent by email within one minute.',
    'A person asks for a link, gets the email within one minute and signs in with a new password.')] },
  derive: { summary: 'One system and one software requirement.', changes: [
    { op: 'add_requirement', level: 'system', ref: 'sy', derivesFrom: ['STR-1-1'],
      statement: 'The shop shall email a single-use reset link to the registered address within one minute of the request.', method: 'Demonstration',
      criterion: 'A person asks for a reset and receives one email with one link within one minute.', rationale: 'The link proves that the person owns the address.',
      difficulty: 'Medium', risk: 'Low', priority: 'High' },
    { op: 'add_requirement', level: 'software', derivesFrom: ['sy'],
      statement: 'The account service shall refuse a reset link that is older than 30 minutes.', method: 'Test',
      criterion: 'A test opens a link 31 minutes after sending and gets the expired page.', rationale: 'An old link in a mailbox is a way in for somebody else.',
      difficulty: 'Low', risk: 'Low', priority: 'High' },
  ] },
  tasks: { summary: 'One task for the software requirement.', changes: [{ op: 'add_task', title: 'Send reset links that expire',
    description: 'Send a single-use link by email and refuse it after 30 minutes.', size: 'M', satisfies: ['SWR-1-1'] }] },
};

/** @returns {Promise<{boards: Record<string, object[]>, cards: Record<string, object>, question: object, runText: object, projects: object[], workflows: object[]}>} */
export async function buildWalkthrough() {
  const previous = process.env.WORCA_HOME;
  const home = mkdtempSync(join(tmpdir(), 'worca-refinery-walkthrough-'));
  process.env.WORCA_HOME = home;
  mock.timers.enable({ apis: ['Date'], now: START });
  try {
    // A missing board file means the sample board: the path starts from a board that exists and is empty.
    mkdirSync(join(home, '.worca-cc'), { recursive: true });
    writeFileSync(join(home, '.worca-cc', 'refinery.json'), JSON.stringify({ version: 1, next: 1, features: [] }));
    const store = await import('../src/core/refinery/store.mjs');
    const { previewStart } = await import('../src/core/refinery/work.mjs');
    const { previewProposal, validateProposal } = await import('../src/shared/refinery/proposal.mjs');
    const { sourceOf } = await import('../src/shared/refinery/progress.mjs');
    const boards = { empty: structuredClone(store.listFeatures()) };
    if (boards.empty.length) throw new Error('The board the walkthrough starts from is not empty.');
    const cards = {};
    let now = START;
    /** Every write happens a minute after the one before, so "newer" is never a tie. */
    const at = (fn) => { now += 60_000; mock.timers.setTime(now); return fn(); };
    const feature = () => structuredClone(store.listFeatures()[0]);
    const board = (key, fn) => { at(fn); boards[key] = structuredClone(store.listFeatures()); };
    const propose = (card, who) => {
      const f = feature();
      const result = validateProposal(f, { feature: 1, ...PROPOSALS[card] }, { who: () => who });
      if (!result.ok) throw new Error(`Proposal ${card} refused: ${result.errors.join(' ')}`);
      return previewProposal(f, result);
    };
    const apply = (key, card, who) => {
      const stored = propose(card, who);
      board(key, () => { cards[card] = { ...stored, written: store.applyProposal(1, stored, { who }).written }; });
    };
    const gate = (key, gateKey, as) => board(key, () => store.passGate(1, gateKey, as));
    const result = (key, id, outcome, evidence, as, gaps) => board(key, () => store.recordResult(1, id, { outcome, evidence, gaps, ...as }));

    board('need', () => store.createFeature({ title: 'Reset a forgotten password', need: 'People who forget their password call support and wait up to a day.', who: PO.who }));
    cards.interview = propose('interview', PO.who);
    apply('stakeholder', 'revised', PO.who);
    gate('ready', 'agree-stakeholder', PO);
    gate('software', 'pick-up', DEV);
    apply('derived', 'derive', DEV.who);
    gate('plan', 'agree-software', DEV);
    board('project', () => store.setProject(1, { project: PROJECT.key, startBranch: 'main', ...DEV }, { lookup: (k) => (k === PROJECT.key ? { ...PROJECT, vcs: 'git' } : null) }));
    apply('tasked', 'tasks', DEV.who);
    gate('build', 'create-tasks', DEV);
    const runText = await previewStart(1, 'T-1-1', { note: '' }, { who: DEV.who }, { projectDir: async () => '/web-shop', defaultWorkflow: async () => 'wf_default' });
    board('running', () => store.recordStart(1, 'T-1-1', { runId: RUN_ID, pipelineId: RUN_ID, status: 'running', workflowId: 'wf_default',
      sourceBranch: sourceOf(feature(), 'T-1-1').sourceBranch, startedBy: DEV.who, startedAt: new Date().toISOString() }, { who: DEV.who }));
    board('built', () => {
      const { changed } = store.recordRunEvent(1, 'T-1-1', { runId: RUN_ID }, { status: 'done' });
      if (!changed) throw new Error('The run of T-1-1 took no news.');
    });
    gate('verify', 'finish-build', DEV);
    result('syr', 'SYR-1-1', 'passed', 'One email with one link arrived after 20 seconds.', DEV);
    result('swr', 'SWR-1-1', 'passed', 'The link was refused after 31 minutes.', DEV);
    gate('validate', 'finish-verify', DEV);
    result('accepted', 'STR-1-1', 'accepted', 'Tried it with my own account.', PO, []);
    gate('done', 'accept', PO);
    return {
      boards, cards, runText, projects: [PROJECT], workflows: [{ id: 'wf_default', name: 'Default' }],
      question: { question: 'How should people get back in?', suggested: 'With a link sent to their email address.' },
      discuss: 'the email has to arrive within one minute.',
    };
  } finally {
    mock.timers.reset();
    if (previous === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  }
}

/** The text of ui/public/refinery/walkthrough-data.mjs for `data`: one state per line. */
export function walkthroughSource(data) {
  const lines = (obj) => Object.entries(obj).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  return [
    '// GENERATED by tools/build-refinery-walkthrough.mjs: do not edit. Rebuild: node tools/build-refinery-walkthrough.mjs',
    'export const WALKTHROUGH_DATA = {',
    '  "boards": {', ...lines(data.boards), '  },',
    '  "cards": {', ...lines(data.cards), '  },',
    ...['question', 'discuss', 'runText', 'projects', 'workflows'].map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(data[k])},`),
    '};',
    '',
  ].join('\n');
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = walkthroughSource(await buildWalkthrough());
  if (process.argv.includes('--check')) {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* missing: out of date */ }
    if (current !== text) {
      console.error('ui/public/refinery/walkthrough-data.mjs is out of date. Rebuild it: node tools/build-refinery-walkthrough.mjs');
      process.exit(1);
    }
  } else writeFileSync(OUT, text);
}
