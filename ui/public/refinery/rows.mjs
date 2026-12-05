// ui/public/refinery/rows.mjs — the requirement levels of the feature page: a section per level, a row per
// requirement that opens in place, the chain of a row, the Gaps list and the rows a waiting Chat proposal would add.

import { levelOf, reopenTarget } from '../../../src/shared/refinery/model.mjs';
import { checkRequirement, failing } from '../../../src/shared/refinery/checks.mjs';
import { DOORS, DRAFT_TEXT } from '../../../src/shared/refinery/chat-texts.mjs';
import { icon } from '../icons.mjs';
import { chip } from './shared.mjs';
import { chainOf, dotsOf, gapsOf, levelsToDraw, proposedRows, statusChips, traceText, vagueSpans } from './derive.mjs';
import { checkChips, reopenForm, requirementForm, suspectWhy } from './form.mjs';

const live = (f) => f.requirements.filter((r) => r.status !== 'dropped');

/** Open the row `id` of the list view and bring it into sight. */
export function goTo(ctx, id) {
  const { s, paint } = ctx;
  s.row = id; s.view = 'list'; s.scrollTo = id;
  paint();
}

/** The chain of a requirement or task: what it derives from, itself, what derives from it, and the gaps. */
export function chainBlock(ctx, f, id) {
  const { h } = ctx;
  const steps = chainOf(f, id);
  if (steps.length < 2) return null;
  const isTask = f.tasks.some((t) => t.id === id);
  return h('div', { class: 'rf-chain' }, h('span', { class: 'rf-label', text: 'Chain' }),
    steps.map((x) => {
      const style = `--d:${x.depth}`;
      if (x.kind === 'gap') return h('div', { class: 'rf-link is-gap', style }, h('span', { class: 'rf-elbow' }), chip(h, x.chip, 'warn'));
      if (x.kind === 'self') return h('div', { class: 'rf-link is-self', style }, h('span', { class: 'rf-elbow' }), h('b', { text: isTask ? 'This task' : 'This requirement' }), h('span', { text: x.id }));
      return h('button', { type: 'button', class: 'rf-link', style, onclick: () => goTo(ctx, x.id) }, h('span', { class: 'rf-elbow' }), h('span', { class: 'rf-id', text: x.id }), h('span', { text: x.statement || '' }));
    }));
}

/** The Gaps list above the levels. */
export function gapsSection(ctx, f) {
  const { h, s } = ctx;
  const gaps = gapsOf(f, s.mode);
  if (!gaps.length) return null;
  return h('section', { class: 'rf-section rf-gaps' }, h('h2', { class: 'rf-h', text: 'Gaps' }),
    h('div', { class: 'rf-card' }, gaps.map((g) => h('button', { type: 'button', class: 'rf-gap', onclick: () => goTo(ctx, g.id) },
      h('span', { class: 'rf-id', text: g.id }), h('span', { class: 'rf-stmt', text: g.statement || 'No statement yet' }), chip(h, g.chip, 'warn')))));
}

function readView(ctx, f, r, changed, editable) {
  const { h, s, paint, door } = ctx;
  const dev = levelOf(r.level).mode === 'dev';
  const rows = checkRequirement(r, live(f));
  const facts = [['Type', r.type], ['Version', String(r.version)], ['Owner', r.owner], ['Source', r.source], ['Stakeholder priority', r.priority], ['Rationale', r.rationale], ['Risk', r.risk],
    ...(dev ? [['Difficulty', r.difficulty], ['Verification method', r.method]] : []), ['Derives from', (r.derivesFrom || []).join(', ')]];
  const said = r.level === 'stakeholder' ? ['Accepted when', r.acceptance] : dev ? ['Passes when', r.criterion] : null;
  const fix = failing(rows).length ? door('Fix this in Chat', () => ({ text: DOORS.fix,
    quote: { text: `${r.id}: ${r.statement}\n\nFailing checks:\n${failing(rows).map((c) => `- ${c.label}: ${c.detail}`).join('\n')}`, src: `Refinery ${r.id}` } })) : null;
  return h('div', { class: 'rf-row-open' },
    h('p', { class: 'rf-statement' }, vagueSpans(r.statement || '').map((p) => (p.mark ? h('mark', { text: p.text }) : p.text))),
    checkChips(ctx, rows),
    said ? h('div', { class: 'rf-said' }, h('span', { class: 'rf-label', text: said[0] }), h('p', { text: said[1] || 'Not said yet' })) : null,
    h('dl', { class: 'rf-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v || '–' })])),
    r.suspect ? h('p', { class: 'rf-note', text: `Suspect: ${suspectWhy(f, r)}` }) : null,
    chainBlock(ctx, f, r.id),
    h('div', { class: 'rf-actions' },
      editable && !changed ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => { s.editing = r.id; paint(); } }) : null, fix));
}

