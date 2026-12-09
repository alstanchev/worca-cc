// ui/public/refinery/form.mjs — the forms of a requirement and of the need, the reopen form, and the toggles that pick
// the requirements a row derives from or a task satisfies. Every write is the one the page always made.

import { GRADES, METHODS, PARENT_LEVELS, SIZES, TYPES, levelOf, reopenTarget } from '../../../src/shared/refinery/model.mjs';
import { checkRequirement, failing } from '../../../src/shared/refinery/checks.mjs';
import { DOORS } from '../../../src/shared/refinery/chat-texts.mjs';
import { icon } from '../icons.mjs';
import { field, pressedIds, select } from './shared.mjs';
import { proposalRefs, wasAgreed } from './derive.mjs';

/** Why a requirement is suspect: the parents that are in draft again, or were changed since it was written. */
export function suspectWhy(f, r) {
  const changed = (r.derivesFrom || []).filter((id) => { const p = f.requirements.find((x) => x.id === id); return p && p.version > 1; });
  return changed.length ? `${changed.join(', ')} changed after this was written.` : 'a requirement it derives from changed.';
}

/** The check chips of a requirement: a pass, a failing one with its detail, a by-person one with its note. */
export function checkChips(ctx, rows) {
  const { h, doc } = ctx;
  return h('div', { class: 'rf-checks' }, rows.map((c) => (c.byPerson
    ? h('span', { class: 'rf-check is-person' }, h('b', { text: c.label }), h('span', { text: c.detail }))
    : c.ok ? h('span', { class: 'rf-check is-ok' }, icon(doc, 'check', 12), h('b', { text: c.label }))
      : h('span', { class: 'rf-check is-no' }, icon(doc, 'x', 12), h('b', { text: c.label }), h('span', { text: c.detail })))));
}

/** Pressable chips for a list of ids: `options` are `{ id, statement }`; the pressed ones are `pressed`. Pressing one
 *  flips `aria-pressed` and tells the form, so its draft and live checks follow. */
export function toggles(ctx, name, options, pressed) {
  const { h } = ctx;
  return h('span', { class: 'rf-picks' }, options.map((o) => {
    const b = h('button', { type: 'button', class: 'filter-chip', name, value: o.id, title: o.statement || o.title || null, 'aria-pressed': pressed.includes(o.id) ? 'true' : 'false', text: o.id,
      onclick: () => {
        b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
        b.form?.dispatchEvent(new (ctx.doc.defaultView.Event)('input', { bubbles: true }));
      } });
    return b;
  }));
}

