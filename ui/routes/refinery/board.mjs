// ui/routes/refinery/board.mjs — Refinery (proof of concept, behind its Labs switch): the board's features, their
// requirements and tasks, the gates and the generated specifications. The store is one JSON file
// (src/core/refinery/store.mjs). The mode rides the request body: the PoC trusts it, it is not a permission.
import { requireFlag } from '../../../src/core/flags.mjs';
import { RefineryError, addRequirement, createFeature, listFeatures, passGate, removeRequirement, reopen, resetSample, saveTask, updateFeature, updateRequirement } from '../../../src/core/refinery/store.mjs';
import { renderDocument, OUTLINES } from '../../../src/shared/refinery/documents.mjs';
import { askViewer, emitChanged } from '../../server.mjs';

export function register(app) {

const gate = requireFlag('refinery');
// A local install has no signed-in person: the mode's name stands in, so the timeline still says who acted.
const who = (req) => askViewer(req) || (req.body && req.body.mode === 'dev' ? 'Developer' : 'PO');
const fail = (res, err) => {
  if (err instanceof RefineryError) return res.status(err.status).json({ error: err.message, ...(err.checks ? { checks: err.checks } : {}) });
  return res.status(500).json({ error: 'Refinery could not save that' });
};
// Every write answers with the whole board: the page repaints from one shape, and other tabs are told to re-read.
const write = (res, fn) => {
  try { fn(); } catch (err) { return fail(res, err); }
  emitChanged('refinery-changed');
  res.json({ features: listFeatures() });
};

app.get('/api/refinery', gate, (_req, res) => {
  res.json({ features: listFeatures() });
});

app.post('/api/refinery/reset', gate, (_req, res) => write(res, () => resetSample()));

app.post('/api/refinery/features', gate, (req, res) => write(res, () => createFeature({ ...req.body, who: who(req) })));

app.patch('/api/refinery/features/:n', gate, (req, res) => write(res, () => updateFeature(req.params.n, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/requirements', gate, (req, res) => write(res, () => addRequirement(req.params.n, { ...req.body, who: who(req) })));

app.patch('/api/refinery/features/:n/requirements/:id', gate, (req, res) => write(res, () => updateRequirement(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.delete('/api/refinery/features/:n/requirements/:id', gate, (req, res) => write(res, () => removeRequirement(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/tasks', gate, (req, res) => write(res, () => saveTask(req.params.n, null, { ...req.body, who: who(req) })));

app.patch('/api/refinery/features/:n/tasks/:id', gate, (req, res) => write(res, () => saveTask(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/gates/:gate', gate, (req, res) => write(res, () => passGate(req.params.n, req.params.gate, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/reopen', gate, (req, res) => write(res, () => reopen(req.params.n, { ...req.body, who: who(req) })));

app.get('/api/refinery/features/:n/documents/:kind', gate, (req, res) => {
  const f = listFeatures().find((x) => x.n === Number(req.params.n));
  if (!f || !Object.hasOwn(OUTLINES, req.params.kind)) return res.status(404).json({ error: 'No such document' });
  res.json({ kind: req.params.kind, markdown: renderDocument(req.params.kind, f) });
});
}
