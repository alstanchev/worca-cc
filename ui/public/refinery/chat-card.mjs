// ui/public/refinery/chat-card.mjs — the `refinery-change` card of the chat (docs/refinery.md "With Chat"; stored shape:
// src/shared/refinery/proposal.mjs previewProposal). Chat proposes changes to a Refinery card; Apply writes them all or
// refuses with the reasons, Dismiss drops them. It posts `{ state: 'applied' | 'dismissed' }` on the existing card route.
import { registerChatCard } from '../chat/extensions.mjs';
import { icon } from '../icons.mjs';
import { MODE_LABELS, levelOf } from '../../../src/shared/refinery/model.mjs';
import { RESULT_WORDS } from '../../../src/shared/refinery/verification.mjs';

export const REFINERY_CARD_TYPE = 'refinery-change';
const AGAIN_TEXT = 'The card changed. Please propose that again.';
const FIELD_LABELS = Object.freeze({ statement: 'Statement', type: 'Type', priority: 'Priority', source: 'Source', rationale: 'Rationale', risk: 'Risk',
  difficulty: 'Difficulty', acceptance: 'Acceptance criterion', method: 'Verification method', criterion: 'Passes when', derivesFrom: 'Derives from',
  title: 'Title', description: 'Description', size: 'Size', satisfies: 'Satisfies', need: 'The need' });

const shown = (v) => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));

/** "Applies as PO", "Applies as Developer" or both: the modes that own the changed levels. */
function appliesAs(changes) {
  const modes = ['po', 'dev'].filter((m) => changes.some((c) => c.mode === m));
  return modes.length ? `Applies ${modes.map((m) => `as ${MODE_LABELS[m]}`).join(' and ')}` : '';
}
/** "Added STR-16-4, STR-16-5. Changed STR-16-1." from the ids Apply wrote (in the order of the changes). */
function writtenText(changes, written) {
  const ids = (test) => written.filter((_, i) => test(String(changes[i]?.op))).map((id) => (id === 'need' ? 'the need' : id));
  const edits = (op) => op.startsWith('edit_');
  return [[ids((op) => op.startsWith('add_')), 'Added'], [ids(edits), 'Changed'], [ids((op) => op === 'answer_question'), 'Answered'], [ids((op) => op === 'remove_requirement'), 'Removed'], [ids((op) => op === 'record_result'), 'Recorded']].filter(([l]) => l.length).map(([l, verb]) => `${verb} ${l.join(', ')}.`).join(' ');
}