export function requirementForm(ctx, f, r, prop = null) {
  if (prop) return proposalForm(ctx, f, r, prop);
  const { h, s, drafts, write, paint, door } = ctx;
  const dev = levelOf(r.level).mode === 'dev';
  const all = f.requirements.filter((p) => p.status !== 'dropped');
  const parents = all.filter((p) => (PARENT_LEVELS[r.level] || []).includes(p.level));
  const key = `req:${f.n}:${r.id}`;
  const unsaved = h('span', { class: 'rf-note', text: 'Not saved yet. Kept here until you save or discard.' });
  const close = () => { drafts.dropDraft(key); if (s.editing === r.id) s.editing = null; };
  // The one way unsaved typing reaches Chat: quoted into the composer, where the person reads it before sending.
  const fix = door('Fix this in Chat', () => {
    const typed = { ...r, ...collect() };
    const lines = failing(checkRequirement(typed, f.requirements)).map((c) => `- ${c.label}: ${c.detail}`);
    return { text: DOORS.fix, quote: { text: `${r.id}: ${typed.statement}\n\nFailing checks:\n${lines.join('\n')}`, src: `Refinery ${r.id}` } };
  });
  const discard = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Discard changes', onclick: () => { drafts.dropDraft(key); paint(); } });
  const live = h('div', { class: 'rf-wide' });
  const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); void write('PATCH', `/api/refinery/features/${f.n}/requirements/${r.id}`, collect(), close); } },
    field(h, 'Statement', h('textarea', { name: 'statement', value: r.statement, placeholder: 'The <subject> shall <action> …' }), true),
    live,
    r.level === 'stakeholder' ? field(h, 'Accepted when', h('textarea', { name: 'acceptance', value: r.acceptance, placeholder: 'How you will accept it' }), true) : null,
    dev ? field(h, 'Verification method', select(h, 'method', METHODS, r.method, true)) : null,
    dev ? field(h, 'Passes when', h('textarea', { name: 'criterion', value: r.criterion }), true) : null,
    h('details', { class: 'rf-more rf-wide', 'data-key': `more:${f.n}:${r.id}` }, h('summary', { text: 'More fields' }),
      h('div', { class: 'rf-form' },
        field(h, 'Type', select(h, 'type', TYPES, r.type)),
        field(h, 'Stakeholder priority', select(h, 'priority', GRADES, r.priority)),
        field(h, 'Owner', h('input', { type: 'text', name: 'owner', value: r.owner })),
        field(h, 'Source', h('input', { type: 'text', name: 'source', value: r.source })),
        field(h, 'Rationale', h('textarea', { name: 'rationale', value: r.rationale }), true),
        field(h, 'Risk', select(h, 'risk', GRADES, r.risk, true)),
        dev ? field(h, 'Difficulty', select(h, 'difficulty', GRADES, r.difficulty, true)) : null,
        parents.length ? field(h, 'Derives from', toggles(ctx, 'derivesFrom', parents, r.derivesFrom || []), true) : null)),
    h('div', { class: 'rf-actions' },
      h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { close(); paint(); } }),
      r.suspect ? h('button', { type: 'button', class: 'btn btn-sm', text: 'Still holds', title: 'Its parent changed and this one needs no change',
        onclick: () => void write('PATCH', `/api/refinery/features/${f.n}/requirements/${r.id}`, { confirm: true }) }) : null,
      wasAgreed(r) ? null : h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Remove', onclick: () => { s.row = null; s.editing = null; void write('DELETE', `/api/refinery/features/${f.n}/requirements/${r.id}`, {}, () => drafts.dropDraft(key)); } }),
      discard, fix, unsaved),
    r.suspect ? h('p', { class: 'rf-note rf-wide', text: `Suspect: ${suspectWhy(f, r)} Edit this one to match, or confirm it still holds.` }) : null,
    r.status !== 'draft' ? h('p', { class: 'rf-note rf-wide', text: `Agreed as version ${r.version}. Saving a change makes it version ${r.version + 1}, in draft until the next agreement.` }) : null);
  const collect = () => {
    const data = new FormData(form);
    const out = { derivesFrom: pressedIds(form, 'derivesFrom') };
    for (const k of ['statement', 'type', 'priority', 'owner', 'source', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion']) if (data.has(k)) out[k] = String(data.get(k));
    if (!parents.length) delete out.derivesFrom;
    return out;
  };
  // The checks follow what is typed, before anything is saved; so does the row's own mark.
  drafts.remember(form, key, (dirty) => {
    discard.hidden = !dirty; unsaved.hidden = !dirty;
    const rows = checkRequirement({ ...r, ...collect() }, f.requirements);
    live.replaceChildren(checkChips(ctx, rows));
    if (fix) fix.hidden = failing(rows).length === 0;
    for (const el of ctx.host.querySelectorAll('.rf-tree [data-row]')) if (el.dataset.row === r.id) { const chip = el.querySelector('.rf-unsaved'); if (chip) chip.hidden = !dirty; }
  });
  return h('div', { class: 'rf-item-form' }, form);
}

/** The need, in place of the title and the need text. */
export function needForm(ctx, f) {
  const { h, s, drafts, write, paint } = ctx;
  const key = `need:${f.n}`;
  const close = () => { drafts.dropDraft(key); s.editNeed = false; };
  const discard = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Discard changes', onclick: () => { drafts.dropDraft(key); paint(); } });
  const form = h('form', { class: 'rf-form rf-needform', onsubmit: (e) => { e.preventDefault(); const d = new FormData(form); void write('PATCH', `/api/refinery/features/${f.n}`, { title: String(d.get('title')), need: String(d.get('need')) }, close); } },
    field(h, 'Title', h('input', { type: 'text', name: 'title', value: f.title }), true),
    field(h, 'The need, in your words', h('textarea', { name: 'need', value: f.need }), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { close(); paint(); } }), discard));
  drafts.remember(form, key, (dirty) => { discard.hidden = !dirty; });
  return form;
}

