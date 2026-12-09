// ui/public/refinery/derive.mjs — what the Refinery page works out from the data, as pure functions: no DOM, no storage,
// no clock (a `now` is passed). The parts that draw only lay these results out.

import { GATES, LEVELS, MODE_LABELS, STAGES, editableLevels, stageBefore, stageOf, tasksEditable } from '../../../src/shared/refinery/model.mjs';
import { checkGate, checkRequirement, failing, summarize, vagueWords } from '../../../src/shared/refinery/checks.mjs';
import { splitStored, validateProposal } from '../../../src/shared/refinery/proposal.mjs';
import { cardChips } from '../../../src/shared/refinery/progress.mjs';
import { LATER } from './shared.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const live = (f) => list(f.requirements).filter((r) => r.status !== 'dropped');
const fromPlan = (f) => !stageBefore(f.stage, 'plan');
const OTHER = Object.freeze({ po: 'dev', dev: 'po' });

/** The first word of a stage's name: the stage line's short label. */
export const shortStage = (key) => (stageOf(key)?.label || key).split(' ')[0];

/** The list's groups: your turn, with the other mode, done. Empty groups are left out; newest first. */
export function groupFeatures(features, mode) {
  const groups = [{ key: 'turn', label: 'Your turn', features: [] }, { key: 'other', label: `With the ${OTHER[mode] === 'dev' ? 'developer' : MODE_LABELS.po}`, features: [] }, { key: 'done', label: 'Done', features: [] }];
  for (const f of list(features)) {
    const turn = stageOf(f.stage)?.turn ?? null;
    groups[turn === mode ? 0 : turn === null ? 2 : 1].features.push(f);
  }
  for (const g of groups) g.features.sort((a, b) => b.n - a.n);
  return groups.filter((g) => g.features.length);
}

/** The board's columns, one per stage in order: `{ key, label, short, mine, features }`; newest first. An unknown stage counts as done. */
export function columnsOf(features, mode) {
  const cols = STAGES.map((st) => ({ key: st.key, label: st.label, short: shortStage(st.key), mine: st.turn === mode, features: [] }));
  for (const f of list(features)) (cols.find((c) => c.key === f.stage) || cols[cols.length - 1]).features.push(f);
  for (const c of cols) c.features.sort((a, b) => b.n - a.n);
  return cols;
}

/** The one chip a board card shows, by precedence (R4): `{ text, tone } | null`. */
export function cardChip(f, mode) {
  const sum = summarize(f);
  if (f.reopened) return { text: 'Reopened', tone: 'warn' };
  if (sum.toFix > 0) return { text: `${sum.toFix} to fix`, tone: 'warn' };
  if (sum.suspect > 0) return { text: `${sum.suspect} suspect`, tone: 'warn' };
  if (f.stage === 'done') return { text: 'Accepted', tone: 'ok' };
  const chips = cardChips(f, mode);
  const warn = chips.find((c) => c.tone === 'warn');
  if (warn) return { text: warn.text, tone: 'warn' };
  return chips.length ? { text: chips[0].text, tone: chips[0].tone === 'ok' ? 'ok' : '' } : null;
}

/** Nine booleans: step `i` is filled when it is at or before the stage. */
export function trackSteps(stage) {
  const at = STAGES.findIndex((s) => s.key === stage);
  return STAGES.map((_, i) => i <= at);
}

// ---- proposals ----
/** The ids (or 'need') whose stored `before` no longer matches `f`: somebody changed the row since it was proposed. */
export function staleIds(f, changes, befores) {
  const out = [];
  list(changes).forEach((c, i) => {
    const before = befores?.[i];
    if (!before) return;
    const target = c.op === 'edit_need' ? f : (c.op === 'edit_task' ? list(f.tasks) : list(f.requirements)).find((x) => x.id === c.id);
    if (!target) return;   // gone: the validation names it
    if (Object.entries(before).some(([k, v]) => JSON.stringify(target[k] ?? (Array.isArray(v) ? [] : '')) !== JSON.stringify(v))) out.push(c.op === 'edit_need' ? 'need' : c.id);
  });
  return [...new Set(out)];
}

