// ui/public/refinery/page.mjs — the feature page: the stage line, the crumbs, the title and need, the gate, the next
// step, and one of three views: the tree with the selected item, the documents, the history.

import { STAGES, editableLevels, stageOf } from '../../../src/shared/refinery/model.mjs';
import { OUTLINES, renderDocument } from '../../../src/shared/refinery/documents.mjs';
import { icon } from '../icons.mjs';
import { chip } from './shared.mjs';
import { gateSummary, historyDays, nextStep, proposedRows, shortStage, treeOrder } from './derive.mjs';
import { needForm } from './form.mjs';
import { modeSwitch } from './list.mjs';
import { goTo, selectedProposed, selectedRequirement } from './rows.mjs';
import { selectedTask } from './tasks.mjs';
import { overview, treePanel } from './tree.mjs';

function header(ctx, f) {
  const { h, s, drafts, write, paint } = ctx;
  const g = gateSummary(f, s.mode);
  const editing = s.editNeed || drafts.hasDraft(`need:${f.n}`);
  const canEdit = editableLevels(s.mode, f.stage).includes('business');
  return h('div', { class: 'rf-header' },
    h('div', { class: 'rf-title' },
      editing && canEdit ? needForm(ctx, f) : [
        h('h1', { text: f.title }),
        h('p', { class: 'rf-need', text: f.need || 'Not written yet.' }),
        canEdit ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Edit', onclick: () => { s.editNeed = true; paint(); } }) : null]),
    h('div', { class: 'rf-gate' },
      g.accepted ? chip(h, 'Accepted', 'ok') : null,
      g.text ? h('p', { class: 'rf-note', text: g.text }) : null,
      g.gate ? h('button', { type: 'button', class: `btn ${g.enabled ? 'btn-primary' : ''}`.trim(), disabled: !g.enabled, text: g.label,
        onclick: () => { s.row = null; void write('POST', `/api/refinery/features/${f.n}/gates/${g.gate}`); } }) : null));
}

/** The "Next step" line under the header (T13). */
function nextLine(ctx, f) {
  const { h, s } = ctx;
  const n = nextStep(f, s.mode);
  return h('section', { class: `rf-next is-${n.tone}`, 'aria-label': 'Next step' },
    h('span', { class: 'rf-next-kicker', text: n.kicker }), h('p', { class: 'rf-next-text', text: n.text }),
    n.goTo && treeOrder(f, s.mode, s.proposal).includes(n.goTo) ? h('button', { type: 'button', class: 'btn btn-sm', text: `Go to ${n.goTo}`, onclick: () => goTo(ctx, n.goTo) }) : null);
}

/** The item the tree selects. A selection the tree no longer draws falls back to the Overview (T18, C3). */
function selectedItem(ctx, f) {
  const { s } = ctx;
  if (s.row !== null && !treeOrder(f, s.mode, s.proposal).includes(s.row)) { s.row = null; s.editing = null; }
  const { added } = proposedRows(f, s.proposal);
  const proposed = s.row ? [...Object.values(added).flat()].find((a) => a.id === s.row) : null;
  const r = s.row && !proposed ? f.requirements.find((x) => x.id === s.row && x.status !== 'dropped') : null;
  const t = s.row && !proposed && !r ? f.tasks.find((x) => x.id === s.row) : null;
  return proposed ? selectedProposed(ctx, f, proposed) : r ? selectedRequirement(ctx, f, r) : t ? selectedTask(ctx, f, t) : overview(ctx, f);
}

/** The narrow tree view: the tree above the selected item, with a way back up. */
function splitView(ctx, f) {
  const { h, s } = ctx;
  const item = selectedItem(ctx, f);
  item.prepend(h('button', { type: 'button', class: 'rf-totree', text: 'Back to the tree', onclick: () => {
    const tree = [...ctx.host.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === s.row) || ctx.host.querySelector('.rf-tree');
    if (typeof tree?.scrollIntoView === 'function') tree.scrollIntoView({ block: 'start' });
  } }));
  return h('div', { class: 'rf-split' }, treePanel(ctx, f), item);
}

export function documentsView(ctx, f) {
  const { h, s, doc, paint } = ctx;
  const copy = async () => {
    const kind = s.kind;
    const at = s.open;
    try {
      const nav = doc.defaultView.navigator;
      if (!nav?.clipboard) throw new Error('the clipboard is not available');
      await nav.clipboard.writeText(renderDocument(kind, f));
      if (s.open === at && s.kind === kind) s.copied = kind;
      s.msg = '';
    } catch (err) { s.msg = `Could not copy: ${err && err.message ? err.message : String(err)}`; }
    paint();
  };
  return h('section', { class: 'rf-section' },
    h('div', { class: 'rf-section-head' },
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Specification' }, Object.keys(OUTLINES).map((k) => h('button', { type: 'button', 'aria-pressed': s.kind === k ? 'true' : 'false', text: k, onclick: () => { s.kind = k; s.copied = null; paint(); } }))),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: s.copied === s.kind ? 'Copied' : 'Copy as Markdown', onclick: copy })),
    h('div', { class: 'rf-card' }, h('pre', { class: 'rf-doc', text: renderDocument(s.kind, f) })));
}

export function historyView(ctx, f) {
  const { h } = ctx;
  const days = historyDays(f.events, new Date());
  if (!days.length) return h('p', { class: 'rf-note', text: 'Nothing has happened yet.' });
  return days.map((d) => h('section', { class: 'rf-section' }, h('h2', { class: 'rf-h', text: d.label }),
    h('div', { class: 'rf-card' }, d.rows.map((r) => h('div', { class: 'rf-event' }, h('span', { class: 'rf-time', text: r.time }), h('span', { class: 'rf-stmt', text: r.what }), h('span', { class: 'rf-note', text: r.who }))))));
}

/** Whether the feature page draws the tree as a full-height pane beside everything else. */
export const panesLayout = (s) => s.view === 'list' && !s.narrow;

/** The page's own lines above the view: the stage line, the crumbs, the header, the reopened line and the next step. */
function pageHead(ctx, f) {
  const { h, s, doc, route, paint } = ctx;
  const stage = stageOf(f.stage);
  const view = (key, label) => h('button', { type: 'button', class: 'rf-crumb', 'aria-current': s.view === key ? 'page' : null, text: label, onclick: () => { s.view = key; paint(); } });
  return [
    h('div', { class: 'rf-topline' },
      h('nav', { class: 'rf-stages', 'aria-label': 'Stage' }, STAGES.map((st) => h('span', { class: 'rf-stage', title: st.label, 'aria-current': st.key === f.stage ? 'step' : null, text: shortStage(st.key) })),
        stage?.turn === s.mode ? chip(h, 'Your turn', 'blue') : null),
      modeSwitch(ctx)),
    h('nav', { class: 'rf-crumbs', 'aria-label': 'Feature' },
      h('button', { type: 'button', class: 'rf-crumb rf-back', onclick: () => route?.('') }, icon(doc, 'chevron', 14), 'Requirements'),
      view('list', `#${f.n}`), view('documents', 'Documents'), view('history', 'History'),
      ctx.door('Ask in Chat', () => ({}))),
    header(ctx, f),
    f.reopened ? h('p', { class: 'rf-reopened', text: `Reopened${f.reopened.who ? ` by ${f.reopened.who}` : ''} from ${stageOf(f.reopened.from).label}: ${f.reopened.why}` }) : null,
    nextLine(ctx, f)];
}

/** The feature page. `msg` (the refusal line) is drawn inside the right pane in the panes layout; elsewhere paint places it. */
export function featurePage(ctx, f, { msg = null } = {}) {
  const { h, s } = ctx;
  if (panesLayout(s)) {
    const item = selectedItem(ctx, f);
    return h('div', { class: `rf-page is-tree is-panes${s.treeShut ? ' is-shut' : ''}`, 'aria-label': `Feature ${f.n}` },
      treePanel(ctx, f),
      h('div', { class: 'rf-main' }, h('div', { class: 'rf-main-in' }, msg, pageHead(ctx, f), h('div', { class: 'rf-views' }, item))));
  }
  const body = s.view === 'documents' ? documentsView(ctx, f) : s.view === 'history' ? historyView(ctx, f) : splitView(ctx, f);
  return h('div', { class: `rf-page${s.view === 'list' ? ' is-tree' : ''}`, 'aria-label': `Feature ${f.n}` }, pageHead(ctx, f), h('div', { class: 'rf-views' }, body));
}
