// ui/public/refinery/tasks.mjs — the Tasks section of the feature page: the project line, the switch that runs the tasks in
// order, a row per task that opens in place, the forms to start work, mark it done by hand and edit a task.

import { SIZES, taskState, taskStateLabel, tasksEditable, stageBefore } from '../../../src/shared/refinery/model.mjs';
import { DOORS } from '../../../src/shared/refinery/chat-texts.mjs';
import { autoLine, liveTask, runLine } from '../../../src/shared/refinery/progress.mjs';
import { icon, setRunButton } from '../icons.mjs';
import { makeSwitch } from '../switch.mjs';
import { chip, field, pressedIds, select } from './shared.mjs';
import { levelsToDraw, proposedRows, traceText } from './derive.mjs';
import { toggles } from './form.mjs';
import { chainBlock, proposedRow } from './rows.mjs';

const NOT_FOR_TASKS = Object.freeze(['wf_auto', 'wf_memory_defrag']);   // Auto is offered first, by name
const TONES = Object.freeze({ done: 'ok', working: 'peach', failed: 'red', held: 'warn', check: 'warn', todo: 'grey' });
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

export function tasksSection(ctx, f) {
  const { h, s, door } = ctx;
  const entry = levelsToDraw(f, s.mode, s.proposal).find((e) => e.key === 'tasks');
  if (!entry) return null;
  const head = (...end) => h('div', { class: 'rf-section-head' }, h('h2', { class: 'rf-h', text: 'Tasks' }), entry.note ? h('span', { class: 'rf-note', text: entry.note }) : null, end);
  if (entry.locked) return h('section', { class: 'rf-section', 'data-level': 'tasks' }, head(), h('p', { class: 'rf-note', text: entry.locked }));
  const can = tasksEditable(s.mode, f.stage);
  const added = s.proposal ? proposedRows(f, s.proposal).added.tasks || [] : [];
  const rows = f.tasks.map((t) => taskRow(ctx, f, t, can));
  const out = [head(s.mode === 'dev' && f.stage === 'build' ? autoSwitch(ctx, f) : null), fromPlan(f) ? projectLine(ctx, f) : null,
    rows.length || added.length ? h('div', { class: 'rf-card' }, rows, added.map((a) => proposedRow(ctx, a))) : h('p', { class: 'rf-note', text: 'No tasks yet.' }),
    can && !rows.length ? h('div', { class: 'rf-add' }, door('Draft in Chat', () => ({ text: DOORS.draftTasks }))) : null,
    can ? addTaskForm(ctx, f) : null];
  return h('section', { class: 'rf-section', 'data-level': 'tasks' }, out);
}

