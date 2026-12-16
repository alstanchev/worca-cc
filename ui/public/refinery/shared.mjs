// ui/public/refinery/shared.mjs — what the parts of the Refinery page share: the element builder, the store of unsaved
// typing, and the small builders and constants. Nothing here runs at load time.

export const MODE_KEY = 'worca.refinery.mode';
export const LAYOUT_KEY = 'worca.refinery.layout';
export const TREE_KEY = 'worca.refinery.tree';
export const TREE_W_KEY = 'worca.refinery.treeWidth';
const DRAFTS_KEY = 'worca.refinery.drafts';
const BASES_KEY = 'worca.refinery.draftBases';
export const FIELD_LABELS = Object.freeze({ statement: 'Statement', type: 'Type', priority: 'Stakeholder priority', owner: 'Owner', source: 'Source', rationale: 'Rationale', risk: 'Risk',
  difficulty: 'Difficulty', derivesFrom: 'Derives from', acceptance: 'Accepted when', method: 'Verification method', criterion: 'Passes when', title: 'Title', need: 'The need',
  description: 'Description', size: 'Size', satisfies: 'Satisfies' });
export const INTRO = 'Refine a feature from a need to agreed requirements and tasks. The PO writes what stakeholders need; the developer derives what the software shall do.';

/** The fields whose saved value differs between two form snapshots (`base`: what the typing started from). */
export function staleFields(base, saved) {
  const names = [...new Set([...Object.keys(base || {}), ...Object.keys(saved || {})])];
  const norm = (v, other) => (Array.isArray(v) || Array.isArray(other) ? JSON.stringify([...(v || [])].sort()) : String(v ?? ''));
  return names.filter((k) => norm(base?.[k], saved?.[k]) !== norm(saved?.[k], base?.[k]));
}

/** h('div', { class, text, onclick, … }, ...children): attributes by name, listeners by on*, text as textContent. */
export function makeH(doc) {
  return (tag, attrs = {}, ...kids) => {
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
}

/** A pressed-or-not toggle button of a form (see form.mjs `toggles`): it counts like a checkbox. */
const isToggle = (el) => el.tagName === 'BUTTON' && el.hasAttribute('aria-pressed') && !!el.name;

/** What a form holds: values by name; checkboxes and toggles as the list of the values that are on. */
export function snapshot(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') { out[el.name] ||= []; if (el.checked) out[el.name].push(el.value); }
    else if (isToggle(el)) { out[el.name] ||= []; if (el.getAttribute('aria-pressed') === 'true') out[el.name].push(el.value); }
    else out[el.name] = el.value;
  }
  return out;
}
/** The values of the pressed toggles called `name` in `form`. */
export const pressedIds = (form, name) => [...form.elements].filter((el) => isToggle(el) && el.name === name && el.getAttribute('aria-pressed') === 'true').map((el) => el.value);

/**
 * What is typed into a form and not yet saved is kept per form, here and in the browser's storage, so opening another
 * row, another view, another feature, or a repaint after somebody else's write does not lose it. A draft goes away when
 * the form is saved, when it is typed back to what is saved, or when it is discarded. A draft also remembers the saved
 * values it started from (its base): when those move under it, the typing stays and the form says which fields moved.
 */
export function makeDrafts({ storage, h }) {
  const load = (key) => { try { return JSON.parse((storage && storage.getItem(key)) || '{}') || {}; } catch { return {}; } };
  const drafts = load(DRAFTS_KEY);
  const bases = load(BASES_KEY);
  const store = () => { try { storage?.setItem(DRAFTS_KEY, JSON.stringify(drafts)); storage?.setItem(BASES_KEY, JSON.stringify(bases)); } catch { /* storage refused */ } };
  const hasDraft = (key) => Object.hasOwn(drafts, key);
  const dropDraft = (key) => { if (hasDraft(key)) { delete drafts[key]; delete bases[key]; store(); } };
  /** Fill `form` from its draft and keep the draft in step with the typing. `onChange(dirty)` follows each keystroke. */
  function remember(form, key, onChange) {
    form.dataset.key = key;
    const saved = JSON.stringify(snapshot(form));
    const edits = /^(req|need|tedit):/.test(key);   // the forms that edit saved values
    const d = drafts[key];
    const moved = edits && d && bases[key] ? staleFields(bases[key], JSON.parse(saved)) : [];
    const stale = moved.length ? h('p', { class: 'rf-note rf-wide rf-stale', text: `Changed on the card since you started typing: ${moved.map((k) => FIELD_LABELS[k] || k).join(', ')}. Your typing is kept; Discard changes shows the saved text.` }) : null;
    if (d) for (const el of form.elements) {
      if (!el.name || !Object.hasOwn(d, el.name)) continue;
      if (el.type === 'checkbox') el.checked = Array.isArray(d[el.name]) && d[el.name].includes(el.value);
      else if (isToggle(el)) el.setAttribute('aria-pressed', Array.isArray(d[el.name]) && d[el.name].includes(el.value) ? 'true' : 'false');
      else el.value = d[el.name];
    }
    form.addEventListener('input', () => {
      const now = snapshot(form);
      if (JSON.stringify(now) === saved) { dropDraft(key); stale?.remove(); } else {
        if (edits && !hasDraft(key)) bases[key] = JSON.parse(saved);
        drafts[key] = now;
        store();
      }
      onChange?.(hasDraft(key));
    });
    if (stale) form.prepend(stale);
    onChange?.(hasDraft(key));
  }
  const dropWhere = (test) => { const keys = Object.keys(drafts).filter(test); for (const k of keys) { delete drafts[k]; delete bases[k]; } if (keys.length) store(); };
  const dropPrefix = (prefix) => dropWhere((k) => k.startsWith(prefix));
  /** The typing on the cards `ns`: every key but `new` and `prop:<chat card>:…` is `<form>:<card number>…`. */
  const dropCards = (ns) => dropWhere((k) => !k.startsWith('prop:') && ns.includes(Number(k.split(':')[1])));
  return { remember, hasDraft, dropDraft, dropPrefix, dropCards, get: (key) => drafts[key] };
}

/** A labelled control of a form. */
export const field = (h, label, control, wide) => h('label', { class: `rf-field${wide ? ' wide' : ''}` }, h('span', { text: label }), control);
export const select = (h, name, options, value, blank) => h('select', { name, value: value || '' }, blank ? h('option', { value: '', text: '–' }) : null, options.map((o) => h('option', { value: o, text: o })));
/** A small label; `tone`: '', 'ok', 'warn', 'slate', 'blue', 'peach', 'red' or 'grey'. */
export const chip = (h, text, tone = '', attrs = {}) => h('span', { class: `rf-chip ${tone}`.trim(), text, ...attrs });
