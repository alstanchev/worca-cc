// ui/public/refinery/tree.mjs — the left column of the feature page (the tree, its filter and its collapse button) and the
// Overview, the item selected when no row is.

import { editableLevels, levelOf, reopenTarget, taskState, taskStateLabel, tasksEditable } from '../../../src/shared/refinery/model.mjs';
import { DOORS, DRAFT_TEXT, resolveText } from '../../../src/shared/refinery/chat-texts.mjs';
import { icon } from '../icons.mjs';
import { chip } from './shared.mjs';
import { TONES, gapsDrawn, gateSummary, markOf, missingRows, nestRows, treeOrder, treeRows, underivedStakeholder } from './derive.mjs';
import { reopenForm } from './form.mjs';
import { addRequirement, goTo } from './rows.mjs';
import { addTaskForm, autoSwitch, projectLine } from './tasks.mjs';
import { questionsCard } from './questions.mjs';
import { acceptanceCard, verificationCard } from './results.mjs';
import { openQuestions } from '../../../src/shared/refinery/question.mjs';

// The drawing of the menu's #side-toggle (shell/main-column.html): a frame, a thin line while open, a block while shut.
const TOGGLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="4.5"></rect><path class="rf-tree-toggle-line" d="M7.25 9v6"></path><rect class="rf-tree-toggle-fill" x="6" y="8.25" width="4" height="7.5" rx="1.5" fill="currentColor" stroke="none"></rect></svg>';

/** The state in words, no box: its tone rides on `data-tone`. */
const stateText = (h, chip) => (chip ? h('span', { class: 'rf-state', 'data-tone': chip.tone, text: chip.text }) : null);

/** The tree's own buttons keep their focus over a repaint through `data-focus` (holdPlace). */
function pick(ctx, f, row, top) {
  const { h, s, paint } = ctx;
  const selected = s.row === row.id;
  const unsaved = h('span', { class: 'rf-unsaved', text: 'Unsaved', hidden: !row.unsaved });
  const stmt = h('span', { class: 'rf-stmt', text: row.text || 'No statement yet' });
  const id = h('span', { class: 'rf-id', text: row.id });
  const mark = h('span', { class: `status-dot rf-mark is-${markOf(row.chip)}`, 'aria-hidden': 'true' });
  const state = stateText(h, row.chip);
  const body = top ? [h('span', { class: 'rf-line1' }, stmt), h('span', { class: 'rf-line2' }, id, state, unsaved)] : [id, stmt, state, unsaved];
  return h('button', { type: 'button', class: 'rf-pick', 'data-row': row.id, 'data-path': row.key, 'data-focus': `pick:${row.key}`,
    title: row.text ? `${row.text}${row.chip ? ` · ${row.chip.text}` : ''}` : null, 'aria-current': selected ? 'true' : null,
    onclick: () => { s.row = row.id; if (s.narrow) s.scrollTo = row.id; paint(); } }, mark, body);
}

/** One branch of the tree: a row and, below it, a `.rf-kids` group holding the branches that hang on it. */
function branch(ctx, f, node, top) {
  const { h, doc, s, paint } = ctx;
  const { row } = node;
  const toggle = (set) => () => { if (!set.delete(row.key)) set.add(row.key); paint(); };
  const kids = node.kids.length ? h('div', { class: 'rf-kids', role: 'group' }, node.kids.map((k) => branch(ctx, f, k, false))) : null;
  if (row.kind === 'fold') {
    return h('div', { class: 'rf-branch' },
      h('div', { class: 'rf-node rf-foldline', style: `--d:${row.depth}` },
        h('button', { type: 'button', class: 'rf-poline', 'data-path': row.key, 'data-focus': `line:${row.key}`, 'aria-expanded': row.open ? 'true' : 'false', onclick: toggle(s.unfolded) },
          icon(doc, 'chevron', 12), h('span', { text: row.summary }),
          row.total > 0 ? h('span', { class: 'rf-bar', 'aria-hidden': 'true' }, h('span', { style: `--p:${Math.round((row.done / row.total) * 100)}%` })) : null)),
      kids);
  }
  const cls = `rf-node${top ? ' is-top' : ''}${row.proposed ? ' is-proposed' : ''}${s.row === row.id ? ' is-current' : ''}`;
  return h('div', { class: 'rf-branch' },
    h('div', { class: cls, 'data-path': row.key, style: `--d:${row.depth}` },
      row.hasKids ? h('button', { type: 'button', class: 'rf-fold', 'data-focus': `fold:${row.key}`, 'aria-expanded': row.open ? 'true' : 'false', 'aria-label': `${row.open ? 'Fold' : 'Unfold'} ${row.id}`, onclick: toggle(s.folded) }, icon(doc, 'chevron', 12))
        : h('span', { class: 'rf-fold-slot' }),
      pick(ctx, f, row, top)),
    kids);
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
        h('span', { text: 'Overview' }), open ? h('span', { class: 'rf-state', 'data-tone': 'warn', text: `${open} open` }) : null),
      nestRows(rows).map((n) => (n.row.kind === 'group' ? h('p', { class: 'rf-tree-group', text: n.row.text }) : branch(ctx, f, n, true))),
      s.needsOnly && !rows.length ? h('p', { class: 'rf-note', text: 'Nothing needs you now.' }) : null));
}

