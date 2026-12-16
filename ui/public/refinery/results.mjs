// ui/public/refinery/results.mjs — Verify and Validate on the feature page: the result block of a requirement with its
// form, and the Verification and Acceptance cards of the Overview. The rules are in src/shared/refinery/verification.mjs.

import { stageBefore } from '../../../src/shared/refinery/model.mjs';
import { resultChips } from '../../../src/shared/refinery/progress.mjs';
import { EVIDENCE_MAX, RESULT_STAGE, RESULT_WORDS, below, checkedBefore, gapsBelow, resultLevel, resultState } from '../../../src/shared/refinery/verification.mjs';
import { DOORS } from '../../../src/shared/refinery/chat-texts.mjs';
import { chip, field } from './shared.mjs';
import { RESULT_TONES, proposedRows, resultChip } from './derive.mjs';
import { goTo, idLink } from './rows.mjs';

const two = (n) => String(n).padStart(2, '0');
const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};
const live = (f) => f.requirements.filter((r) => r.status !== 'dropped');
const url = (f, tail) => `/api/refinery/features/${f.n}/${tail}`;

/** One result as text: "Verified · by · date" under its evidence. */
function resultLines(ctx, f, r, res, owner) {
  const { h } = ctx;
  const word = RESULT_WORDS[owner][res.outcome] || res.outcome;
  return [
    h('p', { class: 'rf-result-evidence', text: res.evidence || (res.outcome === 'accepted' ? 'Accepted with no note.' : '') }),
    h('p', { class: 'rf-note', text: `${word} · ${res.by || ''} · ${when(res.at)}` }),
    res.rejected ? h('p', { class: 'rf-note', text: `Sent back: ${res.rejected} was not accepted.` }) : null,
  ];
}

/** What a waiting Chat proposal would record on the requirement: drawn above the current result. */
function proposedResult(ctx, p, owner) {
  const { h } = ctx;
  return h('div', { class: 'rf-result-proposed', 'data-part': 'proposed-result' },
    h('div', { class: 'rf-actions' }, chip(h, 'Proposed', 'blue'), chip(h, RESULT_WORDS[owner][p.outcome] || p.outcome, RESULT_TONES[p.outcome])),
    h('p', { class: 'rf-result-evidence', text: p.evidence || (p.outcome === 'accepted' ? 'Accepted with no note.' : '') }),
    h('p', { class: 'rf-note', text: 'Not saved yet: it is written when you apply it in Chat.' }));
}

function resultForm(ctx, f, r, owner) {
  const { h, s, drafts, write, paint } = ctx;
  const key = `result:${f.n}:${r.id}`;
  const gaps = owner === 'po' ? gapsBelow(f, r.id) : [];
  let outcome = null;
  const form = h('form', { class: 'rf-form', 'data-key': key, onsubmit: (e) => {
    e.preventDefault();
    const evidence = String(new FormData(form).get('evidence') ?? '').trim();
    if (!evidence && outcome !== 'accepted') { s.msg = 'Say what you saw first.'; paint(); return; }
    const body = { outcome, evidence, ...(outcome === 'accepted' ? { gaps: gaps.map((g) => g.id) } : {}) };
    void write('POST', url(f, `requirements/${r.id}/result`), body, () => drafts.dropDraft(key));
  } },
  field(h, owner === 'dev' ? 'What you saw' : 'Note', h('textarea', { name: 'evidence', maxlength: EVIDENCE_MAX }), true),
  h('div', { class: 'rf-actions' },
    owner === 'dev' ? [
      h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Passed', onclick: () => { outcome = 'passed'; } }),
      h('button', { type: 'submit', class: 'btn btn-sm', text: 'Failed', onclick: () => { outcome = 'failed'; } }),
      h('button', { type: 'submit', class: 'btn btn-sm', text: 'Record a gap', onclick: () => { outcome = 'gap'; } }),
    ] : [
      h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: !gaps.length ? 'Accept' : gaps.length === 1 ? 'Accept with the gap' : `Accept with ${gaps.length} gaps`, onclick: () => { outcome = 'accepted'; } }),
      h('button', { type: 'submit', class: 'btn btn-sm', text: 'Not accepted', onclick: () => { outcome = 'rejected'; } }),
    ]));
  drafts.remember(form, key);
  return form;
}

