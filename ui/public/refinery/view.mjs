// ui/public/refinery/view.mjs — the Refinery page (proof of concept, behind the refinery flag): a board of feature
// cards, one column per stage of the requirements process, and the opened card as a side panel. A PO mode and a
// Developer mode show the same data; the mode decides whose turn a column is and what can be edited. Every write
// answers with the whole board, so the page repaints from one shape. Nothing here runs at load time.

import { GATES, GRADES, LEVELS, METHODS, MODE_LABELS, PARENT_LEVELS, SIZES, STAGES, TYPES, editableLevels, levelOf, reopenTarget, stageBefore, stageOf, taskState, taskStateLabel, tasksEditable } from '../../../src/shared/refinery/model.mjs';
import { checkGate, checkRequirement, failing, summarize } from '../../../src/shared/refinery/checks.mjs';
import { OUTLINES, renderDocument } from '../../../src/shared/refinery/documents.mjs';
import { DOORS, DRAFT_TEXT, TAB_LABELS } from '../../../src/shared/refinery/chat-texts.mjs';
import { autoLine, cardChips, liveTask, runLine } from '../../../src/shared/refinery/progress.mjs';
import { icon, setRunButton } from '../icons.mjs';
import { makeSwitch } from '../switch.mjs';

const MODE_KEY = 'worca.refinery.mode';
const DRAFTS_KEY = 'worca.refinery.drafts';
const BASES_KEY = 'worca.refinery.draftBases';
const FIELD_LABELS = Object.freeze({ statement: 'Statement', type: 'Type', priority: 'Stakeholder priority', owner: 'Owner', source: 'Source', rationale: 'Rationale', risk: 'Risk',
  difficulty: 'Difficulty', derivesFrom: 'Derives from', acceptance: 'Acceptance criterion', method: 'Verification method', criterion: 'Passes when', title: 'Title', need: 'The need' });
const TABS = Object.freeze(Object.entries(TAB_LABELS));
const TAB_LEVELS = Object.freeze({ stakeholder: ['business', 'stakeholder'], software: ['system', 'software'] });
const STATE_TONES = Object.freeze({ done: 'ok', failed: 'warn', held: 'warn', check: 'warn' });
const NOT_FOR_TASKS = Object.freeze(['wf_auto', 'wf_memory_defrag']);   // Auto is offered first, by name
const LATER = 'Verification and acceptance are not part of Refinery yet.';
const INTRO = 'Refine a feature from a need to agreed requirements and tasks. The PO writes what stakeholders need; the developer derives what the software shall do.';