const gapKey = (g) => `${g.id}|${g.chip}`;
/** The "Resolve in Chat" button under the Gaps: all the gaps, or the ones picked. It keeps its own text in step with the picks. */
function resolveButton(ctx, f) {
  const { h, s, openChat } = ctx;
  if (!openChat) return { el: null, update() {} };
  const chosen = () => gapsDrawn(f, s.mode, s.proposal).filter((g) => s.gapPicks.has(gapKey(g)));
  const text = () => (s.gapPicks.size ? `Resolve ${chosen().length} in Chat` : 'Resolve all in Chat');
  const button = h('button', { type: 'button', class: 'btn btn-sm btn-primary rf-resolve', text: text(),
    onclick: () => { const picked = chosen(); openChat({ text: resolveText(picked.length ? picked : gapsDrawn(f, s.mode, s.proposal)) }); } });
  const el = h('div', { class: 'rf-resolve-row' }, button, h('span', { class: 'rf-note', text: 'Chat asks what it needs, one gap at a time, and proposes each change.' }));
  return { el, update: () => { button.textContent = text(); } };
}
/** One gap of the Overview: its toggle, then the button that opens the row. The toggle never repaints the page. */
function gapRow(ctx, g, resolve) {
  const { h, doc, s, openChat } = ctx;
  const open = h('button', { type: 'button', class: 'rf-gap', onclick: () => goTo(ctx, g.id) },
    h('span', { class: 'rf-id', text: g.id }), h('span', { class: 'rf-stmt', text: g.statement || 'No statement yet' }), chip(h, g.chip, 'warn'));
  if (!openChat) return open;
  const box = h('span', { class: 'rf-gap-box' });
  const paintBox = (on) => { box.replaceChildren(...(on ? [icon(doc, 'check', 12)] : [])); };
  const on = s.gapPicks.has(gapKey(g));
  const pick = h('button', { type: 'button', class: 'rf-gap-pick', 'aria-pressed': on ? 'true' : 'false', 'aria-label': `Select ${g.id}: ${g.chip}`,
    onclick: () => {
      const now = !s.gapPicks.delete(gapKey(g));
      if (now) s.gapPicks.add(gapKey(g));
      pick.setAttribute('aria-pressed', now ? 'true' : 'false');
      paintBox(now);
      resolve.update();
    } }, box);
  paintBox(on);
  return h('div', { class: 'rf-gaprow' }, pick, open);
}

/** The Overview: what is missing, the gaps, the work, the reopen form and the adds; each card only when it has something. */
export function overview(ctx, f) {
  const { h, doc, s, door, openChat } = ctx;
  const resolve = resolveButton(ctx, f);
  const cardNoted = (title, note, ...kids) => h('div', {}, note ? h('div', { class: 'rf-h-row' }, h('h2', { class: 'rf-h', text: title }), h('span', { class: 'rf-h-note', text: note })) : h('h2', { class: 'rf-h', text: title }), h('div', { class: 'rf-card' }, kids));
  const card = (title, ...kids) => cardNoted(title, null, ...kids);
  const out = [];
  const missing = missingRows(f, s.mode);
  const order = treeOrder(f, s.mode, s.proposal);
  if (missing.length) {
    out.push(card(`What is missing before ${gateSummary(f, s.mode).label.toLowerCase()}`,
      missing.map((m) => h('div', { class: 'rf-missing-line' }, h('span', { text: m.text }), m.id && order.includes(m.id) ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: `Open ${m.id}`, onclick: () => goTo(ctx, m.id) }) : null)),
      door('Ask in Chat what is missing', () => ({ text: DOORS.missing }))));
  }
  for (const part of [verificationCard(ctx, f), acceptanceCard(ctx, f)]) if (part) out.push(part);
  const gaps = gapsDrawn(f, s.mode, s.proposal);
  if (gaps.length) {
    out.push(cardNoted('Gaps', openChat ? 'Select the ones to resolve, or resolve all.' : null, gaps.map((g) => gapRow(ctx, g, resolve)), openChat ? resolve.el : null));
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
    const none = (l) => !f.requirements.some((r) => r.level === l && r.status !== 'dropped');
    // Chat's door is a row of its own above the adds: it is for all of them.
    const withChat = (label, text, note) => {
      const button = door(label, () => ({ text }));
      button?.classList.remove('btn-quiet');
      return button && h('div', { class: 'rf-add-chat' }, button, h('span', { class: 'rf-h-note', text: note }));
    };
    let chat = null;
    if (levels.includes('stakeholder') && none('stakeholder')) chat = withChat('Interview me', DOORS.interview, 'Chat asks you, then suggests the business and stakeholder requirements.');
    else if (levels.includes('software') && (none('software') || underivedStakeholder(f))) chat = withChat('Derive in Chat', DRAFT_TEXT.software, 'Chat asks you, then suggests the system and software requirements.');
    else if (can && !f.tasks.length) chat = withChat('Draft in Chat', DOORS.draftTasks, 'Chat suggests the tasks.');
    out.push(card('Add', chat, levels.map((l) => h('div', { class: 'rf-add' },
      h('button', { type: 'button', class: 'rf-add-row', onclick: () => void addRequirement(ctx, f, { level: l }) }, icon(doc, 'plus', 14), `Add a ${levelOf(l).label.toLowerCase()}`))),
    can ? addTaskForm(ctx, f) : null));
  }
  return h('section', { class: 'rf-item rf-overview' }, out.length ? out : h('p', { class: 'rf-note', text: 'Nothing to do here now.' }));
}
