// tools/build-refinery-tour.mjs — the data of the Refinery walkthrough. Plays one story (a password reset, from a need to
// an accepted feature) through the real Refinery store in a temporary home with a fixed clock, takes a snapshot at each
// moment a step shows, and writes ui/public/refinery/tour-data.mjs. A refused write stops the build with its message.
//
// Run: `node tools/build-refinery-tour.mjs` (writes) / `node tools/build-refinery-tour.mjs --check` (compares)

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mock } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../ui/public/refinery/tour-data.mjs', import.meta.url));
const START = Date.parse('2026-12-01T08:00:00.000Z');
const PO = { mode: 'po', who: 'Maria' };
const DEV = { mode: 'dev', who: 'Ivan' };

const requirement = (level, ref, statement, rest) => ({ op: 'add_requirement', ref, level, statement, ...rest });
const stakeholder = (ref, statement, acceptance, source, rationale, priority = 'High') =>
  requirement('stakeholder', ref, statement, { acceptance, source, rationale, priority, derivesFrom: ['br'] });
const software = (n, ref, from, statement, criterion, rest = {}) =>
  requirement('software', ref, statement, { criterion, method: 'Test', rationale: 'Needed to meet the stakeholder requirement.',
    difficulty: 'Medium', risk: 'Low', priority: 'High', derivesFrom: [`STR-${n}-${from}`], ...rest });

/** The four proposals of the story, as Chat would send them. `n` is the example's number. */
function proposals(n) {
  return {
    po: { summary: 'The requirements from our interview', changes: [
      requirement('business', 'br', 'The organisation shall let a person with a forgotten password regain access without calling support.',
        { priority: 'High', risk: 'Low', source: 'Support lead', rationale: 'Forgotten passwords are the most common reason for a support call.' }),
      stakeholder('s1', 'A registered person shall be able to set a new password through a link sent by email.',
        'A person with a registered address opens the link, sets a new password and signs in with the new password.', 'Support lead', 'People read email without being signed in.'),
      stakeholder('s2', 'A reset link shall stop working 30 minutes after the link was sent.',
        'A link opened 31 minutes after sending shows that the link has expired.', 'Security officer', 'An old link in a mailbox is a way in for somebody else.'),
      stakeholder('s3', 'A person shall receive the reset email in the language of their profile.',
        'Accounts set to English, German and Bulgarian each receive the email in that language.', 'Customer care', 'A third of the customers do not read English.', 'Medium'),
    ] },
    fix: { summary: 'A measurable arrival time', changes: [{ op: 'edit_requirement', id: `STR-${n}-4`, set: {
      statement: 'A person shall receive the reset email within 60 seconds of asking for a reset.',
      acceptance: 'In 20 test requests the email arrives within 60 seconds each time.' } }] },
    dev: { summary: 'Software requirements for the password reset', changes: [
      software(n, 'w1', 1, 'The account service shall email a single-use reset link to the registered address on request.', 'A test requests a reset and finds one email with one link that works once.'),
      software(n, 'w2', 2, 'The account service shall refuse a reset link that is older than 30 minutes.', 'A test opens a link 31 minutes after sending and gets the expired page.', { risk: 'Medium' }),
      software(n, 'w3', 3, 'The mail service shall render the reset email in the language stored in the profile.', 'A test renders the email for English, German and Bulgarian.', { priority: 'Medium', difficulty: 'Low' }),
      software(n, 'w4', 4, 'The mail service shall hand the reset email to the mail provider within 10 seconds of the request.', 'A load test with 100 requests per minute stays under 10 seconds.', { type: 'Performance', priority: 'Medium' }),
    ] },
    plan: { summary: 'Three tasks that cover every software requirement', changes: [
      { op: 'add_task', ref: 't1', title: 'Send a single-use reset link', description: 'Add the request form, the single-use token and the email that carries the link.', size: 'M', satisfies: [`SWR-${n}-1`, `SWR-${n}-4`] },
      { op: 'add_task', ref: 't2', title: 'Expire reset links after 30 minutes', description: 'Store when a link was sent, refuse older ones and show the expired page.', size: 'S', satisfies: [`SWR-${n}-2`] },
      { op: 'add_task', ref: 't3', title: 'Translate the reset email', description: 'Pick the email text by the language of the profile.', size: 'S', satisfies: [`SWR-${n}-3`] },
    ] },
  };
}

const RESULTS = {
  passed1: 'reset-link.test: one email, the link works once and is refused the second time.',
  failed2: 'A link opened after 45 minutes still set a new password.',
  passed4: 'Load test with 100 requests per minute: the slowest email was handed over after 4 seconds.',
  gap3: 'English and German work. The Bulgarian text is not translated yet.',
  passed2: 'reset-expiry.test: the link is refused after 31 minutes and the expired page shows.',
  accepted1: 'Tried it with my own account.',
  accepted3: 'Fine for the first release. Bulgarian follows in January.',
};

const BRANCHES = ['send-reset-link', 'expire-reset-links', 'translate-reset-email', 'fix-reset-expiry'];