/** The fields whose saved value differs between two form snapshots (`base`: what the typing started from). */
export function staleFields(base, saved) {
  const names = [...new Set([...Object.keys(base || {}), ...Object.keys(saved || {})])];
  const norm = (v, other) => (Array.isArray(v) || Array.isArray(other) ? JSON.stringify([...(v || [])].sort()) : String(v ?? ''));
  return names.filter((k) => norm(base?.[k], saved?.[k]) !== norm(saved?.[k], base?.[k]));
}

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
  const s = { shown: false, features: null, error: '', msg: '', mode: 'po', open: null, creating: false, tab: 'need', row: null, doc: 'StRS',
    projects: null, projectsAsked: false, workflows: null, form: null };   // form: { kind: 'start' | 'done' | 'project', taskId?, … }
  try { if (storage && storage.getItem(MODE_KEY) === 'dev') s.mode = 'dev'; } catch { /* storage refused */ }

  // h('div', { class, text, onclick, … }, ...children): attributes by name, listeners by on*, text as textContent.
  const h = (tag, attrs = {}, ...kids) => {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') continue;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(3)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    if (attrs && attrs.value !== undefined && attrs.value !== null) el.value = attrs.value;   // after the options exist
    return el;
  };

  async function api(method, path, body) {
    const res = await fetchImpl(path, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code, ids: data.ids });
    return data;
  }
  /** A write: the answer is the new board. A refusal shows its reason above the board and changes nothing. */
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

  // ---- unsaved typing ----
  // What is typed into a form and not yet saved is kept per form, here and in the browser's storage, so opening
  // another row, another tab of the card, another card, or a repaint after somebody else's write does not lose it.
  // A draft goes away when the form is saved, when it is typed back to what is saved, or when it is discarded.
  // A draft also remembers the saved values it started from (its base): when those move under it (a change applied from
  // Chat, another tab), the typing stays and the form says which fields moved.
  let drafts = {};
  try { drafts = JSON.parse((storage && storage.getItem(DRAFTS_KEY)) || '{}') || {}; } catch { drafts = {}; }
  let bases = {};
  try { bases = JSON.parse((storage && storage.getItem(BASES_KEY)) || '{}') || {}; } catch { bases = {}; }
  const storeDrafts = () => { try { storage?.setItem(DRAFTS_KEY, JSON.stringify(drafts)); storage?.setItem(BASES_KEY, JSON.stringify(bases)); } catch { /* storage refused */ } };
  const hasDraft = (key) => Object.hasOwn(drafts, key);
  const dropDraft = (key) => { if (hasDraft(key)) { delete drafts[key]; delete bases[key]; storeDrafts(); } };
  const snapshot = (form) => {
    const out = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') { out[el.name] ||= []; if (el.checked) out[el.name].push(el.value); } else out[el.name] = el.value;
    }
    return out;
  };
  /** Fill `form` from its draft and keep the draft in step with the typing. `onChange(dirty)` follows each keystroke. */
  function remember(form, key, onChange) {
    form.dataset.key = key;
    const saved = JSON.stringify(snapshot(form));
    const edits = key.startsWith('req:') || key.startsWith('need:');   // the forms that edit saved values
    const d = drafts[key];
    const moved = edits && d && bases[key] ? staleFields(bases[key], JSON.parse(saved)) : [];
    const stale = moved.length ? h('p', { class: 'rf-note rf-wide rf-stale', text: `Changed on the card since you started typing: ${moved.map((k) => FIELD_LABELS[k] || k).join(', ')}. Your typing is kept; Discard changes shows the saved text.` }) : null;
    if (d) for (const el of form.elements) {
      if (!el.name || !Object.hasOwn(d, el.name)) continue;
      if (el.type === 'checkbox') el.checked = Array.isArray(d[el.name]) && d[el.name].includes(el.value); else el.value = d[el.name];
    }
    form.addEventListener('input', () => {
      const now = snapshot(form);
      if (JSON.stringify(now) === saved) { dropDraft(key); stale?.remove(); } else {
        if (edits && !hasDraft(key)) bases[key] = JSON.parse(saved);
        drafts[key] = now;
        storeDrafts();
      }
      onChange?.(hasDraft(key));
    });
    if (stale) form.prepend(stale);
    onChange?.(hasDraft(key));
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
  const other = (mode) => (mode === 'po' ? 'dev' : 'po');
  const field = (label, control, wide) => h('label', { class: `rf-field${wide ? ' wide' : ''}` }, h('span', { text: label }), control);
  const select = (name, options, value, blank) => h('select', { name, value: value || '' }, blank ? h('option', { value: '', text: '–' }) : null, options.map((o) => h('option', { value: o, text: o })));

  // ---- the board ----
  function card(f) {
    const sum = summarize(f);
    const stage = stageOf(f.stage);
    return h('button', { type: 'button', class: 'rf-card', 'aria-current': s.open === f.n ? 'true' : null, onclick: () => route?.(String(f.n)) },
      h('span', { class: 'rf-card-n', text: `#${f.n}` }),
      h('span', { class: 'rf-card-t', text: f.title }),
      h('span', { class: 'rf-chips' },
        sum.stakeholder ? h('span', { class: 'rf-chip', text: `STR ${sum.stakeholder}` }) : null,
        sum.software ? h('span', { class: 'rf-chip', text: `SWR ${sum.software}` }) : null,
        sum.tasks ? h('span', { class: 'rf-chip', text: `Tasks ${sum.tasks}` }) : null,
        sum.toFix ? h('span', { class: 'rf-chip warn', text: `${sum.toFix} to fix` }) : null,
        sum.suspect ? h('span', { class: 'rf-chip warn', text: `${sum.suspect} suspect` }) : null,
        f.reopened ? h('span', { class: 'rf-chip warn', text: 'Reopened' }) : null,
        stage.turn === s.mode ? h('span', { class: 'rf-chip turn', text: 'Your turn' }) : null,
        f.stage === 'done' ? h('span', { class: 'rf-chip ok', text: 'Accepted' }) : null,
        cardChips(f, s.mode).map((c) => h('span', { class: `rf-chip ${c.tone}`.trim(), text: c.text }))));
  }
  function board() {
    return h('div', { class: 'rf-board' }, STAGES.map((st) => {
      const cards = (s.features || []).filter((f) => f.stage === st.key);
      return h('section', { class: `rf-col${st.turn && st.turn !== s.mode ? ' rf-quiet' : ''}`, 'aria-label': st.label },
        h('div', { class: 'rf-colh' }, h('span', { text: st.label }), h('span', { class: 'n', text: String(cards.length) }), st.turn ? h('span', { class: 'who', text: MODE_LABELS[st.turn] }) : null),
        cards.length ? cards.map(card) : h('p', { class: 'rf-none', text: 'Nothing here' }));
    }));
  }

  // ---- a requirement row ----
  function checksList(rows) {
    return h('ul', { class: 'rf-checks' }, rows.map((c) => h('li', {},
      h('span', { class: c.byPerson ? 'who' : c.ok ? 'ok' : 'no', text: c.byPerson ? '·' : c.ok ? '✓' : '✗', 'aria-hidden': 'true' }),
      h('b', { text: c.label }),
      h('span', { text: c.byPerson ? c.detail : c.ok ? 'Passes' : c.detail }))));
  }
  function requirementForm(f, r) {
    const dev = levelOf(r.level).mode === 'dev';
    const parents = f.requirements.filter((p) => (PARENT_LEVELS[r.level] || []).includes(p.level) && p.status !== 'dropped');
    const key = `req:${f.n}:${r.id}`;
    const unsaved = h('span', { class: 'rf-note', text: 'Not saved yet. Kept here until you save or discard.' });
    // The one way unsaved typing reaches Chat: quoted into the composer, where the person reads it before sending.
    const fix = door('Ask Chat to fix this', () => {
      const typed = { ...r, ...collect() };
      const lines = failing(checkRequirement(typed, f.requirements)).map((c) => `- ${c.label}: ${c.detail}`);
      return { text: DOORS.fix, quote: { text: `${r.id}: ${typed.statement}\n\nFailing checks:\n${lines.join('\n')}`, src: `Refinery ${r.id}` } };
    });
    const discard = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Discard changes', onclick: () => { dropDraft(key); paint(); } });
    const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); void write('PATCH', `/api/refinery/features/${f.n}/requirements/${r.id}`, collect(), () => dropDraft(key)); } },
      field('Statement', h('textarea', { name: 'statement', value: r.statement, placeholder: 'The <subject> shall <action> …' }), true),
      field('Type', select('type', TYPES, r.type)),
      field('Stakeholder priority', select('priority', GRADES, r.priority)),
      field('Owner', h('input', { type: 'text', name: 'owner', value: r.owner })),
      field('Source', h('input', { type: 'text', name: 'source', value: r.source })),
      field('Rationale', h('textarea', { name: 'rationale', value: r.rationale }), true),
      field('Risk', select('risk', GRADES, r.risk, true)),
      dev ? field('Difficulty', select('difficulty', GRADES, r.difficulty, true)) : null,
      parents.length ? field('Derives from', h('span', { class: 'rf-picks' }, parents.map((p) => h('label', { title: p.statement },
        h('input', { type: 'checkbox', name: 'derivesFrom', value: p.id, checked: (r.derivesFrom || []).includes(p.id) }), p.id))), true) : null,
      r.level === 'stakeholder' ? field('Acceptance criterion', h('textarea', { name: 'acceptance', value: r.acceptance, placeholder: 'How you will accept it' }), true) : null,
      dev ? field('Verification method', select('method', METHODS, r.method, true)) : null,
      dev ? field('Passes when', h('textarea', { name: 'criterion', value: r.criterion }), true) : null,
      h('div', { class: 'rf-actions' },
        h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save' }),
        r.suspect ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Still holds', title: 'Its parent changed and this one needs no change',
          onclick: () => void write('PATCH', `/api/refinery/features/${f.n}/requirements/${r.id}`, { confirm: true }) }) : null,
        wasAgreed(r) ? null : h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Remove', onclick: () => { s.row = null; void write('DELETE', `/api/refinery/features/${f.n}/requirements/${r.id}`, {}, () => dropDraft(key)); } }),
        discard, fix, unsaved),
      r.suspect ? h('p', { class: 'rf-note rf-wide', text: `Suspect: ${suspectWhy(f, r)} Edit this one to match, or confirm it still holds.` }) : null,
      r.status !== 'draft' ? h('p', { class: 'rf-note rf-wide', text: `Agreed as version ${r.version}. Saving a change makes it version ${r.version + 1}, in draft until the next agreement.` }) : null);
    const collect = () => {
      const data = new FormData(form);
      const out = { derivesFrom: data.getAll('derivesFrom').map(String) };
      for (const k of ['statement', 'type', 'priority', 'owner', 'source', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion']) if (data.has(k)) out[k] = String(data.get(k));
      if (!parents.length) delete out.derivesFrom;
      return out;
    };
    // The checks follow what is typed, before anything is saved; so does the row's own mark.
    const live = h('div', {});
    remember(form, key, (dirty) => {
      discard.hidden = !dirty; unsaved.hidden = !dirty;
      const rows = checkRequirement({ ...r, ...collect() }, f.requirements);
      live.replaceChildren(checksList(rows));
      if (fix) fix.hidden = failing(rows).length === 0;
      const chip = form.closest('.rf-row')?.querySelector('.rf-row-head .rf-unsaved');
      if (chip) chip.hidden = !dirty;
    });
    return h('div', { class: 'rf-row-open' }, form, live);
  }
  const wasAgreed = (r) => r.status !== 'draft' || r.agreedVersion !== undefined;
  // Why a requirement is suspect: the parents that are in draft again, or were changed since it was written.
  function suspectWhy(f, r) {
    const changed = (r.derivesFrom || []).filter((id) => { const p = f.requirements.find((x) => x.id === id); return p && p.version > 1; });
    return changed.length ? `${changed.join(', ')} changed after this was written.` : 'a requirement it derives from changed.';
  }
  function requirementFacts(f, r) {
    const dev = levelOf(r.level).mode === 'dev';
    const facts = [['Type', r.type], ['Version', String(r.version)], ['Owner', r.owner], ['Source', r.source], ['Stakeholder priority', r.priority], ['Rationale', r.rationale], ['Risk', r.risk],
      ...(dev ? [['Difficulty', r.difficulty], ['Verification method', r.method], ['Passes when', r.criterion]] : []),
      ...(r.level === 'stakeholder' ? [['Acceptance criterion', r.acceptance]] : []),
      ['Derives from', (r.derivesFrom || []).join(', ')]];
    return h('div', { class: 'rf-row-open' },
      h('dl', { class: 'rf-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v || '–' })])),
      r.suspect ? h('p', { class: 'rf-note', text: `Suspect: ${suspectWhy(f, r)}` }) : null,
      checksList(checkRequirement(r, f.requirements)));
  }
  function requirementRow(f, r, editable) {
    const open = s.row === r.id;
    const bad = failing(checkRequirement(r, f.requirements)).length;
    const v = r.version > 1 ? ` · v${r.version}` : '';
    const mark = r.suspect ? h('span', { class: 'rf-chip warn', text: `Suspect${v}` })
      : r.status !== 'draft' ? h('span', { class: 'rf-chip ok', text: r.status[0].toUpperCase() + r.status.slice(1) + v })
        : bad ? h('span', { class: 'rf-chip warn', text: `${bad} to fix${v}` }) : h('span', { class: 'rf-chip', text: `${wasAgreed(r) ? 'Changed' : 'Passes'}${v}` });
    return h('div', { class: 'rf-row' },
      h('button', { type: 'button', class: 'rf-row-head', 'aria-expanded': open ? 'true' : 'false', onclick: () => { s.row = open ? null : r.id; paint(); } },
        h('span', { class: 'rf-id', text: r.id }), h('span', { text: r.statement || 'No statement yet' }),
        h('span', { class: 'rf-row-end' }, h('span', { class: 'rf-chip warn rf-unsaved', text: 'Unsaved', hidden: !hasDraft(`req:${f.n}:${r.id}`) }), mark)),
      open ? (editable ? requirementForm(f, r) : requirementFacts(f, r)) : null);
  }
  function levelsTab(f, levels) {
    const can = editableLevels(s.mode, f.stage);
    const out = [];
    for (const key of levels) {
      const level = levelOf(key);
      const rows = f.requirements.filter((r) => r.level === key && r.status !== 'dropped');
      const editable = can.includes(key);
      if (!rows.length && !editable && key !== levels[levels.length - 1]) continue;
      out.push(h('h3', { class: 'rf-h', text: `${level.label}s` }),
        rows.length ? h('div', { class: 'rf-rows' }, rows.map((r) => requirementRow(f, r, editable))) : h('p', { class: 'rf-note', text: 'None yet.' }),
        editable ? h('p', { class: 'rf-add' }, h('button', { type: 'button', class: 'btn btn-sm', text: `Add a ${level.label.toLowerCase()}`,
          onclick: async () => { const before = new Set(f.requirements.map((r) => r.id)); await write('POST', `/api/refinery/features/${f.n}/requirements`, { level: key });
            const added = (current()?.requirements || []).find((r) => !before.has(r.id)); if (added) { s.row = added.id; paint(); } } }),
          !rows.length && DRAFT_TEXT[key] ? door('Draft with Chat', () => ({ text: DRAFT_TEXT[key] })) : null,
          !rows.length && key === 'stakeholder' ? door('Interview me', () => ({ text: DOORS.interview })) : null) : null);
    }
    if (!can.some((k) => levels.includes(k))) {
      const owner = levelOf(levels[0]).mode;
      const target = owner === s.mode ? reopenTarget(s.mode, f.stage) : null;
      const name = `${levelOf(levels[levels.length - 1]).label.toLowerCase()}s`;
      out.push(h('p', { class: 'rf-note', text: owner !== s.mode ? `Read only: these belong to the ${MODE_LABELS[owner]}.`
        : target ? `Agreed. To change one or add more, reopen the ${name}: the card moves back to ${stageOf(target).label}, and everything already written is kept.`
          : f.stage === 'done' ? 'Accepted. A change to an accepted feature is a new need.' : 'Not open at this stage.' }));
      if (target) {
        const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); void write('POST', `/api/refinery/features/${f.n}/reopen`, { why: String(new FormData(form).get('why')) }, () => dropDraft(`reopen:${f.n}:${target}`)); } },
          field('Why it is reopened', h('input', { type: 'text', name: 'why', required: true, placeholder: 'What changed or is missing' }), true),
          h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: `Reopen ${name}` })));
        remember(form, `reopen:${f.n}:${target}`);
        out.push(form);
      }
    }
    return out;
  }

  // ---- the other tabs ----
  function needTab(f) {
    if (!editableLevels(s.mode, f.stage).includes('business')) return [h('h3', { class: 'rf-h', text: 'The need' }), h('p', { class: 'rf-text', text: f.need || 'Not written yet.' })];
    const discard = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Discard changes', onclick: () => { dropDraft(`need:${f.n}`); paint(); } });
    const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form); void write('PATCH', `/api/refinery/features/${f.n}`, { title: String(d.get('title')), need: String(d.get('need')) }, () => dropDraft(`need:${f.n}`)); } },
      field('Title', h('input', { type: 'text', name: 'title', value: f.title }), true),
      field('The need, in your words', h('textarea', { name: 'need', value: f.need }), true),
      h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save' }), discard));
    remember(form, `need:${f.n}`, (dirty) => { discard.hidden = !dirty; });
    const bare = !f.requirements.some((r) => r.level === 'stakeholder' && r.status !== 'dropped');
    return [form, bare && openChat ? h('p', { class: 'rf-add' }, door('Interview me', () => ({ text: DOORS.interview }))) : null];
  }
  // ---- the project, and the work on the tasks ----
  async function loadProjects() {
    s.projectsAsked = true;
    try { s.projects = (await api('GET', '/api/refinery/projects')).projects || []; } catch (err) { s.msg = err.message; }
    if (s.shown) paint();
  }
  async function loadWorkflows() {
    try {
      const data = await api('GET', '/api/workflows');
      s.workflows = [{ id: 'wf_auto', name: 'Auto' }, ...(data.workflows || []).filter((w) => w && w.id && !NOT_FOR_TASKS.includes(w.id))];
    } catch { return; /* the form keeps the default; the next one asks again */ }
    if (s.shown) paint();
  }
  const workflowName = (id) => s.workflows?.find((w) => w.id === id)?.name || (id === 'wf_auto' ? 'Auto' : undefined);
  const openForm = (form) => { s.form = form; paint(); };
  const cancel = (key) => h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { if (key) dropDraft(key); openForm(null); } });
  const fromPlan = (f) => !stageBefore(f.stage, 'plan');

  function projectForm(f, changing) {
    if (s.projects === null) return h('p', { class: 'rf-note rf-project', text: 'Loading…' });
    if (!s.projects.length) return h('p', { class: 'rf-note rf-project' }, 'Add a git project in Worca first: ', h('a', { href: '#projects', text: 'Projects' }), changing ? [' ', cancel()] : null);
    const key = `project:${f.n}`;
    const options = f.project && !s.projects.some((p) => p.key === f.project.key) ? [...s.projects, f.project] : s.projects;
    const form = h('form', { class: 'rf-form rf-project', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
      void write('PUT', `/api/refinery/features/${f.n}/project`, { project: String(d.get('project')), startBranch: String(d.get('startBranch')) }, () => { dropDraft(key); s.form = null; }); } },
      field('Project', h('select', { name: 'project', value: f.project?.key || options[0].key }, options.map((p) => h('option', { value: p.key, text: p.name })))),
      field('Start from branch (optional)', h('input', { type: 'text', name: 'startBranch', maxlength: 200, value: f.startBranch || '' })),
      h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Save' }), changing ? cancel(key) : null));
    remember(form, key);
    return form;
  }
  function projectLine(f) {
    const open = s.mode === 'dev' && (f.stage === 'plan' || f.stage === 'build');
    const changeable = open && !f.tasks.some((t) => t.run || t.runs?.length);
    if (!f.project) return open ? projectForm(f, false) : h('p', { class: 'rf-note rf-project', text: 'No project yet.' });
    if (changeable && s.form?.kind === 'project') return projectForm(f, true);
    return h('p', { class: 'rf-note rf-project' }, h('span', { text: `Project: ${f.project.name} · starts from ${f.startBranch || 'its current branch'}` }),
      changeable ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Change', onclick: () => openForm({ kind: 'project' }) }) : null);
  }

  function autoSwitch(f) {
    const { row, input } = makeSwitch(doc, { label: 'Run the tasks in order', checked: !!f.auto, locked: f.project ? null : 'Pick the project first.' });
    input.addEventListener('change', () => void write('POST', `/api/refinery/features/${f.n}/auto`, { on: input.checked }));
    const line = autoLine(f);
    return h('div', { class: 'rf-auto' }, row, line ? h('p', { class: 'rf-note', text: line }) : null);
  }

  function runInfo(t) {
    const live = t.live;
    const pr = live?.pr && /^https?:\/\//i.test(String(live.pr.url)) ? live.pr : null;
    const out = (href, name, text) => h('a', { href, target: '_blank', rel: 'noopener' }, icon(doc, name, 14), text);
    return h('div', { class: 'rf-run' },
      h('span', { text: runLine(t, { workflowName: workflowName(t.run.workflowId) }).join(' · ') }),
      live?.href ? h('a', { href: live.href }, icon(doc, 'external', 14), 'Open the run') : null,
      pr ? out(pr.url, 'pull-request', pr.number ? `Pull request #${pr.number}` : 'Pull request') : null);
  }
  function earlierRuns(f, t) {
    const n = t.runs.length;
    return h('details', { class: 'rf-run', 'data-key': `runs:${f.n}:${t.id}` }, h('summary', { text: `${n} earlier run${n === 1 ? '' : 's'}` }),
      t.runs.map((run) => h('p', { class: 'rf-note', text: [...runLine({ run }, { workflowName: workflowName(run.workflowId) }), run.status].join(' · ') })));
  }

  /** Ask what a run of the task would be told. `inPlace` updates the open form's two nodes and never repaints: a repaint
   *  between a press and its release would swallow the click on Start. */
  async function preview(f, state, note, inPlace) {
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
  function openStart(f, t) {
    const state = { kind: 'start', taskId: t.id, preview: null, workflowId: null, error: '', confirm: null, busy: false };
    openForm(state);
    void preview(f, state, drafts[`start:${f.n}:${t.id}`]?.note || '', false);
    if (!s.workflows) void loadWorkflows();
  }
  async function startNow(f, state, note, confirmEarlier) {
    if (state.busy) return;
    state.busy = true;
    const workflowId = state.workflowId || state.preview?.workflowId;
    try {
      const data = await api('POST', `/api/refinery/features/${f.n}/tasks/${state.taskId}/start`, { workflowId, note, ...(confirmEarlier ? { confirmEarlier: true } : {}), mode: s.mode });
      s.features = data.features;
      s.msg = '';
      dropDraft(`start:${f.n}:${state.taskId}`);
      if (s.form === state) s.form = null;
    } catch (err) {
      state.busy = false;
      const ids = err.code === 'EARLIER_NOT_DONE' ? err.ids : null;
      if (s.form !== state) s.msg = err.message;
      else Object.assign(state, { confirm: ids, error: ids ? '' : err.message });
    }
    paint();
  }
  function startForm(f, state) {
    const key = `start:${f.n}:${state.taskId}`;
    const chosen = state.workflowId || state.preview?.workflowId || '';
    const flows = s.workflows || [];
    const options = chosen && !flows.some((w) => w.id === chosen) ? [...flows, { id: chosen, name: workflowName(chosen) || chosen }] : flows;
    const note = h('textarea', { name: 'note', maxlength: 2000 });
    const run = (label, attrs) => setRunButton(h('button', { class: 'btn btn-sm btn-primary', ...attrs }), label);
    const many = (state.confirm?.length || 0) > 1;
    const form = h('form', { class: 'rf-form rf-startform', onsubmit: (e) => { e.preventDefault(); void startNow(f, state, note.value, false); } },
      h('p', { class: 'rf-note rf-wide', 'data-part': 'starts', text: state.preview ? `Starts from: ${state.preview.startsFrom}` : 'Starts from: …' }),
      field('Workflow', h('select', { value: chosen, onchange: (e) => { state.workflowId = e.target.value; } }, options.map((w) => h('option', { value: w.id, text: w.name || w.id }))), true),
      field('Note for this run (optional)', note, true),
      h('details', { class: 'rf-prompt rf-wide', 'data-key': `prompt:${f.n}:${state.taskId}` }, h('summary', { text: 'What the run will be told' }), h('pre', { class: 'rf-doc', 'data-part': 'prompt', text: state.preview?.prompt || '' })),
      state.error ? h('p', { class: 'rf-note rf-wide rf-stale', role: 'alert', text: state.error }) : null,
      state.confirm ? h('p', { class: 'rf-note rf-wide rf-stale', role: 'alert', text: `${state.confirm.join(', ')} ${many ? 'are' : 'is'} not done. This run will not have ${many ? 'their' : 'its'} work. Start anyway?` }) : null,
      h('div', { class: 'rf-actions' },
        state.confirm ? run('Start anyway', { type: 'button', onclick: () => void startNow(f, state, note.value, true) }) : run('Start', { type: 'submit' }),
        cancel()));
    remember(form, key);
    note.addEventListener('blur', () => void preview(f, state, note.value, true));
    return form;
  }
  function doneForm(f, t) {
    const key = `done:${f.n}:${t.id}`;
    const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); void write('POST', `/api/refinery/features/${f.n}/tasks/${t.id}/done`, { note: String(new FormData(form).get('note')) }, () => { dropDraft(key); s.form = null; }); } },
      field('What was done, and where', h('textarea', { name: 'note', required: true, maxlength: 500 }), true),
      h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Mark done' }), cancel()));
    remember(form, key);
    return form;
  }
  /** What the developer can do with a task while the card is in Build. */
  function taskActions(f, t) {
    if (s.mode !== 'dev' || f.stage !== 'build') return null;
    if (t.done?.how === 'hand' && taskState(t) === 'done') {
      return h('div', { class: 'rf-task-acts' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Undo', onclick: () => void write('POST', `/api/refinery/features/${f.n}/tasks/${t.id}/done`, { undo: true }) }));
    }
    const state = taskState(t);
    if (state !== 'todo' && state !== 'failed') return null;
    if (s.form?.taskId === t.id) return h('div', { class: 'rf-task-acts' }, s.form.kind === 'start' ? startForm(f, s.form) : doneForm(f, t));
    const live = liveTask(f);
    const why = live ? (taskState(live) === 'working' ? `${live.id} is being built. One task at a time.` : `${live.id} is paused. Open its run to resume or stop it.`)
      : f.project ? null : 'Pick the project first.';
    return h('div', { class: 'rf-task-acts' },
      setRunButton(h('button', { type: 'button', class: 'btn btn-sm', disabled: !!why, title: why, onclick: () => openStart(f, t) }), state === 'failed' ? 'Start again' : 'Start work'),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Done by hand', onclick: () => openForm({ kind: 'done', taskId: t.id }) }));
  }
  function taskRow(f, t) {
    const dev = s.mode === 'dev';
    const can = tasksEditable(s.mode, f.stage);
    const later = fromPlan(f);
    const state = taskState(t);
    const patch = (body) => void write('PATCH', `/api/refinery/features/${f.n}/tasks/${t.id}`, body);
    return h('div', { class: 'rf-row' }, h('div', { class: 'rf-row-head rf-static' },
      h('span', { class: 'rf-id', text: t.id }),
      h('span', {}, t.title, h('span', { class: 'rf-note', text: `  ${t.size} · satisfies ${(t.satisfies || []).join(', ') || 'nothing'}` }),
        later && dev && t.run ? runInfo(t) : null,
        later && !dev && state === 'done' ? h('div', { class: 'rf-run', text: `Done by ${t.done.by} on ${String(t.done.at).slice(0, 10)}` }) : null),
      h('span', { class: 'rf-row-end' },
        later ? h('span', { class: `rf-chip ${STATE_TONES[state] || ''}`.trim(), text: taskStateLabel(t, s.mode) }) : null,
        later && dev && state === 'working' && t.live?.waiting ? h('span', { class: 'rf-chip warn', text: 'Waiting for you' }) : null,
        t.suspect ? h('span', { class: 'rf-chip warn', title: 'A requirement it satisfies changed', text: 'Suspect' }) : null,
        can && t.suspect ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Still holds', onclick: () => patch({ confirm: true }) }) : null,
        can && state === 'check' ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Build again', onclick: () => patch({ rebuild: true }) }) : null,
        can && !t.run && !t.runs?.length ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Remove', onclick: () => patch({ remove: true }) }) : null)),
    later && dev && t.runs?.length ? earlierRuns(f, t) : null,
    taskActions(f, t));
  }
  function planTab(f) {
    const sw = f.requirements.filter((r) => r.level === 'software' && r.status !== 'dropped');
    const can = tasksEditable(s.mode, f.stage);
    const rows = f.tasks.map((t) => taskRow(f, t));
    const out = [fromPlan(f) ? projectLine(f) : null, s.mode === 'dev' && f.stage === 'build' ? autoSwitch(f) : null,
      h('h3', { class: 'rf-h', text: 'Tasks' }), rows.length ? h('div', { class: 'rf-rows' }, rows) : h('p', { class: 'rf-note', text: 'No tasks yet.' })].filter(Boolean);
    if (can && !rows.length && openChat) out.push(h('p', { class: 'rf-add' }, door('Draft with Chat', () => ({ text: DOORS.draftTasks }))));
    if (can) {
      const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form);
        void write('POST', `/api/refinery/features/${f.n}/tasks`, { title: String(d.get('title')), size: String(d.get('size')), satisfies: d.getAll('satisfies').map(String) }, () => dropDraft(`task:${f.n}`)); } },
        field('New task', h('input', { type: 'text', name: 'title', placeholder: 'What gets built' })),
        field('Size', select('size', SIZES, 'M')),
        field('Satisfies', h('span', { class: 'rf-picks' }, sw.map((r) => h('label', { title: r.statement }, h('input', { type: 'checkbox', name: 'satisfies', value: r.id }), r.id))), true),
        h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: 'Add task' })));
      remember(form, `task:${f.n}`);
      out.push(h('h3', { class: 'rf-h', text: 'Add a task' }), form);
    } else if (stageBefore(f.stage, 'plan')) {
      out.push(h('p', { class: 'rf-note', text: 'Tasks are written once the software requirements are agreed.' }));
    }
    return out;
  }
  function tracesTab(f) {
    const live = f.requirements.filter((r) => r.status !== 'dropped');
    const str = live.filter((r) => r.level === 'stakeholder');
    if (!str.length) return [h('p', { class: 'rf-note', text: 'No stakeholder requirements yet.' })];
    const line = (items, gap) => (items.length ? h('td', { text: items.join(', ') }) : h('td', { class: 'gap', text: gap }));
    return [h('table', { class: 'rf-trace' },
      h('thead', {}, h('tr', {}, ['Stakeholder requirement', 'Software requirements', 'Tasks', 'Work'].map((t) => h('th', { text: t })))),
      h('tbody', {}, str.map((r) => {
        const kids = live.filter((k) => (k.level === 'software' || k.level === 'system') && (k.derivesFrom || []).includes(r.id));
        const ids = kids.map((k) => k.id);
        const tasks = f.tasks.filter((t) => (t.satisfies || []).some((id) => ids.includes(id)));
        const tag = (x) => (x.suspect ? `${x.id} (suspect)` : x.id);
        const work = tasks.map((t) => `${t.id} (${taskStateLabel(t, s.mode).toLowerCase()})`);
        return h('tr', {}, h('td', { title: r.statement, text: tag(r) }), line(kids.map(tag), 'Nothing derives from it'), line(tasks.map(tag), kids.length ? 'No task' : '–'), line(work, 'Not built'));
      })))];
  }
  function documentsTab(f) {
    return [
      h('div', { class: 'rf-mode', role: 'group', 'aria-label': 'Specification' }, Object.keys(OUTLINES).map((k) => h('button', { type: 'button', 'aria-pressed': s.doc === k ? 'true' : 'false', text: k, onclick: () => { s.doc = k; paint(); } }))),
      h('pre', { class: 'rf-doc', text: renderDocument(s.doc, f) }),
    ];
  }

  // ---- the opened card ----
  function foot(f) {
    const entry = Object.entries(GATES).find(([, g]) => g.from.includes(f.stage));
    if (!entry) return h('div', { class: 'rf-panel-foot' }, h('p', { class: 'rf-note', text: f.stage === 'done' ? `Accepted. ${LATER}` : LATER }));
    const [key, g] = entry;
    if (g.mode !== s.mode) return h('div', { class: 'rf-panel-foot' }, h('p', { class: 'rf-note', text: `Waiting for the ${MODE_LABELS[g.mode]}: ${g.label.toLowerCase()}.` }));
    const open = checkGate(key, f).filter((c) => !c.ok);
    return h('div', { class: 'rf-panel-foot' },
      open.length ? h('ul', { class: 'rf-checks' }, open.map((c) => h('li', {}, h('span', { class: 'no', text: '✗', 'aria-hidden': 'true' }), h('b', { text: 'Not yet' }), h('span', { text: `${c.label}. ${c.detail}` })))) : null,
      h('div', { class: 'rf-foot-row' },
        h('button', { type: 'button', class: `btn ${open.length ? '' : 'btn-primary'}`, disabled: open.length > 0, text: g.label, onclick: () => { s.row = null; void write('POST', `/api/refinery/features/${f.n}/gates/${key}`); } }),
        open.length ? h('span', { class: 'rf-note', text: `${open.length} check${open.length === 1 ? '' : 's'} to pass first` }) : null,
        open.length ? door('Ask Chat what is missing', () => ({ text: DOORS.missing })) : null));
  }
  function panel(f) {
    const body = s.tab === 'need' ? needTab(f) : TAB_LEVELS[s.tab] ? levelsTab(f, TAB_LEVELS[s.tab]) : s.tab === 'plan' ? planTab(f) : s.tab === 'traces' ? tracesTab(f) : documentsTab(f);
    return h('aside', { class: 'rf-panel', 'aria-label': `Feature ${f.n}` },
      h('div', { class: 'rf-panel-head' },
        h('h2', {}, h('span', { class: 'rf-panel-meta', text: `#${f.n} · ${stageOf(f.stage).label}${f.devOwner ? ` · ${f.devOwner}` : ''}` }), f.title),
        door('Ask Chat', () => ({})),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Close', onclick: () => route?.('') })),
      f.reopened ? h('p', { class: 'rf-reopened', text: `Reopened${f.reopened.who ? ` by ${f.reopened.who}` : ''} from ${stageOf(f.reopened.from).label}: ${f.reopened.why}` }) : null,
      h('div', { class: 'rf-tabs', role: 'tablist' }, TABS.map(([key, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': s.tab === key ? 'true' : 'false', text: label, onclick: () => { s.tab = key; s.row = null; s.form = null; paint(); } }))),
      h('div', { class: 'rf-panel-body', role: 'tabpanel' }, body),
      foot(f));
  }
  function createPanel() {
    let interview = false;   // set by "Add and interview" only; Enter in a field adds without it
    const form = h('form', { class: 'rf-form', onsubmit: async (e) => { const wantsInterview = interview; interview = false; e.preventDefault(); const d = new FormData(form); const before = new Set((s.features || []).map((f) => f.n));
      await write('POST', '/api/refinery/features', { title: String(d.get('title')), need: String(d.get('need')) }, () => dropDraft('new'));
      const added = (s.features || []).find((f) => !before.has(f.n)); if (added) { s.creating = false; route?.(String(added.n)); if (wantsInterview) openChat({ text: DOORS.interview }); } } },
      field('Title', h('input', { type: 'text', name: 'title', placeholder: 'A short name for the need' }), true),
      field('The need, in your words', h('textarea', { name: 'need', placeholder: 'Who needs what, and why' }), true),
      h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Add the need' }),
        openChat ? h('button', { type: 'submit', class: 'btn btn-sm', text: 'Add and interview', onclick: () => { interview = true; } }) : null));
    remember(form, 'new');
    return h('aside', { class: 'rf-panel', 'aria-label': 'New need' },
      h('div', { class: 'rf-panel-head' }, h('h2', { text: 'New need' }), h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Close', onclick: () => { s.creating = false; paint(); } })),
      h('div', { class: 'rf-panel-body' }, form));
  }

  function setMode(mode) {
    s.mode = mode;
    try { storage?.setItem(MODE_KEY, mode); } catch { /* storage refused */ }
    const f = current();
    if (f) s.tab = mode === 'dev' ? 'software' : 'stakeholder';
    s.row = null;
    s.form = null;
    paint();
  }
  /** What a rebuild of the panel would lose while somebody types: the focused field and the opened details. */
  function holdPlace() {
    const el = doc.activeElement;
    const form = el && el.name && host.contains(el) ? el.closest('form[data-key]') : null;
    const focus = form ? { key: form.dataset.key, name: el.name, value: el.type === 'checkbox' ? el.value : null, from: el.selectionStart, to: el.selectionEnd } : null;
    const opened = new Set([...host.querySelectorAll('details[data-key][open]')].map((d) => d.dataset.key));
    return () => {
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
    if (s.form?.taskId) {   // a form for work that can no longer be started or marked done
      const t = f?.tasks.find((x) => x.id === s.form.taskId);
      if (!t || f.stage !== 'build' || !['todo', 'failed'].includes(taskState(t))) s.form = null;
    }
    const restore = holdPlace();
    const head = h('div', { class: 'rf-head' },
      h('p', { class: 'rf-intro', text: INTRO }),
      h('div', { class: 'rf-mode', role: 'group', 'aria-label': 'Mode' }, ['po', 'dev'].map((m) => h('button', { type: 'button', 'aria-pressed': s.mode === m ? 'true' : 'false', text: MODE_LABELS[m], onclick: () => setMode(m) }))),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Reset sample', onclick: () => { route?.(''); void write('POST', '/api/refinery/reset', {}, () => { drafts = {}; bases = {}; storeDrafts(); }); } }),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'New need', disabled: s.mode !== 'po', title: s.mode !== 'po' ? `Needs are added in ${MODE_LABELS[other(s.mode)]} mode` : null,
        onclick: () => { s.creating = true; route?.(''); paint(); } }));
    if (s.error || !s.features) {
      host.replaceChildren(head, h('p', { class: 'empty-line', text: s.error ? `Refinery could not load: ${s.error}` : 'Loading…' }));
      return;
    }
    host.replaceChildren(head, h('p', { class: 'rf-msg', 'aria-live': 'polite', text: s.msg }), h('div', { class: 'rf-body' }, board(), f ? panel(f) : s.creating ? createPanel() : null));
    restore();
    if (s.mode === 'dev' && f && (f.stage === 'plan' || f.stage === 'build') && !s.projectsAsked) void loadProjects();
  }

  const view = {
    /** `#refinery` is the board; `#refinery/<n>` opens that feature's card on the tab its mode works in. */
    async show(param = '') {
      const n = /^\d+$/.test(String(param)) ? Number(param) : null;
      if (n !== s.open) { s.open = n; s.row = null; s.form = null; s.msg = ''; if (n !== null) { s.creating = false; s.tab = s.mode === 'dev' ? 'software' : 'stakeholder'; } }
      if (!s.shown) { s.projects = null; s.projectsAsked = false; s.workflows = null; }   // back on the page: they may have changed
      s.shown = true;
      paint();
      await load();
      if (s.shown && s.open !== null && s.features && !current()) route?.('');   // a number that is no feature
    },
    /** What the page tells Chat about itself (app.js getPageContext): ids only, never what is typed. */
    context() { return { rfFeature: s.open || null, rfTab: s.open ? s.tab : null, rfRow: s.open ? s.row : null, rfMode: s.mode, rfStage: current()?.stage ?? null }; },
    leave() { s.shown = false; },
    /** Another tab (or this one) wrote to the board. */
    async changed() { if (s.shown) await load(); },
    destroy() { s.shown = false; host?.replaceChildren(); },
  };
  return view;
}
