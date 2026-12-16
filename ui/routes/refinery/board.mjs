// ui/routes/refinery/board.mjs — Refinery (proof of concept, behind its Labs switch): the board's features, their
// requirements and tasks, the gates and the generated specifications. The store is one JSON file
// (src/core/refinery/store.mjs). The mode rides the request body: the PoC trusts it, it is not a permission.
import { requireFlag } from '../../../src/core/flags.mjs';
import { addRequirement, addSample, answerQuestion, createFeature, fixInBuild, listFeatures, passGate, recordResult, removeRequirement, removeSample, reopen, saveTask, sendBack, updateFeature, updateRequirement } from '../../../src/core/refinery/store.mjs';
import { renderDocument, OUTLINES } from '../../../src/shared/refinery/documents.mjs';
import { boardWithLive, who, write } from './work.mjs';

export function register(app) {

const gate = requireFlag('refinery');

app.get('/api/refinery', gate, (_req, res) => {
  res.json({ features: boardWithLive() });
});

app.post('/api/refinery/sample', gate, (_req, res) => write(res, () => addSample()));

app.delete('/api/refinery/sample', gate, (_req, res) => write(res, () => removeSample()));

app.post('/api/refinery/features', gate, (req, res) => write(res, () => createFeature({ ...req.body, who: who(req) })));

app.patch('/api/refinery/features/:n', gate, (req, res) => write(res, () => updateFeature(req.params.n, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/requirements', gate, (req, res) => write(res, () => addRequirement(req.params.n, { ...req.body, who: who(req) })));

app.patch('/api/refinery/features/:n/requirements/:id', gate, (req, res) => write(res, () => updateRequirement(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.delete('/api/refinery/features/:n/requirements/:id', gate, (req, res) => write(res, () => removeRequirement(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/tasks', gate, (req, res) => write(res, () => saveTask(req.params.n, null, { ...req.body, who: who(req) })));

app.patch('/api/refinery/features/:n/tasks/:id', gate, (req, res) => write(res, () => saveTask(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/gates/:gate', gate, (req, res) => write(res, () => passGate(req.params.n, req.params.gate, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/questions/:id/answer', gate, (req, res) => write(res, () => answerQuestion(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/requirements/:id/result', gate, (req, res) => write(res, () => recordResult(req.params.n, req.params.id, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/fix', gate, (req, res) => write(res, () => fixInBuild(req.params.n, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/send-back', gate, (req, res) => write(res, () => sendBack(req.params.n, { ...req.body, who: who(req) })));

app.post('/api/refinery/features/:n/reopen', gate, (req, res) => write(res, () => reopen(req.params.n, { ...req.body, who: who(req) })));

app.get('/api/refinery/features/:n/documents/:kind', gate, (req, res) => {
  const f = listFeatures().find((x) => x.n === Number(req.params.n));
  if (!f || !Object.hasOwn(OUTLINES, req.params.kind)) return res.status(404).json({ error: 'No such document' });
  res.json({ kind: req.params.kind, markdown: renderDocument(req.params.kind, f) });
});
}