/** @returns {Promise<{n: number, others: object[], frames: Record<string, object>, cards: Record<string, object>}>} */
export async function buildTour() {
  const previous = process.env.WORCA_HOME;
  const home = mkdtempSync(join(tmpdir(), 'worca-refinery-tour-'));
  process.env.WORCA_HOME = home;
  mock.timers.enable({ apis: ['Date'], now: START });
  try {
    const store = await import('../src/core/refinery/store.mjs');
    const { previewProposal, validateProposal } = await import('../src/shared/refinery/proposal.mjs');
    const { sourceOf } = await import('../src/shared/refinery/progress.mjs');
    const others = structuredClone(store.listFeatures());
    const frames = {};
    const cards = {};
    let n = null;
    let now = START;
    /** Every write happens a minute after the one before, so "newer" is never a tie. */
    const at = (fn) => { now += 60_000; mock.timers.setTime(now); return fn(); };
    const feature = () => structuredClone(store.listFeatures().find((f) => f.n === n));
    const frame = (key) => { frames[key] = feature(); };
    const propose = (key, who) => {
      const f = feature();
      const result = validateProposal(f, { feature: n, ...proposals(n)[key] }, { who: () => who });
      if (!result.ok) throw new Error(`Proposal ${key} refused: ${result.errors.join(' ')}`);
      const stored = previewProposal(f, result);
      const { written } = at(() => store.applyProposal(n, stored, { who }));
      cards[key] = { ...stored, written };
    };
    const gate = (key, as) => at(() => store.passGate(n, key, as));
    const result = (id, outcome, evidence, as, gaps) => at(() => store.recordResult(n, id, { outcome, evidence, gaps, ...as }));
    const news = (id, runId, patch) => {
      const { changed } = at(() => store.recordRunEvent(n, id, { runId }, patch));
      if (!changed) throw new Error(`The run of ${id} took no news: ${JSON.stringify(patch)}`);
    };
    const run = (i, whileRunning) => {
      const id = `T-${n}-${i}`;
      const runId = `4e7c10a${i}`;   // the page shows the first eight characters
      const from = sourceOf(feature(), id).sourceBranch;
      at(() => store.recordStart(n, id, { runId, status: 'starting', workflowId: 'wf_default', sourceBranch: from, startedBy: DEV.who, startedAt: new Date().toISOString() }, { who: DEV.who }));
      news(id, runId, { status: 'running', pipelineId: runId, branch: `worca/${id.toLowerCase()}-${BRANCHES[i - 1]}` });
      whileRunning?.();
      news(id, runId, { status: 'done' });
    };

    n = at(() => store.createFeature({ title: 'Reset a forgotten password', need: 'People who forget their password call support and wait up to a day. They want to get back in by themselves.', who: PO.who })).n;
    frame('need');
    propose('po', PO.who);
    frame('drafted');
    at(() => store.addRequirement(n, { level: 'stakeholder', ...PO, type: 'Performance', priority: 'Medium', statement: 'The reset email shall arrive quickly.',
      acceptance: 'The email arrives quickly in a test.', source: 'Support lead', rationale: 'People wait at the sign-in page for the email.', derivesFrom: [`BR-${n}-1`] }));
    frame('vague');
    propose('fix', PO.who);
    frame('fixed');
    gate('agree-stakeholder', PO);
    frame('agreed-po');
    gate('pick-up', DEV);
    frame('picked');
    propose('dev', DEV.who);
    frame('derived');
    gate('agree-software', DEV);
    frame('agreed-dev');
    propose('plan', DEV.who);
    frame('planned');
    gate('create-tasks', DEV);
    at(() => store.setProject(n, { project: 'web-shop', startBranch: 'main', ...DEV }, { lookup: (k) => (k === 'web-shop' ? { key: 'web-shop', name: 'web-shop', vcs: 'git' } : null) }));
    frame('build');
    at(() => store.setAuto(n, { on: true, actor: null, ...DEV }));
    run(1, () => frame('running'));
    run(2);
    run(3);
    frame('built');
    gate('finish-build', DEV);
    frame('verify');
    result(`SWR-${n}-1`, 'passed', RESULTS.passed1, DEV);
    frame('verify-1');
    result(`SWR-${n}-2`, 'failed', RESULTS.failed2, DEV);
    result(`SWR-${n}-4`, 'passed', RESULTS.passed4, DEV);
    frame('before-gap');
    result(`SWR-${n}-3`, 'gap', RESULTS.gap3, DEV);
    frame('gap');
    at(() => store.fixInBuild(n, { ids: [`SWR-${n}-2`], ...DEV }));
    frame('fixing');
    run(4);
    gate('finish-build', DEV);
    frame('verify-again');
    result(`SWR-${n}-2`, 'passed', RESULTS.passed2, DEV);
    frame('verified');
    gate('finish-verify', DEV);
    frame('validate');
    result(`STR-${n}-1`, 'accepted', RESULTS.accepted1, PO);
    result(`STR-${n}-2`, 'accepted', '', PO);
    result(`STR-${n}-4`, 'accepted', '', PO);
    frame('accepting');
    result(`STR-${n}-3`, 'accepted', RESULTS.accepted3, PO, [`SWR-${n}-3`]);
    frame('accepted');
    gate('accept', PO);
    frame('done');
    return { n, others, frames, cards };
  } finally {
    mock.timers.reset();
    if (previous === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  }
}

/** The text of ui/public/refinery/tour-data.mjs for `data`: one snapshot per line. */
export function tourSource(data) {
  const lines = (obj) => Object.entries(obj).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  return [
    '// GENERATED by tools/build-refinery-tour.mjs: do not edit. Rebuild: node tools/build-refinery-tour.mjs',
    'export const TOUR_DATA = {',
    `  "n": ${JSON.stringify(data.n)},`,
    `  "others": ${JSON.stringify(data.others)},`,
    '  "frames": {', ...lines(data.frames), '  },',
    '  "cards": {', ...lines(data.cards), '  },',
    '};',
    '',
  ].join('\n');
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = tourSource(await buildTour());
  if (process.argv.includes('--check')) {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* missing: out of date */ }
    if (current !== text) {
      console.error('ui/public/refinery/tour-data.mjs is out of date. Rebuild it: node tools/build-refinery-tour.mjs');
      process.exit(1);
    }
  } else writeFileSync(OUT, text);
}
