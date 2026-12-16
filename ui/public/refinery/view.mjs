// ui/public/refinery/view.mjs — the Refinery page (proof of concept, behind the refinery flag): a list of features, and
// the opened feature as one page with every level on it plus a Documents and a History view. A PO mode and a Developer
// mode show the same data; the mode decides whose turn it is and what can be edited. Every write answers with the whole
// board, so the page repaints from one shape. This file holds the mount, the state, the writes and the repaint; the
// parts that draw are list.mjs, page.mjs, rows.mjs, tree.mjs, form.mjs and tasks.mjs. Nothing here runs at load time.

import { taskState } from '../../../src/shared/refinery/model.mjs';
import { icon } from '../icons.mjs';
import { mountRunsResize } from '../runs-resize.mjs';
import { LAYOUT_KEY, MODE_KEY, TREE_KEY, TREE_W_KEY, makeDrafts, makeH, staleFields } from './shared.mjs';
import { gapsDrawn, proposalApplies, rfTabFor } from './derive.mjs';
import { listView } from './list.mjs';
import { featurePage } from './page.mjs';
import { loadProjects, loadWorkflows, workflowNameOf } from './tasks.mjs';

export { staleFields };

/**
 * Mount the page into `host`. `route(p)` moves the hash ('' is #refinery, '12' opens feature 12).
 * `openChat` opens the side chat and fills its composer without sending; without it the page has no door into Chat.
 * `events` is where the proposal events of the Chat cards are heard and sent (default: the document), and `onTour` gives
 * the board its Walkthrough button; without it there is none.
 * @param {{doc: Document, host: Element|null, route?: (p: string) => void, fetchImpl?: typeof fetch, storage?: Storage,
 *   events?: EventTarget, onTour?: () => void,
 *   openChat?: (o: {text?: string, quote?: {text: string, src?: string}}) => void}} deps
 */