function addTaskForm(ctx, f) {
  const { h, drafts, write } = ctx;
  const form = h('form', { class: 'rf-form rf-addtask', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
    void write('POST', `/api/refinery/features/${f.n}/tasks`, { title: String(d.get('title')), size: String(d.get('size')), satisfies: pressedIds(form, 'satisfies') }, () => drafts.dropDraft(`task:${f.n}`)); } },
    field(h, 'New task', h('input', { type: 'text', name: 'title', placeholder: 'What gets built' })),
    field(h, 'Size', select(h, 'size', SIZES, 'M')),
    field(h, 'Satisfies', toggles(ctx, 'satisfies', softwareOf(f), []), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Add task' })));
  drafts.remember(form, `task:${f.n}`);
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
  const form = h('form', { class: 'rf-form rf-project', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
    void write('PUT', `/api/refinery/features/${f.n}/project`, { project: String(d.get('project')), startBranch: String(d.get('startBranch')) }, () => { drafts.dropDraft(key); s.form = null; }); } },
    field(h, 'Project', h('select', { name: 'project', value: f.project?.key || options[0].key }, options.map((p) => h('option', { value: p.key, text: p.name })))),
    field(h, 'Start from branch (optional)', h('input', { type: 'text', name: 'startBranch', maxlength: 200, value: f.startBranch || '' })),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Save' }), changing ? cancelButton(ctx, key) : null));
  drafts.remember(form, key);
  return form;
}
function projectLine(ctx, f) {
  const { h, s } = ctx;
  const open = s.mode === 'dev' && (f.stage === 'plan' || f.stage === 'build');
  const changeable = open && !f.tasks.some((t) => t.run || t.runs?.length);
  if (!f.project) return open ? projectForm(ctx, f, false) : h('p', { class: 'rf-note rf-project', text: 'No project yet.' });
  if (changeable && s.form?.kind === 'project') return projectForm(ctx, f, true);
  return h('p', { class: 'rf-note rf-project' }, h('span', { text: `Project: ${f.project.name} · starts from ${f.startBranch || 'its current branch'}` }),
    changeable ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Change', onclick: () => openForm(ctx, { kind: 'project' }) }) : null);
}
function autoSwitch(ctx, f) {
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
    void write('PATCH', `/api/refinery/features/${f.n}/tasks/${t.id}`, { title: String(d.get('title')), description: String(d.get('description')), size: String(d.get('size')), satisfies: pressedIds(form, 'satisfies') }, close); } },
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

function taskOpen(ctx, f, t, can, changed) {
  const { h, s, paint, write } = ctx;
  const state = taskState(t);
  const patch = (body) => void write('PATCH', `/api/refinery/features/${f.n}/tasks/${t.id}`, body);
  if (can && !changed && (s.editing === t.id || ctx.drafts.hasDraft(`tedit:${f.n}:${t.id}`))) return h('div', { class: 'rf-row-open' }, taskForm(ctx, f, t));
  const facts = [['Size', t.size], ['Owner', f.devOwner], ...(t.run ? [['Workflow', ctx.workflowName(t.run.workflowId) || t.run.workflowId], ['Branch', t.run.branch]] : [])].filter(([, v]) => v);
  return h('div', { class: 'rf-row-open' },
    h('p', { class: 'rf-text', text: t.description || 'No description yet.' }),
    chainBlock(ctx, f, t.id),
    h('dl', { class: 'rf-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { class: k === 'Branch' ? 'rf-mono' : null, text: v })])),
    attempts(ctx, t),
    h('div', { class: 'rf-actions' },
      can && !changed ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = t.id; paint(); } }) : null,
      can && t.suspect ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Still holds', onclick: () => patch({ confirm: true }) }) : null,
      can && state === 'check' ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Build again', onclick: () => patch({ rebuild: true }) }) : null,
      can && !t.run && !t.runs?.length ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Remove', onclick: () => { s.row = null; patch({ remove: true }); } }) : null),
    workActions(ctx, f, t));
}

function taskRow(ctx, f, t, can) {
  const { h, s, paint } = ctx;
  const dev = s.mode === 'dev';
  const later = fromPlan(f);
  const state = taskState(t);
  const open = s.row === t.id;
  const changed = s.proposal ? proposedRows(f, s.proposal).changed[t.id] : null;
  const sub = later && dev && t.run ? runLine(t, { workflowName: ctx.workflowName(t.run.workflowId) }).join(' · ')
    : later && !dev && state === 'done' ? `Done by ${t.done.by} on ${String(t.done.at).slice(0, 10)}` : '';
  return h('div', { class: `rf-row${changed ? ' is-proposed' : ''}`, 'data-row': t.id },
    h('button', { type: 'button', class: 'rf-row-head', 'aria-expanded': open ? 'true' : 'false', onclick: () => { s.row = open ? null : t.id; paint(); } },
      h('span', { class: 'rf-id', text: t.id }),
      h('span', { class: 'rf-stmt' }, changed?.text != null ? [changed.text, h('del', { text: t.title })] : t.title, sub ? h('span', { class: 'rf-sub', text: sub }) : null),
      h('span', { class: 'rf-trace', text: traceText(f, t) }),
      h('span', { class: 'rf-row-end' }, chip(h, t.size, 'grey'),
        changed ? chip(h, 'Proposed', 'blue') : later ? chip(h, taskStateLabel(t, s.mode), TONES[state] || '') : null,
        later && dev && state === 'working' && t.live?.waiting ? chip(h, 'Waiting for you', 'warn') : null,
        t.suspect ? chip(h, 'Suspect', 'warn', { title: 'A requirement it satisfies changed' }) : null)),
    open ? taskOpen(ctx, f, t, can, changed) : null);
}
