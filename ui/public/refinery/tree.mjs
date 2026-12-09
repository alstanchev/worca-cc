// ui/public/refinery/tree.mjs — the left column of the feature page (the tree, its filter and its collapse button) and the
// Overview, the item selected when no row is.

import { editableLevels, levelOf, reopenTarget, taskState, taskStateLabel, tasksEditable } from '../../../src/shared/refinery/model.mjs';
import { DOORS, DRAFT_TEXT } from '../../../src/shared/refinery/chat-texts.mjs';
import { icon } from '../icons.mjs';
import { chip } from './shared.mjs';
import { TONES, gapsDrawn, gateSummary, missingRows, treeOrder, treeRows } from './derive.mjs';
import { reopenForm } from './form.mjs';
import { addRequirement, goTo } from './rows.mjs';
import { addTaskForm, autoSwitch, projectLine } from './tasks.mjs';
import { questionsCard } from './questions.mjs';
import { openQuestions } from '../../../src/shared/refinery/question.mjs';

// The drawing of the menu's #side-toggle (shell/main-column.html): a frame, a thin line while open, a block while shut.
const TOGGLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="4.5"></rect><path class="rf-tree-toggle-line" d="M7.25 9v6"></path><rect class="rf-tree-toggle-fill" x="6" y="8.25" width="4" height="7.5" rx="1.5" fill="currentColor" stroke="none"></rect></svg>';

/** The tree's own buttons keep their focus over a repaint through `data-focus` (holdPlace). */
function pick(ctx, f, row) {
  const { h, s, paint } = ctx;
  const selected = s.row === row.id;
  return h('button', { type: 'button', class: 'rf-pick', 'data-row': row.id, 'data-path': row.key, 'data-focus': `pick:${row.key}`, title: row.text || null, 'aria-current': selected ? 'true' : null,
    onclick: () => { s.row = row.id; if (s.narrow) s.scrollTo = row.id; paint(); } },
  h('span', { class: 'rf-id', text: row.id }), h('span', { class: 'rf-stmt', text: row.text || 'No statement yet' }),
  chip(h, 'Unsaved', 'warn', { class: 'rf-chip warn rf-unsaved', hidden: !row.unsaved }), row.chip ? chip(h, row.chip.text, row.chip.tone) : null);
}

function treeRow(ctx, f, row) {
  const { h, doc, s, paint } = ctx;
  const toggle = (set) => () => { if (!set.delete(row.key)) set.add(row.key); paint(); };
  if (row.kind === 'group') return h('p', { class: 'rf-tree-group', text: row.text });
  if (row.kind === 'fold') {
    return h('div', { class: 'rf-node rf-foldline', style: `--d:${row.depth}` },
      h('button', { type: 'button', class: 'rf-poline', 'data-path': row.key, 'data-focus': `line:${row.key}`, 'aria-expanded': row.open ? 'true' : 'false', onclick: toggle(s.unfolded) },
        icon(doc, 'chevron', 12), h('span', { text: row.summary }),
        row.total > 0 ? h('span', { class: 'rf-bar', 'aria-hidden': 'true' }, h('span', { style: `--p:${Math.round((row.done / row.total) * 100)}%` })) : null));
  }
  const cls = `rf-node${row.proposed ? ' is-proposed' : ''}${s.row === row.id ? ' is-current' : ''}`;
  return h('div', { class: cls, 'data-path': row.key, style: `--d:${row.depth}` },
    row.hasKids ? h('button', { type: 'button', class: 'rf-fold', 'data-focus': `fold:${row.key}`, 'aria-expanded': row.open ? 'true' : 'false', 'aria-label': `${row.open ? 'Fold' : 'Unfold'} ${row.id}`, onclick: toggle(s.folded) }, icon(doc, 'chevron', 12))
      : h('span', { class: 'rf-fold-slot' }),
    pick(ctx, f, row));
}