/** "About STR-16-4 and STR-16-5:", what Discuss or change starts the person's message with. */
function aboutText(changes) {
  const ids = [...new Set(changes.map((c) => (c.op === 'edit_need' ? 'the need' : c.id)).filter(Boolean))];
  if (!ids.length || ids.length > 4) return 'About this suggestion:';
  return `About ${ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}` : ids[0]}:`;
}

/** build(block, ctx) for the chat card registry (CONTRACT §2) → { el }. */
export function buildRefineryCard(block, ctx) {
  const doc = ctx.doc;
  const bus = ctx.events || doc;   // where the Refinery page listens: the walkthrough gives its own
  const make = (tag, cls, text) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = String(text);
    return el;
  };
  const button = (cls, text, onClick) => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
  const card = (block && block.card) || {};
  // The Refinery page draws a waiting proposal as proposed rows (docs/refinery.md): it listens for this on `bus`.
  const tell = (state) => {
    const Event = doc.defaultView?.CustomEvent;
    if (typeof Event !== 'function') return;
    bus.dispatchEvent(new Event('refinery:proposal', { detail: { feature: card.feature, cardId: block.id, state, summary: card.summary, changes: card.changes } }));
  };
  if (block.state === 'dismissed') { tell('dismissed'); return { el: make('div', 'ask-card-stub', 'Dismissed.') }; }
  if (block.state === 'superseded') { tell('dismissed'); return { el: make('div', 'ask-card-stub', 'Replaced by a newer suggestion.') }; }
  const changes = Array.isArray(card.changes) ? card.changes : [];
  const root = make('div', `ask-card ask-mcard ask-rfcard is-${block.state}`);
  root.dataset.cardId = block.id || '';
  const link = (cls, text) => { const a = make('a', cls, text); a.href = `#refinery/${card.feature}`; return a; };
  const head = make('div', 'ask-mcard-head');
  const title = link('ask-mcard-title ask-rfcard-title');
  title.append(icon(doc, 'chat', 14), make('span', null, `Refinery · #${card.feature} ${card.featureTitle || ''}`));
  head.appendChild(title);
  const body = make('div', 'ask-mcard-body');
  body.append(make('div', 'ask-rfcard-summary', card.summary || 'Refinery changes'), make('div', 'ask-mcard-target', appliesAs(changes)));
  if (card.edited) body.appendChild(make('div', 'ask-rfcard-edited', 'Edited by you'));

  const line = (label, ...values) => {
    const li = make('li', 'ask-rfcard-field');
    li.append(make('span', 'ask-mcard-change-label', label), ...values);
    return li;
  };
  const rows = make('ul', 'ask-rfcard-changes');
  for (const c of changes) {
    const row = make('li', 'ask-rfcard-change');
    const what = make('div', 'ask-rfcard-what');
    const fields = make('ul', 'ask-rfcard-fields');
    const resolved = c.resolved || {};
    if (c.op === 'add_requirement') {
      what.append(make('span', 'ask-rfcard-id', c.id), make('span', 'ask-mcard-change-label', levelOf(c.level)?.label || c.level));
      row.append(what, make('div', 'ask-rfcard-text', c.statement));
      for (const k of ['acceptance', 'method', 'criterion']) if (c[k]) fields.appendChild(line(FIELD_LABELS[k], make('span', null, c[k])));
      if (resolved.derivesFrom?.length) fields.appendChild(line(FIELD_LABELS.derivesFrom, make('span', null, shown(resolved.derivesFrom))));
    } else if (c.op === 'add_task') {
      what.append(make('span', 'ask-rfcard-id', c.id), make('span', 'ask-mcard-change-label', 'Task'));
      row.append(what, make('div', 'ask-rfcard-text', c.title));
      if (c.description) fields.appendChild(line(FIELD_LABELS.description, make('span', null, c.description)));
      fields.append(line(FIELD_LABELS.size, make('span', null, c.size)), line(FIELD_LABELS.satisfies, make('span', null, shown(resolved.satisfies))));
    } else if (c.op === 'add_question') {
      what.append(make('span', 'ask-rfcard-id', c.id), make('span', 'ask-mcard-change-label', 'Question for the developer'));
      row.append(what, make('div', 'ask-rfcard-text', c.text));
      if (resolved.about) fields.appendChild(line('About', make('span', null, resolved.about)));
    } else if (c.op === 'answer_question') {
      what.append(make('span', 'ask-rfcard-id', c.id), make('span', 'ask-mcard-change-label', 'Answer'));
      row.append(what, make('div', 'ask-rfcard-text', c.shown?.question));
      fields.appendChild(line('Answer', make('del', 'ask-mcard-before', c.before?.answer || 'empty'), make('span', 'ask-mcard-after', c.text)));
    } else if (c.op === 'remove_requirement') {
      what.append(make('span', 'ask-rfcard-id', c.id), make('span', 'ask-mcard-change-label', 'Remove'));
      row.append(what, make('del', 'ask-rfcard-text', c.before?.statement));
    } else if (c.op === 'record_result') {
      what.append(make('span', 'ask-rfcard-id', c.id), make('span', 'ask-mcard-change-label', RESULT_WORDS[c.mode]?.[c.outcome] || c.outcome));
      row.append(what);
      if (c.evidence) row.appendChild(make('div', 'ask-rfcard-text', c.evidence));
    } else {
      what.append(make('span', 'ask-rfcard-id', c.op === 'edit_need' ? 'The need' : c.id));
      row.append(what);
      for (const [k, v] of Object.entries(c.set || {})) {
        const old = shown(c.before?.[k]);
        const next = shown(resolved[k] ?? v);
        fields.appendChild(line(FIELD_LABELS[k] || k, make('del', 'ask-mcard-before', old || 'empty'), make('span', 'ask-mcard-after', next || 'empty')));
      }
    }
    if (fields.childElementCount) row.appendChild(fields);
    rows.appendChild(row);
  }
  body.appendChild(rows);
  if (card.warnings?.length) {
    const warnings = make('ul', 'ask-mcard-effects ask-rfcard-warn');
    for (const w of card.warnings) warnings.appendChild(make('li', null, w));
    body.appendChild(warnings);
  }
  root.append(head, body);

  const refusal = make('div', 'ask-rfcard-refusal');
  const showRefusal = (reasons, notChanged = false) => {
    const list = make('ul', 'ask-mcard-results');
    for (const r of reasons) list.appendChild(make('li', 'is-failed', r));
    refusal.replaceChildren(make('div', 'ask-mcard-failed', notChanged ? 'Not changed:' : 'Not applied.'), list);
    if (!notChanged) refusal.appendChild(button('btn btn-sm ask-rfcard-again', 'Ask again', () => { ctx.appendToComposer(AGAIN_TEXT); ctx.focusComposer(); }));
  };
  let dispose = () => {};
  const err = make('div', 'ask-card-err');   // a refused POST without reasons is written here (every card has one)
  tell(block.state === 'applied' ? 'applied' : card.result?.ok === false || block.error ? 'refused' : 'waiting');
  if (block.state === 'applied') {
    const done = make('div', 'ask-awcard-saved ask-rfcard-done');
    done.append(make('span', null, `${writtenText(changes, card.result?.written || [])} `), link('ask-rfcard-open', 'Open the card'));
    root.appendChild(done);
  } else if (block.state === 'proposed') {
    if (card.result?.ok === false || block.error) showRefusal(card.result?.reasons || [block.error]);
    // A proposed result has no edit form on the page (rows.mjs), so a card of results does not point there.
    const editable = changes.some((c) => c.op !== 'record_result');
    root.append(refusal, err, make('div', 'ask-rfcard-hint', `Nothing is written yet. Talk it over with Chat${editable ? ', or edit it on the Refinery page' : ''}.`));
    const actions = make('div', 'ask-mcard-actions');
    // The flip frame rebuilds the card; a refusal keeps it proposed and says why.
    const post = async (state) => {
      err.textContent = '';
      dismiss.disabled = true; apply.disabled = true;
      try { await ctx.postCard(block, { state }); } catch (e) {
        if (Array.isArray(e?.body?.reasons)) { showRefusal(e.body.reasons); tell('refused'); }
        else err.textContent = e?.message || 'failed';
      } finally { dismiss.disabled = false; apply.disabled = false; }
    };
    const dismiss = button('btn btn-sm btn-quiet ask-rfcard-dismiss', 'Dismiss', () => post('dismissed'));
    const apply = button('btn btn-sm btn-primary ask-rfcard-apply', 'Apply', () => post('applied'));
    // Fills the composer, sends nothing: the person says what should be different and Chat proposes again.
    const discuss = button('btn btn-sm ask-rfcard-discuss', 'Discuss or change', () => { ctx.appendToComposer(aboutText(changes)); ctx.focusComposer(); });
    actions.append(discuss, make('span', 'ask-card-actions-spacer'), dismiss, apply);
    root.appendChild(actions);
    // The page asks to save an edit of one proposed row into this card (docs/refinery.md "Editing a proposal"): the first
    // card to take the event answers it; `taken` tells the page that a chat heard it.
    const answer = (detail) => {
      const Event = doc.defaultView?.CustomEvent;
      if (typeof Event === 'function') bus.dispatchEvent(new Event('refinery:proposal-edit-result', { detail: { cardId: block.id, ...detail } }));
    };
    const onEdit = async (e) => {
      const d = e.detail;
      if (!d || d.cardId !== block.id || d.taken !== false) return;
      d.taken = true;
      err.textContent = '';
      dismiss.disabled = true; apply.disabled = true;
      try {
        await ctx.postCard(block, { edit: { index: d.index, set: d.set } });
        answer({ index: d.index, ok: true });
      } catch (x) {
        if (Array.isArray(x?.body?.reasons)) { showRefusal(x.body.reasons, true); answer({ index: d.index, ok: false, reasons: x.body.reasons }); }
        else answer({ index: d.index, ok: false, error: x?.message || 'failed' });
      } finally { dismiss.disabled = false; apply.disabled = false; }
    };
    bus.addEventListener('refinery:proposal-edit', onEdit);
    dispose = () => bus.removeEventListener('refinery:proposal-edit', onEdit);
  }
  return { el: root, dispose };
}

/** Registers the card type (app.js, before the chat mounts). Calling it again replaces the builder. */
export function registerRefineryCard() {
  registerChatCard(REFINERY_CARD_TYPE, buildRefineryCard);
}