/** Whether a waiting proposal (`{ feature, cardId, summary, changes }`) would still apply to `f` as it is now. */
export function proposalApplies(f, proposal) {
  if (!f || !proposal || proposal.feature !== f.n) return false;
  const { raw, befores } = splitStored({ feature: f.n, summary: proposal.summary, changes: proposal.changes });
  if (staleIds(f, raw.changes, befores).length) return false;
  const result = validateProposal(f, { ...raw, feature: f.n });
  if (!result.ok) return false;
  const ids = (changes) => list(changes).filter((c) => String(c.op).startsWith('add_')).map((c) => c.id);
  return JSON.stringify(ids(result.changes)) === JSON.stringify(ids(proposal.changes));
}

/** What a proposal adds and changes, as the list draws it. `edit_need` is left out: the data has no removal op. */
export function proposedRows(f, proposal) {
  const added = {};
  const changed = {};
  for (const c of list(proposal?.changes)) {
    if (c.op === 'add_requirement') (added[c.level] ||= []).push({ id: c.id, statement: c.statement, level: c.level });
    else if (c.op === 'add_task') (added.tasks ||= []).push({ id: c.id, title: c.title });
    else if (c.op === 'edit_requirement' || c.op === 'edit_task') {
      const set = c.set || {};
      const key = c.op === 'edit_task' ? 'title' : 'statement';
      changed[c.id] = { text: Object.hasOwn(set, key) ? set[key] : null, before: Object.hasOwn(set, key) ? (c.before?.[key] ?? null) : null, set };
    }
  }
  return { added, changed };
}

// ---- levels, gates ----
/** The levels the page draws, top down: `[{ key, editable, note, locked }]` (key 'tasks' is the last). */
export function levelsToDraw(f, mode, proposal) {
  const can = editableLevels(mode, f.stage);
  const added = proposal ? proposedRows(f, proposal).added : {};
  const out = [];
  for (const level of LEVELS) {
    const key = level.key;
    const has = live(f).some((r) => r.level === key) || list(added[key]).length > 0;
    const editable = can.includes(key);
    if (!has && !editable) {
      if (key === 'software' && mode === 'po' && stageBefore(f.stage, 'ready')) out.push({ key, editable: false, note: null, locked: 'Opens once these are agreed.' });
      continue;
    }
    const past = level.mode === 'po' ? !stageBefore(f.stage, 'ready') : fromPlan(f);
    const note = editable ? null : level.mode !== mode ? `read only: these belong to the ${MODE_LABELS[level.mode]}` : past ? 'agreed · read only' : 'read only';
    out.push({ key, editable, note, locked: null });
  }
  if (fromPlan(f)) out.push({ key: 'tasks', editable: tasksEditable(mode, f.stage), note: null, locked: null });
  else if (list(f.tasks).length) out.push({ key: 'tasks', editable: false, note: mode === 'dev' ? 'Tasks are written once the software requirements are agreed.' : null, locked: null });   // kept after a reopen
  else if (mode === 'dev') out.push({ key: 'tasks', editable: false, note: null, locked: 'Tasks are written once the software requirements are agreed.' });
  return out;
}

/** The header's gate: `{ gate, label, text, enabled, open, accepted }` (P3). `gate` is set only for this mode's gate. */
export function gateSummary(f, mode) {
  const entry = Object.entries(GATES).find(([, g]) => g.from.includes(f.stage));
  if (!entry) return { gate: null, label: '', text: LATER, enabled: false, open: [], accepted: f.stage === 'done' };
  const [key, g] = entry;
  if (g.mode !== mode) return { gate: null, label: g.label, text: `Waiting for the ${MODE_LABELS[g.mode]}: ${g.label.toLowerCase()}.`, enabled: false, open: [], accepted: false };
  const open = checkGate(key, f).filter((c) => !c.ok);
  let text = open[0]?.label || '';
  const levels = key === 'agree-stakeholder' ? ['business', 'stakeholder'] : key === 'agree-software' ? ['system', 'software'] : null;
  if (levels) {
    const all = live(f);
    const mine = all.filter((r) => levels.includes(r.level));
    const k = mine.filter((r) => failing(checkRequirement(r, all)).length > 0).length;
    text = k === 0 && open.length ? open[0].label : `${mine.length - k} of ${mine.length} pass${k > 0 ? ` · ${k} to fix` : ''}`;
  }
  return { gate: key, label: g.label, text, enabled: open.length === 0, open, accepted: false };
}