/** A requirement row. `opts.editable`: its level may be edited now. */
export function requirementRow(ctx, f, r, opts = {}) {
  const { h, s, drafts, paint } = ctx;
  const changed = s.proposal ? proposedRows(f, s.proposal).changed[r.id] : null;
  const open = s.row === r.id;
  const key = `req:${f.n}:${r.id}`;
  const chips = statusChips(f, r, false);
  if (changed) chips[chips.length - 1] = { text: 'Proposed', tone: 'blue' };
  const dots = dotsOf(f, changed ? { ...r, ...changed.set } : r);
  const trace = traceText(f, r);
  const form = open && opts.editable && !changed && (s.editing === r.id || drafts.hasDraft(key));
  return h('div', { class: `rf-row${changed ? ' is-proposed' : ''}`, 'data-row': r.id },
    h('button', { type: 'button', class: 'rf-row-head', 'aria-expanded': open ? 'true' : 'false', onclick: () => { s.row = open ? null : r.id; paint(); } },
      h('span', { class: 'rf-id', text: r.id }),
      h('span', { class: 'rf-stmt' }, changed?.text != null ? [changed.text, h('del', { text: r.statement })] : (r.statement || 'No statement yet')),
      h('span', { class: 'rf-trace', text: trace }),
      h('span', { class: 'rf-dots', 'aria-hidden': 'true' }, dots.map((d) => h('span', { class: `rf-dot is-${d}` }))),
      h('span', { class: 'rf-row-end' }, chip(h, 'Unsaved', 'warn', { class: 'rf-chip warn rf-unsaved', hidden: !drafts.hasDraft(key) }), chips.map((c) => chip(h, c.text, c.tone)))),
    open ? (form ? requirementForm(ctx, f, r) : readView(ctx, f, r, changed, opts.editable)) : null);
}

/** A row a waiting proposal would add: not openable, no dots. */
export function proposedRow(ctx, item) {
  const { h } = ctx;
  return h('div', { class: 'rf-row is-proposed', 'data-row': item.id },
    h('div', { class: 'rf-row-head rf-static' }, h('span', { class: 'rf-id', text: item.id }), h('span', { class: 'rf-stmt', text: item.statement ?? item.title ?? '' }),
      h('span', { class: 'rf-trace' }), h('span', { class: 'rf-dots' }), h('span', { class: 'rf-row-end' }, chip(h, 'Proposed', 'blue'))));
}

function addRow(ctx, f, key, rows) {
  const { h, doc, s, write, paint, current } = ctx;
  const level = levelOf(key);
  return h('div', { class: 'rf-add' },
    h('button', { type: 'button', class: 'rf-add-row', onclick: async () => {
      const before = new Set(f.requirements.map((r) => r.id));
      await write('POST', `/api/refinery/features/${f.n}/requirements`, { level: key });
      const added = (current()?.requirements || []).find((r) => !before.has(r.id));
      if (added && s.open === f.n) { s.row = s.editing = added.id; paint(); }
    } }, icon(doc, 'plus', 14), `Add a ${level.label.toLowerCase()}`),
    !rows.length && DRAFT_TEXT[key] ? ctx.door('Draft in Chat', () => ({ text: DRAFT_TEXT[key] })) : null,
    !rows.length && key === 'stakeholder' ? ctx.door('Interview me', () => ({ text: DOORS.interview })) : null);
}

/** A section per requirement level the mode and stage draw (D6, D7); Tasks are drawn by tasks.mjs. */
export function levelSections(ctx, f) {
  const { h, s } = ctx;
  const added = s.proposal ? proposedRows(f, s.proposal).added : {};
  return levelsToDraw(f, s.mode, s.proposal).filter((e) => e.key !== 'tasks').map((entry) => {
    const level = levelOf(entry.key);
    const rows = live(f).filter((r) => r.level === entry.key);
    const head = h('div', { class: 'rf-section-head' }, h('h2', { class: 'rf-h', text: level.label.split(' ')[0] }), entry.note ? h('span', { class: 'rf-note', text: entry.note }) : null);
    if (entry.locked) return h('section', { class: 'rf-section', 'data-level': entry.key }, head, h('p', { class: 'rf-note', text: entry.locked }));
    const proposed = added[entry.key] || [];
    const target = !entry.editable && level.mode === s.mode && reopenTarget(s.mode, f.stage) === entry.key ? entry.key : null;
    return h('section', { class: 'rf-section', 'data-level': entry.key }, head,
      rows.length || proposed.length || entry.editable ? h('div', { class: 'rf-card' },
        rows.map((r) => requirementRow(ctx, f, r, { editable: entry.editable })), proposed.map((p) => proposedRow(ctx, p)),
        entry.editable ? addRow(ctx, f, entry.key, rows) : null) : h('p', { class: 'rf-note', text: 'None yet.' }),
      reopenForm(ctx, f, target));
  });
}
