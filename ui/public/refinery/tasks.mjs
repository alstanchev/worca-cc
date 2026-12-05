// ui/public/refinery/tasks.mjs — the tasks of the feature page: the selected task, the project line, the switch that runs
// the tasks in order, the add-task form, and the forms to start work, mark it done by hand and edit a task.

import { SIZES, projectLockedByRuns, taskEditable, taskState, tasksEditable, stageBefore } from '../../../src/shared/refinery/model.mjs';
import { autoLine, liveTask, runLine } from '../../../src/shared/refinery/progress.mjs';
import { icon, setRunButton } from '../icons.mjs';
import { makeSwitch } from '../switch.mjs';
import { chip, field, pressedIds, select } from './shared.mjs';
import { proposedRows, readOnlyNote, treeChip } from './derive.mjs';
import { proposalForm, toggles } from './form.mjs';
import { idLink } from './rows.mjs';

const NOT_FOR_TASKS = Object.freeze(['wf_auto', 'wf_memory_defrag']);   // Auto is offered first, by name
const fromPlan = (f) => !stageBefore(f.stage, 'plan');
const softwareOf = (f) => f.requirements.filter((r) => r.level === 'software' && r.status !== 'dropped');

/** Asks the projects and the workflows the forms offer; each repaints when the answer is in. */
export async function loadProjects(ctx) {
  const { s, api, paint } = ctx;
  s.projectsAsked = true;
  try { s.projects = (await api('GET', '/api/refinery/projects')).projects || []; } catch (err) { s.msg = err.message; }
  if (s.shown) paint();
}
export async function loadWorkflows(ctx) {
  const { s, api, paint } = ctx;
  try {
    const data = await api('GET', '/api/workflows');
    s.workflows = [{ id: 'wf_auto', name: 'Auto' }, ...(data.workflows || []).filter((w) => w && w.id && !NOT_FOR_TASKS.includes(w.id))];
  } catch { return; /* the form keeps the default; the next one asks again */ }
  if (s.shown) paint();
}
export const workflowNameOf = (s) => (id) => s.workflows?.find((w) => w.id === id)?.name || (id === 'wf_auto' ? 'Auto' : undefined);

/** The add-task form. `opts.press`: ids pressed in "Satisfies" after a kept draft is restored; `opts.select`: a save selects the new task. */
export function addTaskForm(ctx, f, opts = {}) {
  const { h, s, drafts, write, current } = ctx;
  const form = h('form', { class: 'rf-form rf-addtask', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
    const before = new Set(f.tasks.map((t) => t.id));
    const posted = { title: String(d.get('title')), size: String(d.get('size')), satisfies: pressedIds(form, 'satisfies') };
    void write('POST', `/api/refinery/features/${f.n}/tasks`, posted, () => {
      drafts.dropDraft(`task:${f.n}`);
      if (!opts.select) return;
      const num = (id) => Number(String(id).match(/(\d+)$/)?.[1] ?? 0);
      const mine = (t) => !before.has(t.id) && t.title === posted.title.trim() && posted.satisfies.every((id) => (t.satisfies || []).includes(id));
      const made = (current()?.tasks || []).filter(mine).sort((x, y) => num(y.id) - num(x.id))[0];
      if (made && s.open === f.n) { s.row = made.id; s.form = null; }
    }); } },
    field(h, 'New task', h('input', { type: 'text', name: 'title', placeholder: 'What gets built' })),
    field(h, 'Size', select(h, 'size', SIZES, 'M')),
    field(h, 'Satisfies', toggles(ctx, 'satisfies', softwareOf(f), []), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Add task' })));
  drafts.remember(form, `task:${f.n}`);
  for (const b of form.elements) if (b.name === 'satisfies' && (opts.press || []).includes(b.value)) b.setAttribute('aria-pressed', 'true');
  return form;
}

// ---- the project, the switch ----
const openForm = (ctx, form) => { ctx.s.form = form; ctx.paint(); };
const cancelButton = (ctx, key) => ctx.h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { if (key) ctx.drafts.dropDraft(key); openForm(ctx, null); } });

