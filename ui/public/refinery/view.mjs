// ui/public/refinery/view.mjs — the Refinery page (proof of concept, behind the refinery flag): a list of features, and
// the opened feature as one page with every level on it plus a Documents and a History view. A PO mode and a Developer
// mode show the same data; the mode decides whose turn it is and what can be edited. Every write answers with the whole
// board, so the page repaints from one shape. This file holds the mount, the state, the writes and the repaint; the
// parts that draw are list.mjs, page.mjs, rows.mjs, form.mjs and tasks.mjs. Nothing here runs at load time.

import { taskState } from '../../../src/shared/refinery/model.mjs';
import { icon } from '../icons.mjs';
import { LAYOUT_KEY, MODE_KEY, makeDrafts, makeH, staleFields } from './shared.mjs';
import { proposalApplies, rfTabFor } from './derive.mjs';
import { listView } from './list.mjs';
import { featurePage } from './page.mjs';
import { loadProjects, loadWorkflows, workflowNameOf } from './tasks.mjs';

export { staleFields };

/**
 * Mount the page into `host`. `route(p)` moves the hash ('' is #refinery, '12' opens feature 12).
 * `openChat` opens the side chat and fills its composer without sending; without it the page has no door into Chat.
 * @param {{doc: Document, host: Element|null, route?: (p: string) => void, fetchImpl?: typeof fetch, storage?: Storage,
 *   openChat?: (o: {text?: string, quote?: {text: string, src?: string}}) => void}} deps
 */
