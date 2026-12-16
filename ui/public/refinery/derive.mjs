// ui/public/refinery/derive.mjs — what the Refinery page works out from the data, as pure functions: no DOM, no storage,
// no clock (a `now` is passed). The parts that draw only lay these results out.

import { GATES, LEVELS, MODE_LABELS, PARENT_LEVELS, STAGES, editableLevels, levelOf, stageBefore, stageOf, taskState, taskStateLabel, tasksEditable, wasAgreed } from '../../../src/shared/refinery/model.mjs';
import { checkGate, checkRequirement, failing, summarize, vagueWords } from '../../../src/shared/refinery/checks.mjs';
import { splitStored, staleChanges, validateProposal } from '../../../src/shared/refinery/proposal.mjs';
import { autoLine, cardChips } from '../../../src/shared/refinery/progress.mjs';
import { RESULT_WORDS, below, resultCounts, resultLevel, resultState } from '../../../src/shared/refinery/verification.mjs';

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
export const staleIds = staleChanges;

/** Whether a waiting proposal (`{ feature, cardId, summary, changes }`) would still apply to `f` as it is now. */
export function proposalApplies(f, proposal) {
  if (!f || !proposal || proposal.feature !== f.n) return false;
  const { raw, befores } = splitStored({ feature: f.n, summary: proposal.summary, changes: proposal.changes });
  if (staleChanges(f, raw.changes, befores).length) return false;
  const result = validateProposal(f, { ...raw, feature: f.n });
  if (!result.ok) return false;
  const ids = (changes) => list(changes).filter((c) => String(c.op).startsWith('add_') && c.op !== 'add_question').map((c) => c.id);
  return JSON.stringify(ids(result.changes)) === JSON.stringify(ids(proposal.changes));
}

/** What a proposal adds and changes, as the tree draws it, and the results it would record (by requirement id).
 *  `edit_need`, `add_question` and `answer_question` are left out.
 *  Each addition keeps its `parents` (what it derives from, or the requirements a task satisfies) and the fields it holds. */
