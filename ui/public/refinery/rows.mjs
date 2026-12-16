// ui/public/refinery/rows.mjs — the selected requirement of the feature page, a requirement or task a waiting Chat
// proposal would add, and the way to a row: `goTo` and the id buttons.

import { PARENT_LEVELS, editableLevels, levelOf, tasksEditable } from '../../../src/shared/refinery/model.mjs';
import { checkRequirement, failing } from '../../../src/shared/refinery/checks.mjs';
import { DOORS, resolveText } from '../../../src/shared/refinery/chat-texts.mjs';
import { icon } from '../icons.mjs';
import { chip } from './shared.mjs';
import { gapsOf, placeOf, proposedRows, readOnlyNote, statusChips, treeOrder, treeRows, vagueSpans } from './derive.mjs';
import { checkChips, proposalForm, requirementForm, suspectWhy } from './form.mjs';
import { addTaskForm } from './tasks.mjs';
import { resultBlock } from './results.mjs';

const live = (f) => f.requirements.filter((r) => r.status !== 'dropped');
const GAP_TEXT = Object.freeze({
  'Nothing derives': 'Nothing derives: no requirement below serves this one yet.',
  'Derives from nothing': 'Derives from nothing: no requirement above asks for this one.',
  'No task': 'No task: no task builds this one yet.',
});

/** Select the row `id`: unfold the way to its first place, switch the filter off when it hides it, bring it into sight (T18). */
export function goTo(ctx, id) {
  const { s, paint, current } = ctx;
  const f = current();
  s.view = 'list'; s.row = id; s.scrollTo = id;
  if (f) {
    const place = placeOf(f, s.mode, id, s.proposal);
    if (place) {
      for (const key of place.keys) s.folded.delete(key);
      if (place.poLine) s.unfolded.add(place.poLine);
    }
    if (s.needsOnly && !treeRows(f, { mode: s.mode, folded: s.folded, unfolded: s.unfolded, needsOnly: true, proposal: s.proposal }).some((r) => r.id === id)) s.needsOnly = false;
  }
  paint();
}

/** An id of the facts: a button that goes to its row when the tree draws it (C16), else plain text. */
export function idLink(ctx, f, id) {
  const { h, s } = ctx;
  if (!treeOrder(f, s.mode, s.proposal).includes(id)) return h('span', { text: id });
  return h('button', { type: 'button', class: 'rf-idlink', 'aria-label': `Go to ${id}`, text: id, onclick: () => goTo(ctx, id) });
}

/** Add a requirement with `body`; a saved write selects the new one and opens its form (C17). */
export async function addRequirement(ctx, f, body) {
  const { s, write, current } = ctx;
  const before = new Set(f.requirements.map((r) => r.id));
  await write('POST', `/api/refinery/features/${f.n}/requirements`, body, () => {
    const num = (id) => Number(String(id).match(/(\d+)$/)?.[1] ?? 0);
    const mine = (r) => !before.has(r.id) && r.level === body.level && (body.derivesFrom || []).every((id) => (r.derivesFrom || []).includes(id));
    const made = (current()?.requirements || []).filter(mine).sort((x, y) => num(y.id) - num(x.id))[0];
    if (made && s.open === f.n) { s.row = s.editing = made.id; s.form = null; }
  });
}