export function mountRefineryView(deps = {}) {
  const { doc, host, route, openChat, onTour } = deps;
  const bus = deps.events || doc;
  const fetchImpl = deps.fetchImpl || ((...a) => fetch(...a));
  // A browser that blocks site data throws on reading `localStorage` itself: the page then keeps no stored choice.
  let storage = deps.storage || null;
  if (!storage) { try { storage = typeof localStorage !== 'undefined' ? localStorage : null; } catch { storage = null; } }
  const s = { shown: false, features: null, error: '', msg: '', mode: 'po', layout: 'columns', open: null, creating: false, view: 'list', kind: 'StRS', copied: null, row: null, editing: null, editNeed: false,
    proposal: null, proposals: new Map(), gapPicks: new Set(), propEdit: null, answering: null, scrollTo: null, projects: null, projectsAsked: false, workflows: null, form: null,
    treeShut: false, folded: new Set(), unfolded: new Set(), needsOnly: false, narrow: false };   // form: { kind: 'start' | 'done' | 'project', taskId?, … }
  try { if (storage && storage.getItem(MODE_KEY) === 'dev') s.mode = 'dev'; } catch { /* storage refused */ }
  try { if (storage && storage.getItem(LAYOUT_KEY) === 'list') s.layout = 'list'; } catch { /* storage refused */ }
  try { if (storage && storage.getItem(TREE_KEY) === 'shut') s.treeShut = true; } catch { /* storage refused */ }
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
  const ctx = { doc, host, h, s, route, openChat, onTour, api, write, current, door, drafts, workflowName: workflowNameOf(s),
    paint: () => paint(), setMode: (m) => setMode(m), setLayout: (l) => setLayout(l), setTreeShut: (v) => setTreeShut(v), reset: () => { route?.(''); void write('POST', '/api/refinery/reset', {}, () => drafts.clear()); } };
  ctx.loadProjects = () => loadProjects(ctx);
  ctx.loadWorkflows = () => loadWorkflows(ctx);

  function setLayout(layout) {
    s.layout = layout === 'list' ? 'list' : 'columns';
    try { storage?.setItem(LAYOUT_KEY, s.layout); } catch { /* storage refused */ }
    paint();
  }

  function setTreeShut(v) {
    s.treeShut = !!v;
    try { storage?.setItem(TREE_KEY, s.treeShut ? 'shut' : 'open'); } catch { /* storage refused */ }
    paint();
  }

  function setMode(mode) {
    s.mode = mode;
    try { storage?.setItem(MODE_KEY, mode); } catch { /* storage refused */ }
    s.row = null;
    s.form = null;
    s.editing = null;
    s.propEdit = null;
    s.editNeed = false;
    s.answering = null;
    paint();
  }

  // The chat card says what Chat proposes (chat-card.mjs); a waiting proposal that still applies is drawn as proposed
  // rows. Nothing is written. The card is rebuilt on every change and every chat mount, so the same event repeats.
  // Kept per feature, whichever feature is open, so a proposal that arrives before the page opens its feature (or while
  // the board loads) still shows; `paint` picks the open feature's entry and drops it once it is known not to apply.
  /** Every path that lets go of a kept proposal: its typing goes with it, and a form open on it closes. */
  const dropProposal = (n, kept) => {
    s.proposals.delete(n);
    drafts.dropPrefix(`prop:${kept.cardId}:`);
    if (s.propEdit?.cardId === kept.cardId) s.propEdit = null;
    if (typeof s.editing === 'string' && s.editing.startsWith(`prop:${kept.cardId}:`)) s.editing = null;
  };
  const onProposal = (e) => {
    const d = e.detail || {};
    if (!Number.isInteger(d.feature)) return;
    const kept = s.proposals.get(d.feature);
    if (d.state === 'waiting') {
      const next = { feature: d.feature, cardId: d.cardId, summary: d.summary, changes: d.changes };
      if (kept && JSON.stringify(kept) === JSON.stringify(next)) return;
      if (kept && kept.cardId !== next.cardId) dropProposal(d.feature, kept);
      s.proposals.set(d.feature, next);
    } else if (kept && d.cardId === kept.cardId) dropProposal(d.feature, kept);
    else return;
    if (s.shown && d.feature === s.open) paint();
  };
  bus?.addEventListener('refinery:proposal', onProposal);
  // The chat card answers the page's edit of a proposed row (chat-card.mjs): saved, refused with reasons, or failed.
  const onEditResult = (e) => {
    const d = e.detail || {};
    const edit = s.propEdit;
    if (!edit || d.cardId !== edit.cardId || d.index !== edit.index) return;
    if (d.ok) { drafts.dropDraft(edit.key); if (s.editing === edit.key) s.editing = null; s.propEdit = null; }
    else s.propEdit = { ...edit, busy: false, reasons: d.reasons || null, error: d.error || null };
    if (s.shown) paint();
  };
  bus?.addEventListener('refinery:proposal-edit-result', onEditResult);
  /** Save `set` into the proposed change `change` (an entry of proposedRows) by asking the chat card that holds it. */
  ctx.editProposal = (change, set) => {
    const p = s.proposal;
    if (!p) return;
    s.propEdit = { key: `prop:${p.cardId}:${change.index}`, cardId: p.cardId, index: change.index, busy: false, reasons: null, error: null };
    const Event = doc?.defaultView?.CustomEvent;
    const detail = { feature: s.open, cardId: p.cardId, index: change.index, set, taken: false };
    if (typeof Event === 'function') bus.dispatchEvent(new Event('refinery:proposal-edit', { detail }));
    if (detail.taken) s.propEdit.busy = true; else s.propEdit.error = 'Open the chat that proposed this to edit it.';
    paint();
  };

  /** What a rebuild of the page would lose while somebody types: the focused field, the opened details and the scroll. */
  let lastPlace = '';
  let fresh = false;   // set by `present` for its one paint: nothing of the page it replaces is carried over
  function holdPlace() {
    const carry = !fresh;
    fresh = false;
    const el = carry ? doc.activeElement : null;
    const form = el && el.name && host.contains(el) ? el.closest('form[data-key]') : null;
    const valued = el && (el.type === 'checkbox' || el.tagName === 'BUTTON');
    const focus = form ? { key: form.dataset.key, name: el.name, value: valued ? el.value : null, from: el.selectionStart, to: el.selectionEnd } : null;
    const treeFocus = !form && el && host.contains(el) && el.closest('.rf-tree') ? el.dataset.focus || null : null;
    const opened = new Set(carry ? [...host.querySelectorAll('details[data-key][open]')].map((d) => d.dataset.key) : []);
    const top = host.scrollTop;
    const board = host.querySelector('.rf-board')?.scrollLeft;
    const treeTop = host.querySelector('.rf-tree-body')?.scrollTop ?? 0;
    const mainTop = host.querySelector('.rf-main')?.scrollTop ?? 0;
    const oldItem = host.querySelector('.rf-item');
    const itemId = oldItem ? oldItem.dataset.item ?? null : undefined;   // the item that was drawn, not s.row: a click has changed that already
    const same = carry && lastPlace === `${s.open}|${s.view}|${s.narrow}`;
    return () => {
      lastPlace = `${s.open}|${s.view}|${s.narrow}`;
      host.scrollTop = same ? top : 0;
      const now = host.querySelector('.rf-board');
      if (now && same && typeof board === 'number') now.scrollLeft = board;
      const body = host.querySelector('.rf-tree-body');
      if (body) body.scrollTop = same ? treeTop : 0;
      const main = host.querySelector('.rf-main');
      if (main) {
        const again = host.querySelector('.rf-item');
        // The same item keeps its place; another item keeps it too, but never below the new item's own top (D13).
        if (!same) main.scrollTop = 0;
        else if (itemId !== undefined && again && (again.dataset.item ?? null) !== itemId) main.scrollTop = Math.min(mainTop, again.offsetTop);
        else main.scrollTop = mainTop;
      }
      for (const d of host.querySelectorAll('details[data-key]')) if (opened.has(d.dataset.key)) d.open = true;
      if (treeFocus) [...host.querySelectorAll('.rf-tree [data-focus]')].find((x) => x.dataset.focus === treeFocus)?.focus();
      if (!focus) return;
      const form2 = [...host.querySelectorAll('form[data-key]')].find((x) => x.dataset.key === focus.key);
      const target = form2 && [...form2.elements].find((x) => x.name === focus.name && (focus.value === null || x.value === focus.value));
      if (!target) return;
      target.focus();
      if (typeof focus.from === 'number') target.setSelectionRange(focus.from, focus.to);
    };
  }
  // The tree's width handle: made once, on the host (which outlives every repaint), and moved into each new tree.
  let resize = null;
  function placeHandle() {
    const tree = host.querySelector('.rf-page.is-panes > .rf-tree:not(.is-shut)');
    if (!tree) { resize?.handle.remove(); return; }
    if (!resize) {
      resize = mountRunsResize(host, { storage, win: doc.defaultView, key: TREE_W_KEY, cssVar: '--rf-tree-w', paneSel: '.rf-page.is-panes > .rf-tree', label: 'Resize the tree' });
      resize.handle.dataset.focus = 'resize';
    }
    if (resize.handle.parentNode !== tree) tree.append(resize.handle);
    resize.paint();
  }
  function paint() {
    if (!host) return;
    const f = current();
    const kept = s.open === null ? null : s.proposals.get(s.open) || null;
    if (kept && f && !proposalApplies(f, kept)) { dropProposal(s.open, kept); s.proposal = null; }   // gone for good: it no longer applies
    else s.proposal = f ? kept : null;   // not loaded yet: kept, and not drawn
    if (f) { const drawn = new Set(gapsDrawn(f, s.mode, s.proposal).map((g) => `${g.id}|${g.chip}`)); for (const k of s.gapPicks) if (!drawn.has(k)) s.gapPicks.delete(k); }   // only when loaded: not loaded is not gone
    if (s.form?.taskId) {   // a form for work that can no longer be started or marked done
      const t = f?.tasks.find((x) => x.id === s.form.taskId);
      if (!t || f.stage !== 'build' || !['todo', 'failed'].includes(taskState(t))) s.form = null;
    }
    const restore = holdPlace();
    if (s.error || !s.features) {
      host.classList.remove('rf-host-panes');
      host.replaceChildren(h('p', { class: 'empty-line', text: s.error ? `Refinery could not load: ${s.error}` : 'Loading…' }));
      return;
    }
    const msg = h('p', { class: 'rf-msg', 'aria-live': 'polite', text: s.msg });
    const page = f ? featurePage(ctx, f, { msg }) : listView(ctx);
    const panes = page.classList.contains('is-panes');
    if (panes) host.replaceChildren(page); else host.replaceChildren(msg, page);
    host.classList.toggle('rf-host-panes', panes);
    placeHandle();
    restore();
    if (s.scrollTo) {
      const target = s.narrow ? host.querySelector('.rf-item') : [...host.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === s.scrollTo);
      if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: s.narrow ? 'start' : 'nearest' });
      s.scrollTo = null;
    }
    if (s.mode === 'dev' && f && (f.stage === 'plan' || f.stage === 'build') && !s.projectsAsked) void loadProjects(ctx);
  }

  // The narrow layout (`rf (max-width:720px)`) is known here too: it needs "Back to the tree" and decides what scrolls (C4).
  let narrowWatch = null;
  const Observer = doc?.defaultView?.ResizeObserver;
  if (Observer && host) {
    narrowWatch = new Observer((entries) => {
      const last = entries[entries.length - 1];
      const width = last?.borderBoxSize?.[0]?.inlineSize ?? last?.contentRect?.width;   // the border box: the host has padding in some layouts and none in others
      if (typeof width !== 'number') return;
      const narrow = width <= 720;
      if (narrow !== s.narrow) { s.narrow = narrow; if (s.shown) paint(); }
    });
    narrowWatch.observe(host);
  }

  const view = {
    /** `#refinery` is the list; `#refinery/<n>` opens that feature's page. */
    async show(param = '') {
      const n = /^\d+$/.test(String(param)) ? Number(param) : null;
      if (n !== s.open) {
        Object.assign(s, { open: n, row: null, form: null, msg: '', view: 'list', editing: null, propEdit: null, gapPicks: new Set(), editNeed: false, answering: null, copied: null, proposal: null, folded: new Set(), unfolded: new Set(), needsOnly: false });   // the kept proposals stay: they return when the feature opens again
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
      const saved = f && s.row && (f.requirements.some((r) => r.id === s.row) || f.tasks.some((t) => t.id === s.row)) ? s.row : null;   // a proposed addition is no saved row
      return { rfFeature: s.open || null, rfTab: s.open ? rfTabFor({ f, mode: s.mode, view: s.view, row: s.view === 'list' ? s.row : null }) : null,
        rfRow: s.open && s.view === 'list' ? saved : null, rfMode: s.mode, rfStage: f?.stage ?? null };
    },
    /**
     * Show exactly this state (the walkthrough's steps): the board as given, the rest of what a person can change put
     * back, one paint. It makes no request and stores no choice; `form` comes with its preview already in it.
     */
    present({ features, open, mode, row = null, view: tab = 'list', kind = 'StRS', creating = false, form = null, drafts: typed = {}, projects = null, workflows = null }) {
      Object.assign(s, { shown: true, features, open, mode, row, view: tab, kind, creating, form, projects, workflows, projectsAsked: true,
        layout: 'columns', treeShut: false, msg: '', error: '', editing: null, editNeed: false, propEdit: null, answering: null, copied: null, scrollTo: null,
        gapPicks: new Set(), folded: new Set(), unfolded: new Set(), needsOnly: false, proposal: null });
      s.proposals.clear();
      drafts.clear();
      for (const [key, values] of Object.entries(typed)) drafts.put(key, values);
      fresh = true;
      paint();
    },
    leave() { s.shown = false; },
    /** Another tab (or this one) wrote to the board. */
    async changed() { if (s.shown) await load(); },
    destroy() { s.shown = false; narrowWatch?.disconnect(); resize?.destroy(); bus?.removeEventListener('refinery:proposal', onProposal); bus?.removeEventListener('refinery:proposal-edit-result', onEditResult); host?.replaceChildren(); },
  };
  return view;
}