/** The tree column: the collapse button, the filter, the Overview row and the rows. */
export function treePanel(ctx, f) {
  const { h, s, paint, drafts } = ctx;
  const shut = s.treeShut && !s.narrow;
  const toggle = s.narrow ? null : h('button', { type: 'button', class: 'btn btn-quiet btn-icon rf-tree-toggle', 'data-focus': 'toggle', 'aria-expanded': s.treeShut ? 'false' : 'true',
    'aria-label': s.treeShut ? 'Expand tree' : 'Collapse tree', title: s.treeShut ? 'Expand tree' : 'Collapse tree', onclick: () => ctx.setTreeShut(!s.treeShut) });
  if (toggle) toggle.innerHTML = TOGGLE;
  if (shut) return h('section', { class: 'rf-tree is-shut', 'aria-label': 'Tree' }, h('div', { class: 'rf-tree-head' }, toggle));
  const seg = (key, label, on) => h('button', { type: 'button', 'data-focus': key, 'aria-pressed': s.needsOnly === on ? 'true' : 'false', text: label, onclick: () => { s.needsOnly = on; paint(); } });
  const rows = treeRows(f, { mode: s.mode, folded: s.folded, unfolded: s.unfolded, needsOnly: s.needsOnly, proposal: s.proposal, hasDraft: (id) => drafts.hasDraft(`req:${f.n}:${id}`) || drafts.hasDraft(`tedit:${f.n}:${id}`) });
  const open = gapsDrawn(f, s.mode, s.proposal).length + (s.mode === 'dev' ? openQuestions(f).length : 0);
  return h('section', { class: 'rf-tree', 'aria-label': 'Tree' },
    h('div', { class: 'rf-tree-head' }, toggle, h('h2', { class: 'rf-h', text: s.mode === 'po' ? 'Requirements' : 'Requirements and tasks' }),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' }, seg('all', 'All', false), seg('needs', 'Needs you', true))),
    h('div', { class: 'rf-tree-body' },
      h('button', { type: 'button', class: 'rf-overview-row', 'data-focus': 'overview', 'aria-current': s.row === null ? 'true' : null, onclick: () => { s.row = null; paint(); } },
        h('span', { text: 'Overview' }), open ? chip(h, `${open} open`, 'warn') : null),
      rows.map((row) => treeRow(ctx, f, row)),
      s.needsOnly && !rows.length ? h('p', { class: 'rf-note', text: 'Nothing needs you now.' }) : null));
}

/** The Overview: what is missing, the gaps, the work, the reopen form and the adds; each card only when it has something. */
export function overview(ctx, f) {
  const { h, doc, s, door } = ctx;
  const card = (title, ...kids) => h('div', {}, h('h2', { class: 'rf-h', text: title }), h('div', { class: 'rf-card' }, kids));
  const out = [];
  const missing = missingRows(f, s.mode);
  const order = treeOrder(f, s.mode, s.proposal);
  if (missing.length) {
    out.push(card(`What is missing before ${gateSummary(f, s.mode).label.toLowerCase()}`,
      missing.map((m) => h('div', { class: 'rf-missing-line' }, h('span', { text: m.text }), m.id && order.includes(m.id) ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: `Open ${m.id}`, onclick: () => goTo(ctx, m.id) }) : null)),
      door('Ask in Chat what is missing', () => ({ text: DOORS.missing }))));
  }
  const gaps = gapsDrawn(f, s.mode, s.proposal);
  if (gaps.length) {
    out.push(card('Gaps', gaps.map((g) => h('button', { type: 'button', class: 'rf-gap', onclick: () => goTo(ctx, g.id) },
      h('span', { class: 'rf-id', text: g.id }), h('span', { class: 'rf-stmt', text: g.statement || 'No statement yet' }), chip(h, g.chip, 'warn')))));
  }
  const asked = questionsCard(ctx, f);
  if (asked) out.push(asked);
  if (!['need', 'stakeholder', 'ready', 'software'].includes(f.stage)) {
    const counts = {};
    for (const t of f.tasks) counts[taskState(t)] = [...(counts[taskState(t)] || []), t];
    out.push(card('Work', projectLine(ctx, f), s.mode === 'dev' && f.stage === 'build' ? autoSwitch(ctx, f) : null,
      Object.values(counts).length ? h('div', { class: 'rf-actions' }, Object.entries(counts).map(([state, ts]) => chip(h, `${ts.length} ${taskStateLabel(ts[0], s.mode).toLowerCase()}`, TONES[state] || ''))) : null));
  }
  const reopen = reopenForm(ctx, f, reopenTarget(s.mode, f.stage));
  if (reopen.length) out.push(h('div', {}, reopen));
  const levels = editableLevels(s.mode, f.stage);
  const can = tasksEditable(s.mode, f.stage);
  if (levels.length || can) {
    out.push(card('Add', levels.map((l) => {
      const none = !f.requirements.some((r) => r.level === l && r.status !== 'dropped');
      return h('div', { class: 'rf-add' },
        h('button', { type: 'button', class: 'rf-add-row', onclick: () => void addRequirement(ctx, f, { level: l }) }, icon(doc, 'plus', 14), `Add a ${levelOf(l).label.toLowerCase()}`),
        none && DRAFT_TEXT[l] ? door('Draft in Chat', () => ({ text: DRAFT_TEXT[l] })) : null,
        none && l === 'stakeholder' ? door('Interview me', () => ({ text: DOORS.interview })) : null);
    }), can && !f.tasks.length ? h('div', { class: 'rf-add' }, door('Draft in Chat', () => ({ text: DOORS.draftTasks }))) : null, can ? addTaskForm(ctx, f) : null));
  }
  return h('section', { class: 'rf-item rf-overview' }, out.length ? out : h('p', { class: 'rf-note', text: 'Nothing to do here now.' }));
}