/** The Verification block (developer levels) or Acceptance block (stakeholder) of a selected requirement; null when it has nothing to say. */
export function resultBlock(ctx, f, r) {
  const { h, s, write, paint } = ctx;
  const owner = resultLevel(r);
  if (!owner || r.status === 'dropped') return null;
  const mayRecord = s.mode === owner && f.stage === RESULT_STAGE[owner];
  if (!resultChip(f, r) && !mayRecord && !(s.proposal && proposedRows(f, s.proposal).results[r.id])) return null;
  const state = resultState(f, r);
  const res = r.result;
  const noted = res ? checkedBefore(f, r) : [];
  const older = [...(r.results || [])].reverse();
  const under = owner === 'po' ? below(f, r.id).requirements.filter((x) => resultLevel(x) === 'dev') : [];
  const gaps = owner === 'po' ? gapsBelow(f, r.id) : [];
  const runId = res?.run?.runId;
  const proposed = s.proposal ? proposedRows(f, s.proposal).results[r.id] : null;
  return h('div', { class: 'rf-result', 'data-part': 'result' },
    h('span', { class: 'rf-label', text: owner === 'dev' ? 'Verification' : 'Acceptance' }),
    proposed ? proposedResult(ctx, proposed, owner) : null,
    res ? [
      resultLines(ctx, f, r, res, owner),
      owner === 'dev' && res.method ? h('p', { class: 'rf-note', text: `Method: ${res.method}` }) : null,
      runId ? h('p', { class: 'rf-note' }, h('a', { href: `#running/${runId}`, text: `Run ${String(runId).slice(0, 8)}` })) : null,
      noted.length ? h('p', { class: 'rf-note', text: `Checked before ${noted.join(', ')}.` }) : null,
    ] : h('p', { class: 'rf-note', text: owner === 'dev' ? 'Nothing recorded yet.' : 'No decision yet.' }),
    under.length ? h('div', { class: 'rf-result-below' }, h('span', { class: 'rf-label', text: 'Below' }),
      under.map((x) => { const c = resultChip(f, x); return h('p', { class: 'rf-result-row' }, idLink(ctx, f, x.id), c ? chip(h, c.text, c.tone) : null); })) : null,
    gaps.map((g) => h('p', { class: 'rf-note', text: `Gap ${g.id}: ${g.result.evidence ?? ''}` })),
    older.length ? h('details', { class: 'rf-earlier', 'data-key': `results:${f.n}:${r.id}` }, h('summary', { text: 'Earlier results' }),
      older.map((o) => h('div', { class: 'rf-earlier-item' }, resultLines(ctx, f, r, o, owner)))) : null,
    mayRecord ? resultForm(ctx, f, r, owner) : null,
    owner === 'dev' && s.mode === 'dev' && f.stage === 'verify' && state === 'failed' ? h('div', { class: 'rf-actions' },
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'Fix in Build', onclick: () => void write('POST', url(f, 'fix'), { ids: [r.id] }, () => { if (s.open === f.n) s.row = null; }) }),
      h('button', { type: 'button', class: 'btn btn-sm', text: 'Change the requirement', onclick: () => { s.row = null; s.editing = null; paint(); } })) : null);
}

const cardOf = (h, title, ...kids) => h('div', {}, h('h2', { class: 'rf-h', text: title }), h('div', { class: 'rf-card' }, kids));
const chipsRow = (h, chips) => (chips.length ? h('div', { class: 'rf-actions' }, chips.map((c) => chip(h, c.text, c.tone))) : null);

/** The Overview's Verification card: from Verify on, with the failed requirements and Fix in Build. */
export function verificationCard(ctx, f) {
  const { h, s, write, door } = ctx;
  if (stageBefore(f.stage, 'verify')) return null;
  const chips = resultChips(f, 'dev');
  if (!chips.length) return null;
  const failed = live(f).filter((r) => resultLevel(r) === 'dev' && resultState(f, r) === 'failed');
  const act = s.mode === 'dev' && f.stage === 'verify' && failed.length;
  return cardOf(h, 'Verification', chipsRow(h, chips),
    act ? failed.map((r) => h('div', { class: 'rf-missing-line' }, h('span', { text: `${r.id} failed: ${r.result?.evidence ?? ''}` }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: `Open ${r.id}`, onclick: () => goTo(ctx, r.id) }))) : null,
    act ? h('div', { class: 'rf-actions' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'Fix in Build',
      onclick: () => void write('POST', url(f, 'fix'), { ids: failed.map((r) => r.id) }, () => { if (s.open === f.n) s.row = null; }) })) : null,
    s.mode === 'dev' && f.stage === 'verify' ? door('Check with Chat', () => ({ text: DOORS.verify })) : null);
}

/** The Overview's Acceptance card: from Validate on, with the gaps, the requirements not accepted and Send back. */
export function acceptanceCard(ctx, f) {
  const { h, s, write, door } = ctx;
  if (stageBefore(f.stage, 'validate')) return null;
  const chips = resultChips(f, 'po');
  if (!chips.length) return null;
  const mine = s.mode === 'po' && f.stage === 'validate';
  const gaps = live(f).filter((r) => resultLevel(r) === 'dev' && resultState(f, r) === 'gap');
  const rejected = live(f).filter((r) => resultLevel(r) === 'po' && resultState(f, r) === 'rejected');
  return cardOf(h, 'Acceptance', chipsRow(h, chips),
    mine ? gaps.map((g) => h('p', { class: 'rf-note', text: `Gap ${g.id}: ${g.result.evidence ?? ''}` })) : null,
    mine ? rejected.map((r) => h('div', { class: 'rf-missing-line' }, h('span', { text: `${r.id} is not accepted: ${r.result.evidence ?? ''}` }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: `Open ${r.id}`, onclick: () => goTo(ctx, r.id) }))) : null,
    mine && rejected.length ? h('div', { class: 'rf-actions' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'Send back to the developer',
      onclick: () => void write('POST', url(f, 'send-back'), {}, () => { if (s.open === f.n) s.row = null; }) })) : null,
    mine ? door('Go through them in Chat', () => ({ text: DOORS.accept })) : null);
}