// ---- trace, gaps ----
const childrenOf = (f, id) => live(f).filter((x) => list(x.derivesFrom).includes(id));
const tasksOf = (f, id) => list(f.tasks).filter((t) => list(t.satisfies).includes(id));

/** The gaps of a live requirement that are due now (P1): 'Derives from nothing', 'Nothing derives', 'No task'. */
export function isGap(f, r) {
  if (!r || r.status === 'dropped') return [];
  const out = [];
  if (r.level !== 'business' && checkRequirement(r, live(f)).some((c) => c.key === 'correct' && !c.ok)) out.push('Derives from nothing');
  const due = r.level === 'system' || (r.level === 'stakeholder' && !stageBefore(f.stage, 'software'));
  if (due && !childrenOf(f, r.id).length) out.push('Nothing derives');
  if (r.level === 'software' && fromPlan(f) && !tasksOf(f, r.id).length) out.push('No task');
  return out;
}

/** The chain of `id` (a requirement or a task): ancestors, itself, descendants, with the gaps (P6). */
export function chainOf(f, id) {
  const task = list(f.tasks).find((t) => t.id === id);
  const text = (x) => x.statement ?? x.title ?? '';
  if (task) {
    const ups = list(task.satisfies).map((rid) => live(f).find((r) => r.id === rid)).filter(Boolean);
    return [...ups.map((r) => ({ id: r.id, statement: text(r), depth: 0, kind: 'up' })), { id, statement: text(task), depth: 1, kind: 'self' }];
  }
  const self = live(f).find((r) => r.id === id);
  if (!self) return [];
  const dist = new Map();
  let frontier = [self];
  for (let d = 1; frontier.length; d++) {
    const next = [];
    for (const r of frontier) for (const pid of list(r.derivesFrom)) {
      const p = live(f).find((x) => x.id === pid);
      if (p && p.id !== id && !dist.has(p.id)) { dist.set(p.id, d); next.push(p); }
    }
    frontier = next;
  }
  const top = Math.max(0, ...dist.values());
  const order = (a, b) => dist.get(b.id) - dist.get(a.id) || LEVELS.findIndex((l) => l.key === a.level) - LEVELS.findIndex((l) => l.key === b.level) || a.id.localeCompare(b.id);
  const out = live(f).filter((r) => dist.has(r.id)).sort(order).map((r) => ({ id: r.id, statement: text(r), depth: top - dist.get(r.id), kind: 'up' }));
  const gaps = isGap(f, self);
  if (gaps.includes('Derives from nothing')) out.push({ id: null, statement: '', depth: Math.max(0, top - 1), kind: 'gap', chip: 'Derives from nothing' });
  out.push({ id, statement: text(self), depth: top, kind: 'self' });
  for (const chip of gaps.filter((g) => g !== 'Derives from nothing')) out.push({ id: null, statement: '', depth: top + 1, kind: 'gap', chip });
  const seen = new Set([id]);
  const down = (r, depth) => {
    for (const k of childrenOf(f, r.id)) {
      if (seen.has(k.id)) continue;
      seen.add(k.id);
      out.push({ id: k.id, statement: text(k), depth, kind: 'down' });
      down(k, depth + 1);
    }
    if (r.level === 'software') for (const t of tasksOf(f, r.id)) if (!seen.has(t.id)) { seen.add(t.id); out.push({ id: t.id, statement: text(t), depth, kind: 'down' }); }
  };
  down(self, top + 1);
  return out;
}

/** The Gaps list: one entry per gap of a live requirement, in level order; empty when the mode may not edit now (P2). */
export function gapsOf(f, mode) {
  if (!(editableLevels(mode, f.stage).length > 0 || tasksEditable(mode, f.stage))) return [];
  const out = [];
  for (const level of LEVELS) for (const r of live(f).filter((x) => x.level === level.key)) for (const chip of isGap(f, r)) out.push({ id: r.id, statement: r.statement, chip });
  return out;
}

