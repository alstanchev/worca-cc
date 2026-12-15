// src/core/refinery/seed.mjs — Refinery (proof of concept): the sample board, one card or more per column. Three
// cards carry a deliberate gap so the checks have something to say: #12 (vague wording), #10 (no verification
// method, one stakeholder requirement nothing derives from) and #9 (a software requirement with no task).

import { LEVELS, STAGES } from '../../shared/refinery/model.mjs';

const PO = 'Maria (PO)';
const DEV = 'Ivan (Developer)';
const at = (stage) => STAGES.findIndex((s) => s.key === stage);
const prefix = (level) => LEVELS.find((l) => l.key === level).prefix;

/** One feature. `br`, `str`, `swr` are lists of [statement, fields]; `from` in fields names parents by number. */
function feature(n, title, need, stage, { br = [], str = [], swr = [], tasks = [], questions = [] } = {}) {
  const requirements = [];
  const add = (level, rows, base, parentLevel) => rows.forEach(([statement, extra = {}], i) => {
    const { from, ...fields } = extra;
    const parents = parentLevel ? (from || [1]).map((k) => `${prefix(parentLevel)}-${n}-${k}`) : [];
    let status = 'draft';
    if (base.mode === 'po' && at(stage) >= at('ready')) status = 'agreed';
    if (base.mode === 'dev' && at(stage) >= at('plan')) status = 'agreed';
    if (level === 'software' && at(stage) >= at('validate')) status = 'verified';
    if (level === 'stakeholder' && stage === 'done') status = 'validated';
    requirements.push({ id: `${prefix(level)}-${n}-${i + 1}`, level, statement, type: 'Functional', version: 1, owner: base.owner, source: base.source, priority: 'High',
      rationale: base.rationale, risk: 'Low', difficulty: base.mode === 'dev' ? 'Medium' : '', acceptance: '', method: base.mode === 'dev' ? 'Test' : '', criterion: '',
      status, derivesFrom: parents, dependsOn: [], ...fields });
  });
  add('business', br, { mode: 'po', owner: PO, source: 'Operations lead', rationale: 'Stale configuration in a test environment costs the teams a day.' }, null);
  add('stakeholder', str, { mode: 'po', owner: PO, source: 'Environment owners', rationale: 'Asked for by the environment owners in the last review.' }, 'business');
  add('software', swr, { mode: 'dev', owner: DEV, source: '', rationale: 'Needed to meet the stakeholder requirement it derives from.' }, 'stakeholder');
  // Past Build, the work is behind the card: its tasks say so.
  const done = at(stage) >= at('verify') ? { done: { how: 'hand', by: 'Sample', at: '2026-12-01T08:00:00.000Z', note: 'Sample data' } } : {};
  const taskRows = tasks.map(([t, satisfies, size = 'M'], i) => ({ id: `T-${n}-${i + 1}`, title: t, description: '', size, satisfies: satisfies.map((k) => `SWR-${n}-${k}`), ...structuredClone(done) }));
  return { n, title, need, stage, poOwner: PO, devOwner: at(stage) >= at('software') ? DEV : '',
    seq: { business: br.length, stakeholder: str.length, software: swr.length, task: tasks.length, ...(questions.length ? { question: questions.length } : {}) },
    requirements, tasks: taskRows, ...(questions.length ? { questions } : {}), events: [{ at: '2026-12-01T08:00:00.000Z', who: PO, what: 'Need added' }] };
}

