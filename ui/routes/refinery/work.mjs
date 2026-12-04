// ui/routes/refinery/work.mjs — Refinery (proof of concept, behind its Labs switch): a card's project, starting work
// on its tasks, done by hand and running them in order. This module binds the server's run handler and run state to
// src/core/refinery/work.mjs, and builds the board every Refinery route answers with: the stored cards plus each
// run's live extras, which are never stored. The helpers board.mjs shares live here.
import { flagEnabled, requireFlag } from '../../../src/core/flags.mjs';
import { readPipelineStateById, readPrState } from '../../../src/core/artifacts.mjs';
import { readRunConfig } from '../../../src/core/config.mjs';
import { listProjects } from '../../../src/core/projects.mjs';
import { createRunSummary } from '../../../src/core/requirements/start.mjs';
import { RefineryError, listFeatures, markDone, setProject } from '../../../src/core/refinery/store.mjs';
import { bindWork, previewStart, setAutoOff, setAutoOn, startWork, syncRuns } from '../../../src/core/refinery/work.mjs';
import { SETTLED_RUN, askViewer, emitChanged, invokeStartRun, isFinishingRun, liveRunEntry, projectDirForKey } from '../../server.mjs';

const ENDED = new Set(['done', 'stopped', 'error']);

/** The server's summary of a run. A run it still lists as paused may have ended elsewhere: the saved row knows. */
function runSummary(ref) {
  const summary = createRunSummary({ liveRunEntry, readPipelineStateById, settled: SETTLED_RUN })(ref);
  if (!summary?.pipelineId || (summary.status !== 'paused' && summary.status !== 'interrupted')) return summary;
  const row = readPipelineStateById(summary.pipelineId);
  if (row?.archivedAt) return { ...summary, status: 'stopped' };
  return row && ENDED.has(row.status) ? { ...summary, status: row.status } : summary;
}

const deps = {
  startRun: (body, opts) => invokeStartRun(body, null, opts),
  projectDir: (key) => projectDirForKey(key),
  defaultWorkflow: async (dir) => (await readRunConfig(dir)).activeWorkflowId,
  runSummary,
  enabled: () => flagEnabled('refinery'),
  notify: () => emitChanged('refinery-changed'),
  finishing: ({ pipelineId }) => !!pipelineId && isFinishingRun(pipelineId),
  // The launch promise settles after the run's teardown, which commits its work.
  whenSettled: ({ runId, pipelineId }) => {
    const entry = (pipelineId && liveRunEntry(pipelineId)) || liveRunEntry(runId);
    return Promise.resolve(entry?.launch).then(() => {}, () => {});
  },
};

function liveOf(run) {
  try {
    const summary = runSummary({ runId: run.runId, pipelineId: run.pipelineId || null });
    if (!summary) return null;
    const pr = summary.pipelineId ? readPrState(summary.pipelineId) : null;
    return { waiting: summary.waiting, costUsd: summary.costUsd, href: summary.href, ...(pr?.url ? { pr: { url: pr.url, number: pr.number, state: pr.state } } : {}) };
  } catch (err) {
    console.error(`[worca-ui] refinery run summary failed: ${err?.message || err}`);
    return null;
  }
}

/** The board as a page shows it: reconciled with the runs Worca knows, each run's live extras on a copy. */
export function boardWithLive() {
  // Other tabs re-read; their read writes nothing, so this ends.
  if (syncRuns()) emitChanged('refinery-changed');
  return listFeatures().map((f) => ({ ...f, tasks: f.tasks.map((t) => {
    const live = t.run ? liveOf(t.run) : null;
    return live ? { ...t, live } : t;
  }) }));
}

// A local install has no signed-in person: the mode's name stands in, so the timeline still says who acted.
export const who = (req) => askViewer(req) || (req.body && req.body.mode === 'dev' ? 'Developer' : 'PO');
export function fail(res, err) {
  if (!(err instanceof RefineryError)) return res.status(500).json({ error: 'Refinery could not save that' });
  const { code, ids, checks } = err;
  return res.status(err.status).json({ error: err.message, ...(code ? { code } : {}), ...(ids ? { ids } : {}), ...(checks ? { checks } : {}) });
}
/** Every write answers with the whole board: the page repaints from one shape, and other tabs are told to re-read. */
function answerWritten(res) {
  emitChanged('refinery-changed');
  res.json({ features: boardWithLive() });
}
export function write(res, fn) {
  try { fn(); } catch (err) { return fail(res, err); }
  return answerWritten(res);
}
const writeAsync = async (res, fn) => {
  try { await fn(); } catch (err) { return fail(res, err); }
  return answerWritten(res);
};

export function register(app) {

bindWork(deps);
const gate = requireFlag('refinery');
const gitProjects = async () => (await listProjects()).filter((p) => p.vcs === 'git' && p.exists);

app.get('/api/refinery/projects', gate, async (_req, res) => {
  try { res.json({ projects: (await gitProjects()).map((p) => ({ key: p.key, name: p.name })) }); } catch (err) { fail(res, err); }
});

app.put('/api/refinery/features/:n/project', gate, (req, res) => writeAsync(res, async () => {
  const known = await listProjects();
  setProject(req.params.n, { ...req.body, who: who(req) }, { lookup: (key) => known.find((p) => p.key === key) || null });
}));

app.get('/api/refinery/features/:n/tasks/:id/run-text', gate, async (req, res) => {
  try {
    res.json(await previewStart(req.params.n, req.params.id, { note: String(req.query.note ?? '') }, { who: askViewer(req) || 'Developer' }));
  } catch (err) { fail(res, err); }
});

app.post('/api/refinery/features/:n/tasks/:id/start', gate, (req, res) => writeAsync(res, () => {
  const { workflowId, note, mode, confirmEarlier } = req.body || {};
  return startWork(req.params.n, req.params.id, { workflowId: typeof workflowId === 'string' && workflowId ? workflowId : undefined, note: note ?? '', mode, confirmEarlier },
    { who: who(req), actor: askViewer(req) });
}));

app.post('/api/refinery/features/:n/tasks/:id/done', gate, (req, res) => write(res, () => markDone(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/auto', gate, (req, res) => writeAsync(res, () => {
  const { on, mode } = req.body || {};
  return on === true ? setAutoOn(req.params.n, { mode }, { who: who(req), actor: askViewer(req) }) : setAutoOff(req.params.n, { mode }, { who: who(req) });
}));
}