/** The reopen form and the sentence before it, for the level `reopenTarget` names; [] when there is none. */
export function reopenForm(ctx, f, target) {
  const { h, s, drafts, write } = ctx;
  if (!target || reopenTarget(s.mode, f.stage) !== target) return [];
  const name = `${levelOf(target).label.toLowerCase()}s`;
  const key = `reopen:${f.n}:${target}`;
  const form = h('form', { class: 'rf-form', onsubmit: (e) => { e.preventDefault(); void write('POST', `/api/refinery/features/${f.n}/reopen`, { why: String(new FormData(form).get('why')) }, () => drafts.dropDraft(key)); } },
    field(h, 'Why it is reopened', h('input', { type: 'text', name: 'why', required: true, placeholder: 'What changed or is missing' }), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm', text: `Reopen ${name}` })));
  drafts.remember(form, key);
  return [h('p', { class: 'rf-note', text: `Agreed. To change one or add more, reopen the ${name}: the card moves back to the ${target === 'stakeholder' ? 'Stakeholder requirements' : 'Software requirements'} stage, and everything already written is kept.` }), form];
}

const PROP_TEXT = ['statement', 'type', 'priority', 'source', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion'];
const PROP_TASK = ['title', 'description', 'size'];

/**
 * The form of a proposed row: a requirement or task a waiting Chat proposal adds, or the saved row a proposed change
 * edits. `row` is the saved row (for a change) or the proposed addition (an entry of proposedRows().added); `prop` is
 * `{ change, index, key }` where `change` carries the proposed `set` (a change) or the fields themselves (an add).
 * Saving sends only the fields that differ from the proposal to the chat card (ctx.editProposal); nothing is written.
 */
export function proposalForm(ctx, f, row, { change, key }) {
  const { h, s, drafts, paint } = ctx;
  const task = !row.level;
  const isChange = !!change.set;
  const index = change.index;
  const refs = proposalRefs(s.proposal, index);
  const base = isChange ? { ...row, ...change.set } : row;
  const now = (k) => String(base[k] ?? (k === 'type' ? 'Functional' : k === 'priority' ? 'Medium' : k === 'size' ? 'M' : ''));
  const listKey = task ? 'satisfies' : 'derivesFrom';
  // What the proposal links to, as ids: a ref a form entry names is read through `resolved`.
  const linked = isChange ? (change.resolved?.[listKey] ?? row[listKey] ?? []) : (row.parents || []);
  const savedOptions = task
    ? f.requirements.filter((r) => r.level === 'software' && r.status !== 'dropped')
    : f.requirements.filter((r) => r.status !== 'dropped' && (PARENT_LEVELS[row.level] || []).includes(r.level));
  const refOptions = refs.filter((x) => (task ? x.level === 'software' : x.level && (PARENT_LEVELS[row.level] || []).includes(x.level)));
  const options = [...savedOptions, ...refOptions.map((x) => ({ id: x.id, statement: `Proposed (${x.ref})` }))];
  const dev = task || levelOf(row.level).mode === 'dev';
  const status = h('div', { class: 'rf-wide', 'aria-live': 'polite' });
  const edit = s.propEdit && s.propEdit.key === key ? s.propEdit : null;
  const save = h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save', disabled: !!edit?.busy });
  const close = () => { drafts.dropDraft(key); if (s.editing === key) s.editing = null; if (s.propEdit?.key === key) s.propEdit = null; };
  const discard = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Discard changes', onclick: () => { drafts.dropDraft(key); paint(); } });
  const unsaved = h('span', { class: 'rf-note', text: 'Not saved yet: it is written when you apply it in Chat.' });
  const fields = task
    ? [field(h, 'Title', h('input', { type: 'text', name: 'title', value: now('title') }), true),
      field(h, 'Description', h('textarea', { name: 'description', value: now('description') }), true),
      field(h, 'Size', select(h, 'size', SIZES, now('size'))),
      field(h, 'Satisfies', toggles(ctx, 'satisfies', options, linked), true)]
    : [field(h, 'Statement', h('textarea', { name: 'statement', value: now('statement'), placeholder: 'The <subject> shall <action> …' }), true),
      row.level === 'stakeholder' ? field(h, 'Accepted when', h('textarea', { name: 'acceptance', value: now('acceptance') }), true) : null,
      dev ? field(h, 'Verification method', select(h, 'method', METHODS, now('method'), true)) : null,
      dev ? field(h, 'Passes when', h('textarea', { name: 'criterion', value: now('criterion') }), true) : null,
      h('details', { class: 'rf-more rf-wide', 'data-key': `more:${key}` }, h('summary', { text: 'More fields' }),
        h('div', { class: 'rf-form' },
          field(h, 'Type', select(h, 'type', TYPES, now('type'))),
          field(h, 'Stakeholder priority', select(h, 'priority', GRADES, now('priority'))),
          field(h, 'Source', h('input', { type: 'text', name: 'source', value: now('source') })),
          field(h, 'Rationale', h('textarea', { name: 'rationale', value: now('rationale') }), true),
          field(h, 'Risk', select(h, 'risk', GRADES, now('risk'), true)),
          dev ? field(h, 'Difficulty', select(h, 'difficulty', GRADES, now('difficulty'), true)) : null,
          options.length ? field(h, 'Derives from', toggles(ctx, 'derivesFrom', options, linked), true) : null))];
  const diff = () => {
    const data = new FormData(form);
    const set = {};
    for (const k of task ? PROP_TASK : PROP_TEXT) if (data.has(k) && String(data.get(k)) !== now(k)) set[k] = String(data.get(k));
    if (task || options.length) {
      const pressed = pressedIds(form, listKey);
      const shown = linked.filter((id) => options.some((o) => o.id === id));
      if (JSON.stringify([...pressed].sort()) !== JSON.stringify([...shown].sort())) {
        set[listKey] = pressed.map((id) => refOptions.find((x) => x.id === id)?.ref ?? id);   // an addition of this proposal is named by its ref
      }
    }
    return set;
  };
  const form = h('form', { class: 'rf-form', onsubmit: (e) => {
    e.preventDefault();
    const set = diff();
    if (!Object.keys(set).length) { close(); paint(); return; }
    ctx.editProposal(change, set);
  } },
  fields,
  status,
  h('div', { class: 'rf-actions' }, save, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { close(); paint(); } }), discard, unsaved));
  const show = () => {
    if (!edit) return;
    status.replaceChildren(...(edit.reasons ? [h('p', { class: 'rf-note rf-stale', role: 'alert', text: 'Not saved:' }), h('ul', { class: 'rf-reasons' }, edit.reasons.map((r) => h('li', { text: r })))]
      : edit.error ? [h('p', { class: 'rf-note rf-stale', role: 'alert', text: edit.error })] : []));
  };
  drafts.remember(form, key, (dirty) => { discard.hidden = !dirty; });
  show();
  return h('div', { class: 'rf-item-form' }, form);
}
