// ui/public/refinery/page.mjs — the feature page: the stage line, the crumbs, the title and need, the gate, what is
// missing, and one of three views: the levels and tasks, the documents, the history.

import { STAGES, editableLevels, stageOf } from '../../../src/shared/refinery/model.mjs';
import { OUTLINES, renderDocument } from '../../../src/shared/refinery/documents.mjs';
import { DOORS } from '../../../src/shared/refinery/chat-texts.mjs';
import { icon } from '../icons.mjs';
import { chip } from './shared.mjs';
import { gateSummary, historyDays, shortStage } from './derive.mjs';
import { needForm } from './form.mjs';
import { modeSwitch } from './list.mjs';
import { gapsSection, levelSections } from './rows.mjs';
import { tasksSection } from './tasks.mjs';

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
      h('p', { class: 'rf-note', text: g.text }),
      g.gate ? h('button', { type: 'button', class: `btn ${g.enabled ? 'btn-primary' : ''}`.trim(), disabled: !g.enabled, text: g.label,
        onclick: () => { s.row = null; void write('POST', `/api/refinery/features/${f.n}/gates/${g.gate}`); } }) : null));
}

function missing(ctx, f) {
  const { h, s, door } = ctx;
  const g = gateSummary(f, s.mode);
  if (!g.gate || !g.open.length) return null;
  return h('details', { class: 'rf-missing', 'data-key': `missing:${f.n}` }, h('summary', { text: 'What is missing' }),
    h('ul', {}, g.open.map((c) => h('li', { text: `${c.label}. ${c.detail}` }))),
    door('Ask in Chat what is missing', () => ({ text: DOORS.missing })));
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

export function featurePage(ctx, f) {
  const { h, s, doc, route, paint } = ctx;
  const stage = stageOf(f.stage);
  const view = (key, label) => h('button', { type: 'button', class: 'rf-crumb', 'aria-current': s.view === key ? 'page' : null, text: label, onclick: () => { s.view = key; paint(); } });
  const body = s.view === 'documents' ? documentsView(ctx, f) : s.view === 'history' ? historyView(ctx, f) : [gapsSection(ctx, f), levelSections(ctx, f), tasksSection(ctx, f)];
  return h('div', { class: 'rf-page', 'aria-label': `Feature ${f.n}` },
    h('div', { class: 'rf-topline' },
      h('nav', { class: 'rf-stages', 'aria-label': 'Stage' }, STAGES.map((st) => h('span', { class: 'rf-stage', title: st.label, 'aria-current': st.key === f.stage ? 'step' : null, text: shortStage(st.key) })),
        stage?.turn === s.mode ? chip(h, 'Your turn', 'blue') : null),
      modeSwitch(ctx)),
    h('nav', { class: 'rf-crumbs', 'aria-label': 'Feature' },
      h('button', { type: 'button', class: 'rf-crumb rf-back', onclick: () => route?.('') }, icon(doc, 'chevron', 14), 'Requirements'),
      view('list', `#${f.n}`), view('documents', 'Documents'), view('history', 'History'),
      ctx.door('Ask in Chat', () => ({}))),
    header(ctx, f), missing(ctx, f),
    f.reopened ? h('p', { class: 'rf-reopened', text: `Reopened${f.reopened.who ? ` by ${f.reopened.who}` : ''} from ${stageOf(f.reopened.from).label}: ${f.reopened.why}` }) : null,
    h('div', { class: 'rf-views' }, body));
}