export function mountRefineryView(deps = {}) {
  const { doc, host, route, openChat } = deps;
  const fetchImpl = deps.fetchImpl || ((...a) => fetch(...a));
  const storage = deps.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  const s = { shown: false, features: null, error: '', msg: '', mode: 'po', layout: 'columns', open: null, creating: false, view: 'list', kind: 'StRS', copied: null, row: null, editing: null, editNeed: false,
    proposal: null, proposals: new Map(), scrollTo: null, projects: null, projectsAsked: false, workflows: null, form: null };   // form: { kind: 'start' | 'done' | 'project', taskId?, … }
  try { if (storage && storage.getItem(MODE_KEY) === 'dev') s.mode = 'dev'; } catch { /* storage refused */ }
  try { if (storage && storage.getItem(LAYOUT_KEY) === 'list') s.layout = 'list'; } catch { /* storage refused */ }
  const h = makeH(doc);
  const drafts = makeDrafts({ storage, h });

  async function api(method, path, body) {
    const res = await fetchImpl(path, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code, ids: data.ids });
    return data;
  }
  /** A write: the answer is the new board. A refusal shows its reason above the page and changes nothing. */
  async function write(method, path, body = {}, after) {
    let ok = true;
    try {
      const data = await api(method, path, { ...body, mode: s.mode });
      s.features = data.features;
      s.msg = '';
      after?.();
    } catch (err) {
      ok = false;
      s.msg = err && err.message ? err.message : String(err);
    }
    paint();
    return ok;
  }

  /** A door into Chat: a quiet button that opens the side chat with `what()` in the composer. Nothing is sent. */
  const door = (label, what) => (openChat ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet rf-ask', onclick: () => openChat(what()) }, icon(doc, 'chat', 14), label) : null);

  async function load() {
    try {
      const data = await api('GET', '/api/refinery');
      if (JSON.stringify(data.features) === JSON.stringify(s.features)) return;   // our own write's echo: nothing to repaint
      s.features = data.features;
      s.error = '';
    } catch (err) {
      s.error = err && err.message ? err.message : String(err);
    }
    if (s.shown) paint();
  }

  const current = () => (s.features || []).find((f) => f.n === s.open) || null;
  const ctx = { doc, host, h, s, route, openChat, api, write, current, door, drafts, workflowName: workflowNameOf(s),
    paint: () => paint(), setMode: (m) => setMode(m), setLayout: (l) => setLayout(l), reset: () => { route?.(''); void write('POST', '/api/refinery/reset', {}, () => drafts.clear()); } };
  ctx.loadProjects = () => loadProjects(ctx);
  ctx.loadWorkflows = () => loadWorkflows(ctx);

  function setLayout(layout) {
    s.layout = layout === 'list' ? 'list' : 'columns';
    try { storage?.setItem(LAYOUT_KEY, s.layout); } catch { /* storage refused */ }
    paint();
  }

  function setMode(mode) {
    s.mode = mode;
    try { storage?.setItem(MODE_KEY, mode); } catch { /* storage refused */ }
    s.row = null;
    s.form = null;
    s.editing = null;
    s.editNeed = false;
    paint();
  }

  // The chat card says what Chat proposes (chat-card.mjs); a waiting proposal that still applies is drawn as proposed
  // rows. Nothing is written. The card is rebuilt on every change and every chat mount, so the same event repeats.
  // Kept per feature, whichever feature is open, so a proposal that arrives before the page opens its feature (or while
  // the board loads) still shows; `paint` picks the open feature's entry and drops it once it is known not to apply.
  const onProposal = (e) => {
    const d = e.detail || {};
    if (!Number.isInteger(d.feature)) return;
    const kept = s.proposals.get(d.feature);
    if (d.state === 'waiting') {
      const next = { feature: d.feature, cardId: d.cardId, summary: d.summary, changes: d.changes };
      if (kept && JSON.stringify(kept) === JSON.stringify(next)) return;
      s.proposals.set(d.feature, next);
    } else if (kept && d.cardId === kept.cardId) s.proposals.delete(d.feature);
    else return;
    if (s.shown && d.feature === s.open) paint();
  };
  doc?.addEventListener('refinery:proposal', onProposal);

  /** What a rebuild of the page would lose while somebody types: the focused field, the opened details and the scroll. */
  let lastPlace = '';
  function holdPlace() {
    const el = doc.activeElement;
    const form = el && el.name && host.contains(el) ? el.closest('form[data-key]') : null;
    const valued = el && (el.type === 'checkbox' || el.tagName === 'BUTTON');
    const focus = form ? { key: form.dataset.key, name: el.name, value: valued ? el.value : null, from: el.selectionStart, to: el.selectionEnd } : null;
    const opened = new Set([...host.querySelectorAll('details[data-key][open]')].map((d) => d.dataset.key));
    const top = host.scrollTop;
    const board = host.querySelector('.rf-board')?.scrollLeft;
    const same = lastPlace === `${s.open}|${s.view}`;
    return () => {
      lastPlace = `${s.open}|${s.view}`;
      host.scrollTop = same ? top : 0;
      const now = host.querySelector('.rf-board');
      if (now && same && typeof board === 'number') now.scrollLeft = board;
      for (const d of host.querySelectorAll('details[data-key]')) if (opened.has(d.dataset.key)) d.open = true;
      if (!focus) return;
      const again = [...host.querySelectorAll('form[data-key]')].find((x) => x.dataset.key === focus.key);
      const target = again && [...again.elements].find((x) => x.name === focus.name && (focus.value === null || x.value === focus.value));
      if (!target) return;
      target.focus();
      if (typeof focus.from === 'number') target.setSelectionRange(focus.from, focus.to);
    };
  }
  function paint() {
    if (!host) return;
    const f = current();
    const kept = s.open === null ? null : s.proposals.get(s.open) || null;
    if (kept && f && !proposalApplies(f, kept)) { s.proposals.delete(s.open); s.proposal = null; }   // gone for good: it no longer applies
    else s.proposal = f ? kept : null;   // not loaded yet: kept, and not drawn
    if (s.form?.taskId) {   // a form for work that can no longer be started or marked done
      const t = f?.tasks.find((x) => x.id === s.form.taskId);
      if (!t || f.stage !== 'build' || !['todo', 'failed'].includes(taskState(t))) s.form = null;
    }
    const restore = holdPlace();
    if (s.error || !s.features) {
      host.replaceChildren(h('p', { class: 'empty-line', text: s.error ? `Refinery could not load: ${s.error}` : 'Loading…' }));
      return;
    }
    host.replaceChildren(h('p', { class: 'rf-msg', 'aria-live': 'polite', text: s.msg }), f ? featurePage(ctx, f) : listView(ctx));
    restore();
    if (s.scrollTo) {
      const el = [...host.querySelectorAll('[data-row]')].find((x) => x.dataset.row === s.scrollTo);
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
      s.scrollTo = null;
    }
    if (s.mode === 'dev' && f && (f.stage === 'plan' || f.stage === 'build') && !s.projectsAsked) void loadProjects(ctx);
  }

  const view = {
    /** `#refinery` is the list; `#refinery/<n>` opens that feature's page. */
    async show(param = '') {
      const n = /^\d+$/.test(String(param)) ? Number(param) : null;
      if (n !== s.open) {
        Object.assign(s, { open: n, row: null, form: null, msg: '', view: 'list', editing: null, editNeed: false, copied: null, proposal: null });   // the kept proposals stay: they return when the feature opens again
        if (n !== null) s.creating = false;
      }
      if (!s.shown) { s.projects = null; s.projectsAsked = false; s.workflows = null; }   // back on the page: they may have changed
      s.shown = true;
      paint();
      await load();
      if (s.shown && s.open !== null && s.features && !current()) route?.('');   // a number that is no feature
    },
    /** What the page tells Chat about itself (app.js getPageContext): ids only, never what is typed. */
    context() {
      const f = current();
      return { rfFeature: s.open || null, rfTab: s.open ? rfTabFor({ f, mode: s.mode, view: s.view, row: s.view === 'list' ? s.row : null }) : null,
        rfRow: s.open && s.view === 'list' ? s.row : null, rfMode: s.mode, rfStage: f?.stage ?? null };
    },
    leave() { s.shown = false; },
    /** Another tab (or this one) wrote to the board. */
    async changed() { if (s.shown) await load(); },
    destroy() { s.shown = false; doc?.removeEventListener('refinery:proposal', onProposal); host?.replaceChildren(); },
  };
  return view;
}