export function proposedRows(f, proposal) {
  const added = {};
  const changed = {};
  const removed = {};
  const results = {};
  const copy = (c, keys) => Object.fromEntries(keys.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
  list(proposal?.changes).forEach((c, index) => {
    if (c.op === 'add_requirement') {
      (added[c.level] ||= []).push({ index, ...(c.ref !== undefined ? { ref: c.ref } : {}), id: c.id, level: c.level, parents: list(c.resolved?.derivesFrom ?? c.derivesFrom),
        ...copy(c, ['statement', 'acceptance', 'criterion', 'method', 'type', 'priority', 'owner', 'source', 'rationale', 'risk', 'difficulty']) });
    } else if (c.op === 'add_task') {
      (added.tasks ||= []).push({ index, ...(c.ref !== undefined ? { ref: c.ref } : {}), id: c.id, parents: list(c.resolved?.satisfies ?? c.satisfies), ...copy(c, ['title', 'size', 'description']) });
    } else if (c.op === 'edit_requirement' || c.op === 'edit_task') {
      const set = c.set || {};
      const key = c.op === 'edit_task' ? 'title' : 'statement';
      changed[c.id] = { index, resolved: c.resolved || {}, text: Object.hasOwn(set, key) ? set[key] : null, before: Object.hasOwn(set, key) ? (c.before?.[key] ?? null) : null, set };
    } else if (c.op === 'remove_requirement') {
      removed[c.id] = { index, statement: c.before?.statement ?? '' };
    } else if (c.op === 'record_result') {
      results[c.id] = { index, outcome: c.outcome, evidence: c.evidence ?? '' };
    }
  });
  return { added, changed, removed, results };
}

// ---- levels, gates ----
/** The header's gate: `{ gate, label, text, enabled, open, accepted }` (P3). `gate` is set only for this mode's gate. */
export function gateSummary(f, mode) {
  const entry = Object.entries(GATES).find(([, g]) => g.from.includes(f.stage));
  if (!entry) return { gate: null, label: '', text: '', enabled: false, open: [], accepted: f.stage === 'done' };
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
  if (key === 'finish-verify' || key === 'accept') {
    const c = resultCounts(f, key === 'accept' ? 'po' : 'dev');
    text = `${c.done} of ${c.total} ${key === 'accept' ? 'accepted' : 'verified'}`;
  }
  return { gate: key, label: g.label, text, enabled: open.length === 0, open, accepted: false };
}

// ---- gates, gaps ----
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

/** The Gaps list: one entry per gap of a live requirement, in level order; empty when the mode may not edit now (P2). */
export function gapsOf(f, mode) {
  if (!(editableLevels(mode, f.stage).length > 0 || tasksEditable(mode, f.stage))) return [];
  const out = [];
  for (const level of LEVELS) for (const r of live(f).filter((x) => x.level === level.key)) for (const chip of isGap(f, r)) out.push({ id: r.id, statement: r.statement, chip });
  return out;
}

// ---- a requirement row ----
export { wasAgreed };
export const RESULT_TONES = Object.freeze({ todo: 'grey', passed: 'ok', accepted: 'ok', failed: 'red', rejected: 'red', gap: 'warn', again: 'warn' });
/** The result chip of a requirement (W13): `{ text, tone } | null`. Business requirements and rows too early for a result get none. */
export function resultChip(f, r) {
  const owner = resultLevel(r);
  if (!owner) return null;
  const shown = owner === 'dev' ? !stageBefore(f.stage, 'verify') || (f.stage === 'build' && !!r.result)
    : !stageBefore(f.stage, 'validate') || !!r.result;
  if (!shown) return null;
  const state = resultState(f, r);
  return { text: RESULT_WORDS[owner][state], tone: RESULT_TONES[state] };
}

/** The chips of a requirement row, in order: [{ text, tone }]. */
export function statusChips(f, r, hasDraft) {
  const out = [];
  if (hasDraft) out.push({ text: 'Unsaved', tone: 'warn' });
  if (r.version > 1) out.push({ text: `Version ${r.version}`, tone: 'grey' });
  const bad = failing(checkRequirement(r, live(f))).length;
  const result = r.suspect ? null : resultChip(f, r);
  if (r.suspect) out.push({ text: 'Suspect', tone: 'warn' });
  else if (result) out.push(result);
  else if (r.status !== 'draft') out.push({ text: r.status[0].toUpperCase() + r.status.slice(1), tone: 'slate' });
  else if (bad) out.push({ text: `${bad} to fix`, tone: 'warn' });
  else out.push({ text: wasAgreed(r) ? 'Changed' : 'Passes', tone: 'ok' });
  return out;
}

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

// ---- the tree ----
const poLevel = (key) => levelOf(key)?.mode === 'po';
const levelIdx = (key) => LEVELS.findIndex((l) => l.key === key);
const numKey = (id) => String(id).split('-').slice(1).map(Number);
const byNumber = (a, b) => {
  const x = numKey(a);
  const y = numKey(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};
const ROW_RE = /(?:BR|STR|SYR|SWR|T)-\d+-\d+/g;
/** The tasks' state chip tones. */
export const TONES = Object.freeze({ done: 'ok', working: 'peach', failed: 'red', held: 'warn', check: 'warn', todo: 'grey' });
const waiting = (t) => !!t.live?.waiting && taskState(t) === 'working';

/** The whole tree of `f` for `mode`, before folding and filtering: `{ roots, group }` of nested nodes (T2, T6, T15). */
function buildTree(f, mode, proposal) {
  const { added, changed, removed, results } = proposedRows(f, proposal);
  const reqItem = (r) => ({ id: r.id, level: r.level, raw: r, parents: list(r.derivesFrom), added: false, proposed: !!changed[r.id] || !!results[r.id], removed: !!removed[r.id], text: changed[r.id]?.text ?? r.statement ?? '' });
  const reqs = live(f).map(reqItem);
  const addedReqs = Object.entries(added).filter(([k]) => k !== 'tasks').flatMap(([, v]) => v).map((a) => ({ id: a.id, level: a.level, raw: a, parents: a.parents, added: true, proposed: true, text: a.statement ?? '' }));
  const taskItem = (t) => ({ id: t.id, level: undefined, task: true, raw: t, parents: list(t.satisfies), added: false, proposed: !!changed[t.id], text: changed[t.id]?.text ?? t.title ?? '' });
  const tasks = list(f.tasks).map(taskItem);
  const addedTasks = list(added.tasks).map((a) => ({ id: a.id, task: true, raw: a, parents: a.parents, added: true, proposed: true, text: a.title ?? '' }));
  const allReqs = [...reqs, ...addedReqs];
  const order = (a, b) => levelIdx(a.level) - levelIdx(b.level) || (a.added === b.added ? (a.added ? 0 : byNumber(a.id, b.id)) : a.added ? 1 : -1);
  const kidReqs = (id) => allReqs.filter((x) => x.parents.includes(id)).sort(order);
  const kidTasks = (id) => [...tasks, ...addedTasks].filter((x) => x.parents.includes(id));
  const reached = new Set();
  const walk = (it, parentKey, depth, path, po) => {
    const key = `${parentKey}/${it.id}`;
    reached.add(it.id);
    const next = new Set(path).add(it.id);
    const node = { kind: 'node', key, it, depth, kids: [], fold: null };
    if (!it.task) {
      const kids = po ? kidReqs(it.id).filter((k) => poLevel(k.level)) : [...kidReqs(it.id), ...kidTasks(it.id)];
      node.kids = kids.filter((k) => !next.has(k.id)).map((k) => walk(k, key, depth + 1, next, po));
      if (po && it.level === 'stakeholder' && !stageBefore(f.stage, 'ready')) {
        const dev = kidReqs(it.id).filter((k) => !poLevel(k.level) && !next.has(k.id));
        node.fold = { kind: 'fold', key: `${key}/developer`, depth: depth + 1, stakeholder: it.id, kids: dev.map((k) => walk(k, `${key}/developer`, depth + 2, next, false)) };
      }
    }
    return node;
  };
  const po = mode === 'po';
  const pool = po ? allReqs.filter((x) => poLevel(x.level)) : allReqs;
  const has = (level) => allReqs.some((x) => x.level === level);
  const isRoot = (x) => x.level === 'business' || !(PARENT_LEVELS[x.level] || []).some(has);
  const roots = [];
  for (const it of [...pool].sort(order)) if (isRoot(it) && !reached.has(it.id)) roots.push(walk(it, '', 0, new Set(), po));
  const group = [];
  for (const it of [...pool].sort(order)) if (!reached.has(it.id)) group.push(walk(it, 'unlinked', 0, new Set(), po));
  if (!po) for (const it of [...tasks, ...addedTasks]) if (!reached.has(it.id)) group.push(walk(it, 'unlinked', 0, new Set(), false));
  return { roots, group };
}

/** The gaps of `mode` whose row the tree draws: a PO's tree leaves out the developer rows a reopen kept. */
export function gapsDrawn(f, mode, proposal = null) {
  const drawn = new Set(treeOrder(f, mode, proposal));
  return gapsOf(f, mode).filter((g) => drawn.has(g.id));
}

/** The ids of the tree in order of first appearance, with every branch unfolded (C3). */
export function treeOrder(f, mode, proposal = null) {
  const { roots, group } = buildTree(f, mode, proposal);
  const out = [];
  const go = (n) => {
    if (!out.includes(n.it.id)) out.push(n.it.id);
    n.kids.forEach(go);
    n.fold?.kids.forEach(go);
  };
  [...roots, ...group].forEach(go);
  return out;
}

/** Where the first place of `id` is: the keys of the nodes above it and, in the PO's tree, the line it sits under. */
export function placeOf(f, mode, id, proposal = null) {
  const { roots, group } = buildTree(f, mode, proposal);
  const find = (n, keys, line) => {
    if (n.it.id === id) return { keys, poLine: line };
    for (const k of n.kids) { const r = find(k, [...keys, n.key], line); if (r) return r; }
    if (n.fold) for (const k of n.fold.kids) { const r = find(k, [...keys, n.key], n.fold.key); if (r) return r; }
    return null;
  };
  for (const n of [...roots, ...group]) { const r = find(n, [], null); if (r) return r; }
  return null;
}

/** The live system and software requirements below stakeholder requirement `id`, and the tasks that satisfy them. */
export function developerSummary(f, id) {
  const seen = new Set();
  const below = [];
  const queue = [id];
  while (queue.length) {
    const at = queue.shift();
    for (const r of live(f)) if ((r.level === 'system' || r.level === 'software') && list(r.derivesFrom).includes(at) && !seen.has(r.id)) { seen.add(r.id); below.push(r); queue.push(r.id); }
  }
  const software = new Set(below.filter((r) => r.level === 'software').map((r) => r.id));
  const tasks = list(f.tasks).filter((t) => list(t.satisfies).some((x) => software.has(x)));
  return { system: below.filter((r) => r.level === 'system').length, software: software.size, tasks: tasks.length, done: tasks.filter((t) => taskState(t) === 'done').length };
}

function developerLine(f, id) {
  const { system, software, tasks, done } = developerSummary(f, id);
  const parts = [];
  if (system) parts.push(`${system} system`);
  if (software) parts.push(`${software} software`);
  if (!parts.length && !tasks) return 'Developer: nothing yet';
  let text = 'Developer: ';
  if (parts.length) text += `${parts.join(' · ')} ${system + software === 1 ? 'requirement' : 'requirements'}`;
  if (tasks) text += `${parts.length ? ' · ' : ''}${done} of ${tasks} tasks done`;
  else if (f.stage === 'software') text += ' · being written';
  else if (f.stage === 'plan') text += ' · tasks being written';
  if (!stageBefore(f.stage, 'verify')) {
    const dev = below(f, id).requirements.filter((r) => r.level === 'system' || r.level === 'software');
    if (dev.length) text += ` · ${dev.filter((r) => resultState(f, r) === 'passed').length} of ${dev.length} verified`;
  }
  return text;
}

/** The state chip of a tree row (T3): `{ text, tone } | null`. `row` is a requirement, a task or a proposed addition. */
export function treeChip(f, row, mode, { proposed = false, removed = false } = {}) {
  if (proposed) return { text: 'Proposed', tone: 'blue' };
  if (removed) return { text: 'Proposed: remove', tone: 'blue' };
  if (row.level) {
    const gap = gapsOf(f, mode).find((g) => g.id === row.id);
    if (gap) return { text: gap.chip, tone: 'warn' };
    return statusChips(f, row, false).at(-1);
  }
  if (stageBefore(f.stage, 'plan')) return null;
  const state = taskState(row);
  if (row.suspect && state !== 'check') return { text: 'Suspect', tone: 'warn' };
  if (mode === 'dev' && waiting(row)) return { text: 'Waiting for you', tone: 'warn' };
  return { text: taskStateLabel(row, mode), tone: TONES[state] || '' };
}

/** Whether the row needs this mode now (T5). `row` is a requirement, a task, or `{ proposed: true }`. */
export function needsYou(f, row, mode) {
  if (row.proposed) return true;
  if (row.level) {
    if (gapsOf(f, mode).some((g) => g.id === row.id)) return true;
    const owner = resultLevel(row);
    if (owner === mode && f.stage === (mode === 'dev' ? 'verify' : 'validate')) {
      return ['todo', 'again', mode === 'dev' ? 'failed' : 'rejected'].includes(resultState(f, row));
    }
    if (!editableLevels(mode, f.stage).includes(row.level)) return false;
    return row.suspect === true || failing(checkRequirement(row, live(f))).length > 0;
  }
  if (mode !== 'dev') return false;
  if (f.stage === 'plan') return !!row.suspect || list(row.satisfies).length === 0;
  if (f.stage === 'build') return ['failed', 'held'].includes(taskState(row)) || waiting(row);
  return false;
}

/** The visible rows of the tree, in order (T2 to T6, T15). */
export function treeRows(f, { mode, folded = new Set(), unfolded = new Set(), needsOnly = false, proposal = null, hasDraft = () => false } = {}) {
  const { roots, group } = buildTree(f, mode, proposal);
  const kept = new Map();
  const foldKept = (n) => !needsOnly || (n.fold && unfolded.has(n.fold.key) && n.fold.kids.some(keep));
  const keep = (n) => {
    if (!needsOnly) return true;
    if (!kept.has(n)) kept.set(n, needsYou(f, n.it.proposed ? { proposed: true } : n.it.raw, mode) || n.kids.some(keep) || (!!n.fold && foldKept(n)));
    return kept.get(n);
  };
  const out = [];
  const emit = (n) => {
    const hasKids = n.kids.length > 0;
    const open = hasKids && !folded.has(n.key);
    const row = { kind: 'node', key: n.key, id: n.it.id, text: n.it.text, depth: n.depth, hasKids, open, chip: treeChip(f, n.it.raw, mode, { proposed: n.it.proposed, removed: n.it.removed }), unsaved: !!hasDraft(n.it.id) };
    if (n.it.level) row.level = n.it.level;
    if (n.it.proposed) row.proposed = true;
    if (n.it.removed) row.removed = true;
    out.push(row);
    if (open) for (const k of n.kids) if (keep(k)) emit(k);
    if (n.fold && foldKept(n)) {
      const t = developerSummary(f, n.it.id);
      const isOpen = unfolded.has(n.fold.key);
      out.push({ kind: 'fold', key: n.fold.key, text: developerLine(f, n.it.id), summary: developerLine(f, n.it.id), depth: n.fold.depth, hasKids: true, open: isOpen, done: t.done, total: t.tasks });
      if (isOpen) for (const k of n.fold.kids) if (keep(k)) emit(k);
    }
  };
  for (const n of roots) if (keep(n)) emit(n);
  const rest = group.filter(keep);
  if (rest.length) {
    out.push({ kind: 'group', key: 'unlinked', text: 'Not linked to anything above', depth: 0, hasKids: true, open: true });
    rest.forEach(emit);
  }
  return out;
}

/**
 * The flat rows of `treeRows` as a forest by depth: `[{ row, kids }]`. A row hangs on the nearest row above it with a smaller
 * depth, unless a group heading lies between them; group rows and what follows one with no parent are top-level.
 */
export function nestRows(rows) {
  const top = [];
  const stack = [];   // the open ancestors, shallowest first
  for (const row of rows) {
    const node = { row, kids: [] };
    if (row.kind === 'group') { stack.length = 0; top.push(node); continue; }
    while (stack.length && stack.at(-1).row.depth >= row.depth) stack.pop();
    (stack.length ? stack.at(-1).kids : top).push(node);
    stack.push(node);
  }
  return top;
}

const MARKS = Object.freeze({ warn: 'amber', ok: 'green', peach: 'peach', red: 'red', blue: 'blue', slate: 'grey', grey: 'grey-ring' });
/** The status dot of a tree row, from its state chip (`null` = not started). */
export function markOf(chip) { return chip ? MARKS[chip.tone] || 'grey-ring' : 'todo'; }

// ---- the next step, what is missing ----
const gateOf = (f) => Object.entries(GATES).find(([, g]) => g.from.includes(f.stage)) || null;
const GATE_LEVELS = Object.freeze({ 'agree-stakeholder': ['business', 'stakeholder'], 'agree-software': ['system', 'software'] });
const failingOf = (f, r) => failing(checkRequirement(r, live(f)));
const joinLabels = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The saved requirements of this mode's gate that fail a check, in tree order. */
function failingRows(f, mode, key) {
  const levels = GATE_LEVELS[key] || [];
  const order = treeOrder(f, mode);
  return live(f).filter((r) => levels.includes(r.level) && failingOf(f, r).length).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** The "Next step" line (T13, C7 to C9): `{ tone, kicker, text, goTo }`. */
export function nextStep(f, mode) {
  const step = (tone, kicker, text, goTo = null) => ({ tone, kicker, text, goTo });
  if (f.stage === 'done') return step('green', 'Done', 'Accepted.');
  const entry = gateOf(f);
  if (!entry) return step('green', 'Done', 'Accepted.');
  const [key, gate] = entry;
  if (gate.mode !== mode) return step('blue', gate.mode === 'dev' ? 'With the developer' : 'With the PO', gateSummary(f, mode).text);
  if (key === 'finish-verify' || key === 'accept') {
    const po = key === 'accept';
    const c = resultCounts(f, po ? 'po' : 'dev');
    const order = treeOrder(f, mode);
    const rows = live(f).filter((r) => resultLevel(r) === (po ? 'po' : 'dev')).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const first = (...states) => rows.find((r) => states.includes(resultState(f, r)));
    const open = first('todo', 'again');
    if (open) return step('amber', 'Next step', `${po ? 'Decide on' : 'Check'} ${open.id}. ${c.done} of ${c.total} ${po ? 'accepted' : 'verified'}.`, open.id);
    const bad = first(po ? 'rejected' : 'failed');
    if (bad) return step('red', 'Next step', po ? `${bad.id} is not accepted. Send the feature back to the developer.` : `${bad.id} failed. Fix it in Build, record a gap or change the requirement.`, bad.id);
    return step('green', 'Next step', `Every check passes. ${gate.label}.`);
  }
  const tasks = list(f.tasks);
  if (mode === 'dev' && f.stage === 'build' && tasks.length) {
    const first = (pred) => tasks.find(pred);
    const failed = first((t) => taskState(t) === 'failed');
    if (failed) return step('red', 'Next step', `${failed.id} failed. Start it again or mark it done by hand.`, failed.id);
    const waits = first((t) => taskState(t) === 'held' || waiting(t));
    if (waits) return step('amber', 'Next step', `${waits.id} waits for you.`, waits.id);
    const working = first((t) => taskState(t) === 'working');
    if (working) return step('blue', 'Next step', `${working.id} is being built.`, working.id);
    const todo = first((t) => taskState(t) === 'todo');
    if (todo) {
      if (!f.project) return step('amber', 'Next step', 'Pick the project.');
      if (f.auto && autoLine(f)) return step('blue', 'Next step', autoLine(f));
      return step('amber', 'Next step', `Start ${todo.id}.`, todo.id);
    }
    if (tasks.every((t) => taskState(t) === 'done')) return step('green', 'Next step', 'Every task is done. Press Work is done.');
  }
  const open = checkGate(key, f).filter((c) => !c.ok);
  if (!open.length) return step('green', 'Next step', `Every check passes. ${gate.label}.`);
  const order = treeOrder(f, mode);
  const gaps = gapsOf(f, mode).filter((g) => order.includes(g.id));
  const gapIds = new Set(gaps.map((g) => g.id));
  const fix = failingRows(f, mode, key).filter((r) => !gapIds.has(r.id));
  const at = (id) => { const i = order.indexOf(id); return i < 0 ? Infinity : i; };
  if (fix.length || gaps.length) {
    const parts = [fix.length ? `${count(fix.length, 'requirement')} to fix` : '', gaps.length ? `${count(gaps.length, 'gap')} to close` : ''].filter(Boolean);
    const goTo = fix[0]?.id ?? [...gaps].sort((a, b) => at(a.id) - at(b.id))[0].id;
    return step('amber', 'Next step', `${parts.join(' and ')} before you can ${gate.label.toLowerCase()}.`, goTo);
  }
  const known = new Set([...live(f).map((r) => r.id), ...tasks.map((t) => t.id)]);
  const named = (open[0].detail.match(ROW_RE) || []).find((id) => known.has(id) && order.includes(id)) ?? null;
  return step('amber', 'Next step', `Not yet: ${open[0].label}. ${open[0].detail}`, named);
}

/** What is missing before this mode's gate (T10, C10): `[{ id, text }]`. */
export function missingRows(f, mode) {
  const entry = gateOf(f);
  if (!entry || entry[1].mode !== mode) return [];
  const [key] = entry;
  const open = checkGate(key, f).filter((c) => !c.ok);
  if (!open.length) return [];
  const rows = failingRows(f, mode, key).map((r) => ({ id: r.id, text: `${r.id} fails ${joinLabels(failingOf(f, r).map((c) => c.label))}.` }));
  const named = new Set(rows.map((r) => r.id));
  const rest = open.filter((c) => !(c.detail.match(ROW_RE) || []).some((id) => named.has(id))).map((c) => ({ id: null, text: `${c.label}. ${c.detail}` }));
  return [...rows, ...rest];
}

/** The note beside a level, or 'tasks', that this mode may not edit now (C6): a string or null. */
export function readOnlyNote(f, mode, levelKey) {
  if (levelKey === 'tasks') {
    if (tasksEditable(mode, f.stage)) return null;
    if (mode === 'po') return `read only: this belongs to the ${MODE_LABELS.dev}`;
    return stageBefore(f.stage, 'plan') ? 'Tasks are written once the software requirements are agreed.' : null;
  }
  if (editableLevels(mode, f.stage).includes(levelKey)) return null;
  const level = levelOf(levelKey);
  if (level.mode !== mode) return `read only: this belongs to the ${MODE_LABELS[level.mode]}`;
  const past = level.mode === 'po' ? !stageBefore(f.stage, 'ready') : fromPlan(f);
  return past ? 'agreed · read only' : 'read only';
}

/** Whether a live stakeholder requirement has nothing deriving from it yet (the Software level's "Derive in Chat"). */
export const underivedStakeholder = (f) => live(f).some((r) => r.level === 'stakeholder' && isGap(f, r).includes('Nothing derives'));

/** The additions of a proposal before change `index` that carry a ref: what a form of change `index` may derive from or satisfy. */
export function proposalRefs(proposal, index) {
  return list(proposal?.changes).slice(0, index).filter((c) => String(c.op).startsWith('add_') && c.ref)
    .map((c) => ({ id: c.id, ref: c.ref, level: c.op === 'add_requirement' ? c.level : null }));
}