export function seedFeatures() {
  return [
    feature(15, 'Shorten the review wait', 'Reviews of configuration changes wait two days on average. The retrospective asked for a shorter wait.', 'need'),
    feature(14, 'Export the audit log as CSV', 'Auditors ask for the audit log every quarter. Today somebody copies it out of the database by hand.', 'need'),
    feature(12, 'Notify owners when a snapshot fails', 'When a configuration snapshot fails, nobody finds out until a test run breaks the next morning.', 'stakeholder', {
      br: [['The operations organisation shall be informed of every failed configuration snapshot within 60 minutes.', { type: 'Performance' }]],
      str: [
        ['The team on duty shall receive a notification when a configuration snapshot fails.', { acceptance: 'A failed snapshot in the test environment produces one notification to the on-call list.' }],
        ['The notification shall name the environment and the failed step.', { acceptance: 'The notification text contains the environment name and the step name.' }],
        ['The notification shall be sent quickly and it shall be easy to read.', {}],
      ],
    }),
    feature(11, 'Retention for old snapshots', 'Snapshots are kept forever and the store is filling up. Owners still need to go back about three months.', 'ready', {
      br: [['The organisation shall keep configuration snapshots for 90 days.']],
      str: [
        ['An environment owner shall be able to restore any snapshot taken in the last 90 days.', { acceptance: 'Restoring a snapshot that is 89 days old succeeds.' }],
        ['The service shall delete a snapshot 90 days after the snapshot was taken.', { acceptance: 'A snapshot older than 90 days is absent from the snapshot list.' }],
      ],
    }),
    feature(10, 'Snapshot diff report', 'Owners cannot see what changed between two snapshots, so every failed rollout starts with a manual comparison.', 'software', {
      br: [['The organisation shall see what changed between two configuration snapshots.']],
      str: [
        ['An environment owner shall be able to compare two snapshots of one environment.', { acceptance: 'Selecting two snapshots shows a report of the differing keys.' }],
        ['The report shall list every added, removed and changed configuration key.', { acceptance: 'A prepared pair of snapshots with 3 known differences yields a report with exactly those 3 entries.' }],
        ['An environment owner shall be able to download the report as a file.', { acceptance: 'The download button delivers a file with the report content.' }],
      ],
      questions: [
        { id: 'Q-10-1', text: 'Which format should the report be downloaded in?', about: 'STR-10-1', by: PO, at: '2026-12-02T09:00:00.000Z', answer: null },
        { id: 'Q-10-2', text: 'Is a snapshot of up to 5000 keys the largest one we must handle?', about: null, by: PO, at: '2026-12-02T09:05:00.000Z',
          answer: { text: 'Yes. Larger ones are split by environment.', by: DEV, at: '2026-12-03T10:00:00.000Z' } },
      ],
      swr: [
        ['The diff service shall compute the set of added, removed and changed keys between two snapshot documents.', { from: [1, 2], criterion: 'Unit tests cover added, removed, changed and identical keys.' }],
        ['The diff endpoint shall respond within 2 s for snapshots of up to 5000 keys.', { type: 'Performance', method: '', criterion: '' }],
      ],
    }),
    feature(9, 'Expose the snapshot version through the API', 'Client teams cannot tell which snapshot an environment runs, so they ask in chat.', 'plan', {
      br: [['Client teams shall know which configuration snapshot an environment runs.']],
      str: [['A client application shall be able to read the active snapshot version of an environment.', { acceptance: 'A request for environment test-1 returns the version of the active snapshot.' }]],
      swr: [
        ['The configuration API shall return the active snapshot version for a given environment identifier.', { type: 'Interface', criterion: 'A request for a known environment returns status 200 with the version.' }],
        ['The configuration API shall answer an unknown environment identifier with status 404.', { type: 'Interface', criterion: 'A request for an unknown environment returns status 404.' }],
      ],
      tasks: [['Add the snapshot-version endpoint', [1], 'S']],
    }),
    feature(8, 'Import one snapshot per run', 'A run that imports two snapshots leaves the environment half updated when the second one fails.', 'build', {
      br: [['An environment shall never hold parts of two configuration snapshots.']],
      str: [['An import run shall apply exactly one snapshot to an environment.', { acceptance: 'A run started with two snapshots is refused before any change is made.' }]],
      swr: [
        ['The import job shall reject a request that names more than one snapshot.', { criterion: 'A request with two snapshot ids returns a validation error.' }],
        ['The import job shall apply a snapshot inside one database transaction.', { type: 'Design constraint', method: 'Inspection', criterion: 'The import code opens one transaction per run.' }],
      ],
      tasks: [['Validate the snapshot count on the import request', [1], 'S'], ['Wrap the import in one transaction', [2], 'M']],
    }),
    feature(7, 'Skip unreachable environments', 'One unreachable environment stops the nightly rollout for all the others.', 'verify', {
      br: [['A nightly rollout shall reach every reachable environment.']],
      str: [['The rollout shall continue with the next environment when one environment is unreachable.', { acceptance: 'With test-2 switched off, test-1 and test-3 still receive the snapshot.' }]],
      swr: [['The rollout job shall mark an environment as skipped after 3 failed connection attempts.', { criterion: 'An integration test with one unreachable host records that host as skipped.' }]],
      tasks: [['Skip an environment after 3 failed connections', [1], 'M']],
    }),
    feature(6, 'Rerun after a partial failure', 'After a partial failure the whole rollout has to be started again by hand.', 'validate', {
      br: [['A failed rollout shall be recoverable without repeating finished work.']],
      str: [['An operator shall be able to rerun a rollout for the failed environments only.', { acceptance: 'A rerun after a failure on test-2 touches test-2 only.' }]],
      swr: [
        ['The rollout job shall accept a list of environments to rerun.', { criterion: 'A rerun request with one environment changes that environment only.',
          result: { outcome: 'passed', evidence: 'Reran test-2 alone: test-1 and test-3 kept their snapshot.', method: 'Test', version: 1, by: DEV, at: '2026-12-02T10:00:00.000Z' } }],
        ['The rollout job shall write the name of each rerun environment to the job log.', { criterion: 'A rerun of test-2 writes one log line that names test-2.', status: 'agreed',
          result: { outcome: 'gap', evidence: 'The log line is written, but the job log is not shown in the operator page yet.', method: 'Test', version: 1, by: DEV, at: '2026-12-02T10:30:00.000Z' } }],
      ],
      tasks: [['Add the rerun list to the rollout job', [1], 'M'], ['Write the rerun environments to the job log', [2], 'S']],
    }),
    feature(5, 'Read the snapshot from the source database', 'Snapshots are typed in by hand from the source system, with mistakes every month.', 'done', {
      br: [['Configuration snapshots shall come from the source system without retyping.']],
      str: [['The service shall create a snapshot from the current state of the source database.', { acceptance: 'A new snapshot equals the source database content at that moment.',
        result: { outcome: 'accepted', evidence: '', version: 1, by: PO, at: '2026-12-02T12:00:00.000Z' } }]],
      swr: [['The snapshot job shall read every configuration table of the source database in one read transaction.', { criterion: 'A snapshot taken during concurrent writes is consistent.',
        result: { outcome: 'passed', evidence: 'Took a snapshot during 200 concurrent writes: the content matched one point in time.', method: 'Test', version: 1, by: DEV, at: '2026-12-02T11:00:00.000Z' } }]],
      tasks: [['Read the source tables in one transaction', [1], 'L']],
    }),
  ];
}