/** The selected requirement: its form, or its read view (T7, T9, T11, T15). */
export function selectedRequirement(ctx, f, r) {
  const { h, s, drafts, paint, door } = ctx;
  const rows = s.proposal ? proposedRows(f, s.proposal) : null;
  const changed = rows?.changed[r.id] || null;
  const removed = rows?.removed[r.id] || null;
  const editable = editableLevels(s.mode, f.stage).includes(r.level);
  const key = `req:${f.n}:${r.id}`;
  const pkey = changed ? `prop:${s.proposal.cardId}:${changed.index}` : null;
  if (editable && !changed && !removed && (s.editing === r.id || drafts.hasDraft(key))) return h('section', { class: 'rf-item', 'data-item': r.id }, requirementForm(ctx, f, r));
  if (editable && changed && (s.editing === pkey || drafts.hasDraft(pkey))) return h('section', { class: 'rf-item is-proposed', 'data-item': r.id }, requirementForm(ctx, f, r, { change: changed, index: changed.index, key: pkey }));
  const dev = levelOf(r.level).mode === 'dev';
  const typed = changed ? { ...r, ...changed.set } : r;
  const checks = checkRequirement(typed, live(f));
  const chips = statusChips(f, r, drafts.hasDraft(key));
  if (changed || rows?.results[r.id]) chips[chips.length - 1] = { text: 'Proposed', tone: 'blue' };
  if (removed) chips[chips.length - 1] = { text: 'Proposed: remove', tone: 'blue' };
  const note = readOnlyNote(f, s.mode, r.level);
  const facts = [['Type', r.type], ['Version', String(r.version)], ['Owner', r.owner], ['Source', r.source], ['Stakeholder priority', r.priority], ['Rationale', r.rationale], ['Risk', r.risk],
    ...(dev ? [['Difficulty', r.difficulty], ['Verification method', r.method]] : [])];
  const said = r.level === 'stakeholder' ? ['Accepted when', r.acceptance] : dev ? ['Passes when', r.criterion] : null;
  const fix = failing(checks).length ? door('Fix this in Chat', () => ({ text: DOORS.fix,
    quote: { text: `${r.id}: ${r.statement}\n\nFailing checks:\n${failing(checks).map((c) => `- ${c.label}: ${c.detail}`).join('\n')}`, src: `Refinery ${r.id}` } })) : null;
  const below = editableLevels(s.mode, f.stage).filter((l) => (PARENT_LEVELS[l] || []).includes(r.level));
  const taskBelow = r.level === 'software' && tasksEditable(s.mode, f.stage);
  const taskOpen = s.form?.kind === 'task-below' && s.form.reqId === r.id;
  const parents = r.derivesFrom || [];
  return h('section', { class: 'rf-item', 'data-item': r.id },
    h('div', { class: 'rf-item-head' }, h('span', { class: 'rf-tag', text: `${levelOf(r.level).label} · ${r.id}` }), chips.map((c) => chip(h, c.text, c.tone)),
      note ? h('span', { class: 'rf-note', text: note }) : null,
      editable && !changed && !removed ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = r.id; paint(); } }) : null,
      editable && changed ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = pkey; paint(); } }) : null, fix),
    h('p', { class: 'rf-statement' }, removed ? h('del', { text: r.statement }) : changed?.text != null ? [changed.text, h('del', { text: r.statement })] : vagueSpans(r.statement || '').map((p) => (p.mark ? h('mark', { text: p.text }) : p.text))),
    gapsOf(f, s.mode).filter((g) => g.id === r.id).map((g) => h('p', { class: 'rf-gapline' }, h('span', { text: GAP_TEXT[g.chip] || g.chip }),
      door('Resolve in Chat', () => ({ text: resolveText([g]) })))),
    checkChips(ctx, checks),
    said ? h('div', { class: 'rf-said' }, h('span', { class: 'rf-label', text: said[0] }), h('p', { text: said[1] || 'Not said yet' })) : null,
    resultBlock(ctx, f, r),
    h('dl', { class: 'rf-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v || '–' })]),
      h('dt', { text: 'Derives from' }), h('dd', {}, parents.length ? parents.map((id) => idLink(ctx, f, id)) : '–')),
    r.suspect ? h('p', { class: 'rf-note', text: `Suspect: ${suspectWhy(f, r)}` }) : null,
    below.length || taskBelow ? h('div', { class: 'rf-actions' },
      below.map((l) => h('button', { type: 'button', class: 'rf-add-row', onclick: () => void addRequirement(ctx, f, { level: l, derivesFrom: [r.id] }) }, icon(ctx.doc, 'plus', 14), `Add a ${levelOf(l).label.toLowerCase()} below`)),
      taskBelow ? h('button', { type: 'button', class: 'rf-add-row', onclick: () => { s.form = taskOpen ? null : { kind: 'task-below', reqId: r.id }; paint(); } }, icon(ctx.doc, 'plus', 14), 'Add a task below') : null) : null,
    taskBelow && taskOpen ? addTaskForm(ctx, f, { press: [r.id], select: true }) : null);
}

/** A row a waiting proposal would add: read only (T15). `item` is an entry of `proposedRows(...).added`. */
export function selectedProposed(ctx, f, item) {
  const { h, s, drafts, paint } = ctx;
  const task = !item.level;
  const key = `prop:${s.proposal.cardId}:${item.index}`;
  const mine = task ? s.mode === 'dev' : levelOf(item.level).mode === s.mode;
  if (s.editing === key || drafts.hasDraft(key)) return h('section', { class: 'rf-item is-proposed', 'data-item': item.id }, proposalForm(ctx, f, item, { change: item, index: item.index, key }));
  const facts = [['Acceptance', item.acceptance], ['Passes when', item.criterion], ['Verification method', item.method], ['Type', item.type], ['Stakeholder priority', item.priority], ['Owner', item.owner],
    ['Source', item.source], ['Rationale', item.rationale], ['Risk', item.risk], ['Difficulty', item.difficulty], ['Size', item.size], ['Description', item.description]].filter(([, v]) => v);
  const ids = (list) => (list.length ? list.map((id) => idLink(ctx, f, id)) : '–');
  return h('section', { class: 'rf-item is-proposed', 'data-item': item.id },
    h('div', { class: 'rf-item-head' }, h('span', { class: 'rf-tag', text: `${task ? 'Task' : levelOf(item.level).label} · ${item.id}` }), chip(h, 'Proposed', 'blue'),
      h('span', { class: 'rf-note', text: 'Not saved yet: it is written when you apply it in Chat.' }),
      mine ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = key; paint(); } }) : null),
    h('p', { class: 'rf-statement', text: (task ? item.title : item.statement) || 'No statement yet' }),
    h('dl', { class: 'rf-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]),
      h('dt', { text: task ? 'Satisfies' : 'Derives from' }), h('dd', {}, ids(item.parents || []))));
}