function projectForm(ctx, f, changing) {
  const { h, s, drafts, write } = ctx;
  if (s.projects === null) return h('p', { class: 'rf-note rf-project', text: 'Loading…' });
  if (!s.projects.length) return h('p', { class: 'rf-note rf-project' }, 'Add a git project in Worca first: ', h('a', { href: '#projects', text: 'Projects' }), changing ? [' ', cancelButton(ctx)] : null);
  const key = `project:${f.n}`;
  const options = f.project && !s.projects.some((p) => p.key === f.project.key) ? [...s.projects, f.project] : s.projects;
  const picker = h('select', { name: 'project', required: true, value: f.project?.key || '' },
    f.project ? null : h('option', { value: '', text: 'Pick a project' }), options.map((p) => h('option', { value: p.key, text: p.name })));
  const form = h('form', { class: 'rf-form rf-project', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
    const project = String(d.get('project'));
    if (!project) { picker.reportValidity?.(); return; }
    void write('PUT', `/api/refinery/features/${f.n}/project`, { project, startBranch: String(d.get('startBranch')) }, () => { drafts.dropDraft(key); s.form = null; }); } },
    field(h, 'Project', picker),
    field(h, 'Start from branch (optional)', h('input', { type: 'text', name: 'startBranch', maxlength: 200, value: f.startBranch || '' })),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Save' }), changing ? cancelButton(ctx, key) : null));
  drafts.remember(form, key);
  return form;
}
export function projectLine(ctx, f) {
  const { h, s } = ctx;
  const open = s.mode === 'dev' && (f.stage === 'plan' || f.stage === 'build');
  const changeable = open && !projectLockedByRuns(f);
  if (!f.project) return open ? projectForm(ctx, f, false) : h('p', { class: 'rf-note rf-project', text: 'No project yet.' });
  if (changeable && s.form?.kind === 'project') return projectForm(ctx, f, true);
  return h('p', { class: 'rf-note rf-project' }, h('span', { text: `Project: ${f.project.name} · starts from ${f.startBranch || 'its current branch'}` }),
    changeable ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Change', onclick: () => openForm(ctx, { kind: 'project' }) }) : null);
}
export function autoSwitch(ctx, f) {
  const { h, doc, write } = ctx;
  const { row, input } = makeSwitch(doc, { label: 'Run the tasks in order', checked: !!f.auto, locked: f.project ? null : 'Pick the project first.' });
  input.addEventListener('change', () => void write('POST', `/api/refinery/features/${f.n}/auto`, { on: input.checked }));
  const line = autoLine(f);
  return h('div', { class: 'rf-auto' }, row, line ? h('p', { class: 'rf-note', text: line }) : null);
}

// ---- starting work ----
/** Ask what a run of the task would be told. `inPlace` updates the open form's two nodes and never repaints: a repaint
 *  between a press and its release would swallow the click on Start. */
async function preview(ctx, f, state, note, inPlace) {
  const { s, api, paint, host } = ctx;
  let data;
  try { data = await api('GET', `/api/refinery/features/${f.n}/tasks/${state.taskId}/run-text?note=${encodeURIComponent(note)}`); } catch (err) {
    if (s.form === state && !inPlace) { state.error = err.message; paint(); }
    return;
  }
  if (s.form !== state) return;
  state.preview = data;
  if (!inPlace) { paint(); return; }
  const starts = host.querySelector('.rf-startform [data-part="starts"]');
  const prompt = host.querySelector('.rf-startform [data-part="prompt"]');
  if (starts) starts.textContent = `Starts from: ${data.startsFrom}`;
  if (prompt) prompt.textContent = data.prompt;
}
function openStart(ctx, f, t) {
  const state = { kind: 'start', taskId: t.id, preview: null, workflowId: null, error: '', confirm: null, busy: false };
  openForm(ctx, state);
  void preview(ctx, f, state, ctx.drafts.get(`start:${f.n}:${t.id}`)?.note || '', false);
  if (!ctx.s.workflows) void loadWorkflows(ctx);
}
async function startNow(ctx, f, state, note, confirmEarlier) {
  const { s, api, drafts, paint } = ctx;
  if (state.busy) return;
  state.busy = true;
  const workflowId = state.workflowId || state.preview?.workflowId;
  try {
    const data = await api('POST', `/api/refinery/features/${f.n}/tasks/${state.taskId}/start`, { workflowId, note, ...(confirmEarlier ? { confirmEarlier: true } : {}), mode: s.mode });
    s.features = data.features;
    s.msg = '';
    drafts.dropDraft(`start:${f.n}:${state.taskId}`);
    if (s.form === state) s.form = null;
  } catch (err) {
    state.busy = false;
    const ids = err.code === 'EARLIER_NOT_DONE' ? err.ids : null;
    if (s.form !== state) s.msg = err.message;
    else Object.assign(state, { confirm: ids, error: ids ? '' : err.message });
  }
  paint();
}
function startForm(ctx, f, state) {
  const { h, s, drafts } = ctx;
  const key = `start:${f.n}:${state.taskId}`;
  const chosen = state.workflowId || state.preview?.workflowId || '';
  const flows = s.workflows || [];
  const options = chosen && !flows.some((w) => w.id === chosen) ? [...flows, { id: chosen, name: ctx.workflowName(chosen) || chosen }] : flows;
  const note = h('textarea', { name: 'note', maxlength: 2000 });
  const run = (label, attrs) => setRunButton(h('button', { class: 'btn btn-sm btn-primary', ...attrs }), label);
  const many = (state.confirm?.length || 0) > 1;
  const form = h('form', { class: 'rf-form rf-startform', onsubmit: (e) => { e.preventDefault(); void startNow(ctx, f, state, note.value, false); } },
    h('p', { class: 'rf-note rf-wide', 'data-part': 'starts', text: state.preview ? `Starts from: ${state.preview.startsFrom}` : 'Starts from: …' }),
    field(h, 'Workflow', h('select', { value: chosen, onchange: (e) => { state.workflowId = e.target.value; } }, options.map((w) => h('option', { value: w.id, text: w.name || w.id }))), true),
    field(h, 'Note for this run (optional)', note, true),
    h('details', { class: 'rf-prompt rf-wide', 'data-key': `prompt:${f.n}:${state.taskId}` }, h('summary', { text: 'What the run will be told' }), h('pre', { class: 'rf-doc', 'data-part': 'prompt', text: state.preview?.prompt || '' })),
    state.error ? h('p', { class: 'rf-note rf-wide rf-stale', role: 'alert', text: state.error }) : null,
    state.confirm ? h('p', { class: 'rf-note rf-wide rf-stale', role: 'alert', text: `${state.confirm.join(', ')} ${many ? 'are' : 'is'} not done. This run will not have ${many ? 'their' : 'its'} work. Start anyway?` }) : null,
    h('div', { class: 'rf-actions' },
      state.confirm ? run('Start anyway', { type: 'button', onclick: () => void startNow(ctx, f, state, note.value, true) }) : run('Start', { type: 'submit' }),
      cancelButton(ctx)));
  drafts.remember(form, key);
  note.addEventListener('blur', () => void preview(ctx, f, state, note.value, true));
  return form;
}
function doneForm(ctx, f, t) {
  const { h, s, drafts, write } = ctx;
  const key = `done:${f.n}:${t.id}`;
  const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); void write('POST', `/api/refinery/features/${f.n}/tasks/${t.id}/done`, { note: String(new FormData(form).get('note')) }, () => { drafts.dropDraft(key); s.form = null; }); } },
    field(h, 'What was done, and where', h('textarea', { name: 'note', required: true, maxlength: 500 }), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Mark done' }), cancelButton(ctx)));
  drafts.remember(form, key);
  return form;
}
/** What the developer can do with a task while the card is in Build. */
function workActions(ctx, f, t) {
  const { h, s, write } = ctx;
  if (s.mode !== 'dev' || f.stage !== 'build') return null;
  if (t.done?.how === 'hand' && taskState(t) === 'done') {
    return h('div', { class: 'rf-task-acts' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Undo', onclick: () => void write('POST', `/api/refinery/features/${f.n}/tasks/${t.id}/done`, { undo: true }) }));
  }
  const state = taskState(t);
  if (state !== 'todo' && state !== 'failed') return null;
  if (s.form?.taskId === t.id) return h('div', { class: 'rf-task-acts' }, s.form.kind === 'start' ? startForm(ctx, f, s.form) : doneForm(ctx, f, t));
  const live = liveTask(f);
  const why = live ? (taskState(live) === 'working' ? `${live.id} is being built. One task at a time.` : `${live.id} is paused. Open its run to resume or stop it.`)
    : f.project ? null : 'Pick the project first.';
  return h('div', { class: 'rf-task-acts' },
    setRunButton(h('button', { type: 'button', class: 'btn btn-sm', disabled: !!why, title: why, onclick: () => openStart(ctx, f, t) }), state === 'failed' ? 'Start again' : 'Start work'),
    h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Done by hand', onclick: () => openForm(ctx, { kind: 'done', taskId: t.id }) }));
}

// ---- a task ----
function taskForm(ctx, f, t) {
  const { h, s, drafts, write, paint } = ctx;
  const key = `tedit:${f.n}:${t.id}`;
  const close = () => { drafts.dropDraft(key); if (s.editing === t.id) s.editing = null; };
  const discard = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Discard changes', onclick: () => { drafts.dropDraft(key); paint(); } });
  const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
    void write('PATCH', `/api/refinery/features/${f.n}/tasks/${t.id}`, { title: String(d.get('title')), description: String(d.get('description')), size: String(d.get('size')), satisfies: pressedIds(form, 'satisfies') }, () => { close(); if (s.form?.taskId === t.id) s.form = null; }); } },
    field(h, 'Title', h('input', { type: 'text', name: 'title', value: t.title }), true),
    field(h, 'Description', h('textarea', { name: 'description', value: t.description || '' }), true),
    field(h, 'Size', select(h, 'size', SIZES, t.size)),
    field(h, 'Satisfies', toggles(ctx, 'satisfies', softwareOf(f), t.satisfies || []), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { close(); paint(); } }), discard));
  drafts.remember(form, key, (dirty) => { discard.hidden = !dirty; });
  return form;
}