/** The short trace text of a row (a requirement or a task). */
export function traceText(f, row) {
  if (!row.level) return list(row.satisfies).length ? `for ${row.satisfies.join(', ')}` : '';
  const gaps = isGap(f, row);
  if (row.level === 'software' && fromPlan(f)) {
    const ids = tasksOf(f, row.id).map((t) => t.id);
    return ids.length ? ids.join(' · ') : gaps.includes('No task') ? 'No task' : '';
  }
  const kids = childrenOf(f, row.id).map((k) => k.id);
  if (kids.length) return kids.join(' · ');
  return gaps.includes('Nothing derives') ? 'Nothing derives' : '';
}

// ---- a requirement row ----
export const wasAgreed = (r) => r.status !== 'draft' || r.agreedVersion !== undefined;
/** The chips of a requirement row, in order: [{ text, tone }]. */
export function statusChips(f, r, hasDraft) {
  const out = [];
  if (hasDraft) out.push({ text: 'Unsaved', tone: 'warn' });
  if (r.version > 1) out.push({ text: `Version ${r.version}`, tone: 'grey' });
  const bad = failing(checkRequirement(r, live(f))).length;
  if (r.suspect) out.push({ text: 'Suspect', tone: 'warn' });
  else if (r.status !== 'draft') out.push({ text: r.status[0].toUpperCase() + r.status.slice(1), tone: 'slate' });
  else if (bad) out.push({ text: `${bad} to fix`, tone: 'warn' });
  else out.push({ text: wasAgreed(r) ? 'Changed' : 'Passes', tone: 'ok' });
  return out;
}
/** One dot per check: 'pass', 'fail' or 'person'. */
export const dotsOf = (f, r) => checkRequirement(r, live(f)).map((c) => (c.byPerson ? 'person' : c.ok ? 'pass' : 'fail'));

/** `text` cut into spans; the vague words (the checks' own word lists and boundary rule) are marked. */
export function vagueSpans(text) {
  const t = String(text ?? '');
  const ranges = [];
  for (const { word } of vagueWords(t)) {
    const re = new RegExp(`(?<![a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'gi');
    for (const m of t.matchAll(re)) ranges.push([m.index, m.index + m[0].length]);
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] < last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]);
  }
  const out = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) out.push({ text: t.slice(at, a), mark: false });
    out.push({ text: t.slice(a, b), mark: true });
    at = b;
  }
  if (at < t.length) out.push({ text: t.slice(at), mark: false });
  return out;
}

// ---- history, what Chat is told ----
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const two = (n) => String(n).padStart(2, '0');
/** The events by local day, newest first: `[{ label, rows: [{ time, what, who }] }]`. Equal times keep the later one first. */
export function historyDays(events, now) {
  const items = list(events).map((e, i) => ({ e, i, d: new Date(e.at) })).filter((x) => !Number.isNaN(x.d.getTime()));
  items.sort((a, b) => b.d - a.d || b.i - a.i);
  const days = [];
  for (const { e, d } of items) {
    const label = `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
    let day = days[days.length - 1];
    if (!day || day.label !== label) days.push(day = { label, rows: [] });
    day.rows.push({ time: `${two(d.getHours())}:${two(d.getMinutes())}`, what: e.what, who: e.who });
  }
  return days;
}

/** The tab Chat is told the page is on (D28). Never 'traces'. */
export function rfTabFor({ f, mode, view, row }) {
  if (!f) return null;
  if (view === 'documents' || view === 'history') return 'documents';
  if (row) {
    const level = list(f.requirements).find((r) => r.id === row)?.level;
    if (level) return level === 'business' || level === 'stakeholder' ? 'stakeholder' : 'software';
    if (list(f.tasks).some((t) => t.id === row)) return 'plan';
  }
  if (mode === 'po') return live(f).some((r) => r.level === 'stakeholder') ? 'stakeholder' : 'need';
  return fromPlan(f) ? 'plan' : 'software';
}
