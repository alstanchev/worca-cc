// ui/public/refinery/list.mjs — the list of features, in groups by whose turn it is, and the form that adds a need.

import { MODES, MODE_LABELS, isSample, stageOf } from '../../../src/shared/refinery/model.mjs';
import { summarize } from '../../../src/shared/refinery/checks.mjs';
import { DOORS } from '../../../src/shared/refinery/chat-texts.mjs';
import { cardChips } from '../../../src/shared/refinery/progress.mjs';
import { chip, field, INTRO } from './shared.mjs';
import { cardChip, columnsOf, groupFeatures, trackSteps } from './derive.mjs';

/** The two-button switch between the PO's and the developer's view. */
export function modeSwitch(ctx) {
  const { h, s } = ctx;
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Mode' }, MODES.map((m) => h('button', { type: 'button', 'aria-pressed': s.mode === m ? 'true' : 'false', text: MODE_LABELS[m], onclick: () => ctx.setMode(m) })));
}

/** The two-button switch between the board's columns and the list. */
export function layoutSwitch(ctx) {
  const { h, s } = ctx;
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'View' }, [['columns', 'Columns'], ['list', 'List']].map(([v, text]) => h('button', { type: 'button', 'aria-pressed': s.layout === v ? 'true' : 'false', text, onclick: () => ctx.setLayout(v) })));
}

/** The board: one column per stage, a card for each feature in it. */
export function boardColumns(ctx) {
  const { h, s, route } = ctx;
  return h('div', { class: 'rf-board' }, columnsOf(s.features || [], s.mode).map((c) => h('section', { class: `rf-col${c.mine ? ' is-mine' : ''}${c.features.length ? '' : ' is-empty'}`, 'data-stage': c.key, 'aria-label': c.label },
    h('div', { class: 'rf-col-head' }, h('h2', { class: 'rf-col-name', title: c.label, text: c.short }), h('span', { class: 'n', text: String(c.features.length) }), c.mine ? chip(h, 'Your turn', 'blue') : null),
    c.features.map((f) => {
      const k = cardChip(f, s.mode);
      return h('button', { type: 'button', class: 'rf-bcard', onclick: () => route?.(String(f.n)) },
        h('span', { class: 'rf-bcard-top' }, h('span', { class: 'rf-id', text: `#${f.n}` }), k ? chip(h, k.text, k.tone) : null),
        h('span', { class: 'rf-bcard-title', text: f.title }));
    }),
    c.features.length ? null : h('span', { class: 'rf-col-empty', text: 'Nothing here' }))));
}

function listRow(ctx, f) {
  const { h, route } = ctx;
  const sum = summarize(f);
  return h('button', { type: 'button', class: 'rf-lrow', onclick: () => route?.(String(f.n)) },
    h('span', { class: 'rf-id', text: `#${f.n}` }),
    h('span', { class: 'rf-ltitle' }, h('span', { class: 'rf-stmt', text: f.title }), h('span', { class: 'rf-sub', text: stageOf(f.stage)?.label || f.stage })),
    h('span', { class: 'rf-track', 'aria-hidden': 'true' }, trackSteps(f.stage).map((on) => h('span', { class: `rf-step${on ? ' is-on' : ''}` }))),
    h('span', { class: 'rf-row-end' },
      sum.toFix ? chip(h, `${sum.toFix} to fix`, 'warn') : null,
      sum.suspect ? chip(h, `${sum.suspect} suspect`, 'warn') : null,
      f.reopened ? chip(h, 'Reopened', 'warn') : null,
      f.stage === 'done' ? chip(h, 'Accepted', 'ok') : null,
      cardChips(f, ctx.s.mode).map((c) => chip(h, c.text, c.tone === 'warn' ? 'warn' : c.tone === 'ok' ? 'ok' : ''))));
}

/** The form that adds a need, as a card above the groups. */
export function newNeedCard(ctx) {
  const { h, s, drafts, write, route, openChat, paint } = ctx;
  let interview = false;   // set by "Add and interview" only; Enter in a field adds without it
  const form = h('form', { class: 'rf-form', onsubmit: async (e) => {
    const wantsInterview = interview; interview = false; e.preventDefault();
    const d = new FormData(form); const before = new Set((s.features || []).map((f) => f.n));
    await write('POST', '/api/refinery/features', { title: String(d.get('title')), need: String(d.get('need')) }, () => drafts.dropDraft('new'));
    const added = (s.features || []).find((f) => !before.has(f.n));
    if (added) { s.creating = false; route?.(String(added.n)); if (wantsInterview) openChat({ text: DOORS.interview }); }
  } },
    field(h, 'Title', h('input', { type: 'text', name: 'title', placeholder: 'A short name for the need' }), true),
    field(h, 'The need, in your words', h('textarea', { name: 'need', placeholder: 'Who needs what, and why' }), true),
    h('div', { class: 'rf-actions' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Add the need' }),
      openChat ? h('button', { type: 'submit', class: 'btn btn-sm', text: 'Add and interview', onclick: () => { interview = true; } }) : null,
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: 'Cancel', onclick: () => { s.creating = false; paint(); } })));
  drafts.remember(form, 'new');
  return h('section', { class: 'rf-card rf-newneed', 'aria-label': 'New need' }, h('h2', { class: 'rf-h', text: 'New need' }), form);
}

export function listView(ctx) {
  const { h, s, route } = ctx;
  const features = s.features || [];
  const sample = features.some(isSample);
  const head = h('div', { class: 'rf-list-head' },
    h('div', { class: 'rf-list-title' }, h('h1', { text: 'Requirements' }), h('p', { class: 'rf-note', text: features.length ? 'Every feature, from a need to accepted.' : INTRO })),
    features.length ? layoutSwitch(ctx) : null,
    modeSwitch(ctx),
    ctx.onWalkthrough ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet rf-wt-open', text: 'Walkthrough', onclick: () => ctx.onWalkthrough() }) : null,
    h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: sample ? 'Remove sample data' : 'Add sample data',
      title: sample ? 'Takes the sample cards off the board. Your own cards stay.' : 'Puts the sample cards on the board, beside your own.', onclick: () => ctx.setSample(!sample) }),
    h('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'New need', disabled: s.mode !== 'po', title: s.mode !== 'po' ? `Needs are added in ${MODE_LABELS.po} mode` : null,
      onclick: () => { s.creating = true; route?.(''); ctx.paint(); } }));
  const board = s.layout === 'columns' && features.length > 0;
  return h('div', { class: board ? 'rf-list is-columns' : 'rf-list' }, head, s.creating ? newNeedCard(ctx) : null,
    board ? boardColumns(ctx) : groupFeatures(features, s.mode).map((g) => h('section', { class: 'rf-group', 'data-group': g.key },
      h('h2', { class: 'rf-h' }, g.label, h('span', { class: 'n', text: String(g.features.length) })),
      h('div', { class: 'rf-card' }, g.features.map((f) => listRow(ctx, f))))));
}