function attempts(ctx, t) {
  const { h, doc } = ctx;
  const runs = [...(t.runs || []), ...(t.run ? [t.run] : [])];
  if (!runs.length) return null;
  const current = t.run;
  return h('div', { class: 'rf-attempts' }, h('span', { class: 'rf-label', text: 'Attempts' }),
    runs.map((run) => {
      const line = [...runLine({ run }, { workflowName: ctx.workflowName(run.workflowId) }), run.status].join(' · ');
      const live = run === current ? t.live : null;
      const pr = live?.pr && /^https?:\/\//i.test(String(live.pr.url)) ? live.pr : null;
      return h('div', { class: 'rf-run' }, h('span', { text: line }),
        live?.href ? h('a', { href: live.href }, icon(doc, 'external', 14), 'Open the run') : null,
        pr ? h('a', { href: pr.url, target: '_blank', rel: 'noopener' }, icon(doc, 'pull-request', 14), pr.number ? `Pull request #${pr.number}` : 'Pull request') : null);
    }));
}

export function selectedTask(ctx, f, t) {
  const { h, s, paint, write } = ctx;
  const state = taskState(t);
  const can = tasksEditable(s.mode, f.stage);
  const canEdit = taskEditable(s.mode, f.stage, t);
  const changed = s.proposal ? proposedRows(f, s.proposal).changed[t.id] : null;
  const pkey = changed ? `prop:${s.proposal.cardId}:${changed.index}` : null;
  const patch = (body) => void write('PATCH', `/api/refinery/features/${f.n}/tasks/${t.id}`, body);
  if (changed && s.mode === 'dev' && (s.editing === pkey || ctx.drafts.hasDraft(pkey))) return h('section', { class: 'rf-item is-proposed', 'data-item': t.id }, proposalForm(ctx, f, t, { change: changed, index: changed.index, key: pkey }));
  if (canEdit && !changed && (s.editing === t.id || ctx.drafts.hasDraft(`tedit:${f.n}:${t.id}`))) return h('section', { class: 'rf-item', 'data-item': t.id }, h('div', { class: 'rf-item-form' }, taskForm(ctx, f, t)));
  const dev = s.mode === 'dev';
  const later = fromPlan(f);
  const main = changed ? { text: 'Proposed', tone: 'blue' } : treeChip(f, t, s.mode);
  const waits = later && dev && state === 'working' && t.live?.waiting;
  const note = readOnlyNote(f, s.mode, 'tasks');
  const sub = later && dev && t.run ? runLine(t, { workflowName: ctx.workflowName(t.run.workflowId) }).join(' · ')
    : later && !dev && state === 'done' ? `Done by ${t.done.by} on ${String(t.done.at).slice(0, 10)}` : '';
  const facts = [['Size', t.size], ['Owner', f.devOwner]].filter(([, v]) => v);
  const ids = (t.satisfies || []).length ? (t.satisfies || []).map((id) => idLink(ctx, f, id)) : '–';
  const extra = [['Workflow', t.run && (ctx.workflowName(t.run.workflowId) || t.run.workflowId)], ['Branch', t.run?.branch]].filter(([, v]) => v);
  return h('section', { class: 'rf-item', 'data-item': t.id },
    h('div', { class: 'rf-item-head' }, h('span', { class: 'rf-tag', text: `Task · ${t.id}` }),
      main ? chip(h, main.text, main.tone, main.text === 'Suspect' ? { title: 'A requirement it satisfies changed' } : {}) : null,
      t.suspect && main?.text !== 'Suspect' ? chip(h, 'Suspect', 'warn', { title: 'A requirement it satisfies changed' }) : null,
      waits && main?.text !== 'Waiting for you' ? chip(h, 'Waiting for you', 'warn') : null,
      note ? h('span', { class: 'rf-note', text: note }) : null,
      canEdit && !changed ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = t.id; paint(); } }) : null,
      changed && s.mode === 'dev' ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = pkey; paint(); } }) : null),
    h('p', { class: 'rf-statement' }, changed?.text != null ? [changed.text, h('del', { text: t.title })] : t.title),
    sub ? h('p', { class: 'rf-note', text: sub }) : null,
    h('p', { class: 'rf-text', text: t.description || 'No description yet.' }),
    h('dl', { class: 'rf-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]),
      h('dt', { text: 'Satisfies' }), h('dd', {}, ids),
      extra.map(([k, v]) => [h('dt', { text: k }), h('dd', { class: k === 'Branch' ? 'rf-mono' : null, text: v })])),
    attempts(ctx, t),
    h('div', { class: 'rf-actions' },
      can && t.suspect ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Still holds', onclick: () => patch({ confirm: true }) }) : null,
      can && state === 'check' ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Build again', onclick: () => patch({ rebuild: true }) }) : null,
      can && !t.run && !t.runs?.length ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Remove', onclick: () => { s.row = null; patch({ remove: true }); } }) : null),
    workActions(ctx, f, t));
}
