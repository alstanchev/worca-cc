// ui/public/refinery/tour.mjs — the Refinery walkthrough: a whole-window overlay that mounts the real Refinery page and
// the real Chat cards and shows them prepared states (tour-data.mjs), one step of tour-script.mjs at a time. Nothing here
// reaches the server: the page gets a fetch that answers from the current step and refuses every write, a storage in
// memory and its own target for the proposal events. Loaded with import() the first time #refinery/tour opens.

import { buildQuestionCard } from '../chat/question-card.mjs';
import { runText } from '../../../src/shared/refinery/run-text.mjs';
import { earlierNotDone, sourceOf } from '../../../src/shared/refinery/progress.mjs';
import { buildRefineryCard } from './chat-card.mjs';
import { makeH } from './shared.mjs';
import { mountRefineryView } from './view.mjs';

export const TOUR_REFUSAL = 'The walkthrough does this for you. Press Next.';
const STEP_KEY = 'worca.refinery.tourStep';
const PROJECTS = Object.freeze([{ key: 'web-shop', name: 'web-shop' }]);
const WORKFLOWS = Object.freeze([{ id: 'wf_default', name: 'Default' }]);
const NEXT_KEYS = new Set(['ArrowRight', 'PageDown']);
const BACK_KEYS = new Set(['ArrowLeft', 'PageUp']);
const OWN_KEYS = 'input, textarea, select, [contenteditable], .runs-resize';   // where the arrows mean something else
const ABOVE = '.ss, .session-expired';   // the screensaver and the signed-out screen sit above the walkthrough and stay usable

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

/** What `GET …/run-text` answers for a task of `f`, from the same shared rules as the route. */
function runTextAnswer(f, taskId, note) {
  const text = f && runText(f, taskId, { note, who: 'Ivan' });
  if (!text) return null;
  const { sourceBranch, startsFrom } = sourceOf(f, taskId);
  return { ...text, sourceBranch, startsFrom, workflowId: WORKFLOWS[0].id, earlier: earlierNotDone(f, taskId) };
}

/**
 * @param {{doc: Document, onLeave: () => void, session: Storage|null, data: object, script: {THREADS: object, CHAPTERS: string[], STEPS: object[]}}} deps
 * @returns {{open: () => void, go: (i: number) => void, close: () => void, readonly index: number}}
 */
export function mountRefineryTour({ doc, onLeave, session, data, script }) {
  const { THREADS, CHAPTERS, STEPS } = script;
  const win = doc.defaultView;
  const h = makeH(doc);
  let index = 0;
  let features = [];
  let ui = null;   // the open overlay and what belongs to it; null while closed
  let cards = [];

  const say = (text) => { if (ui) ui.said.textContent = text; };
  const remember = (fn) => { try { if (session) fn(session); } catch { /* storage refused */ } };

  async function fetchImpl(path, init = {}) {
    const answer = (body) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });
    if ((init.method || 'GET') === 'GET') {
      if (path === '/api/refinery') return answer({ features: structuredClone(features) });
      if (path === '/api/refinery/projects') return answer({ projects: structuredClone(PROJECTS) });
      if (path === '/api/workflows') return answer({ workflows: structuredClone(WORKFLOWS) });
      const m = /^\/api\/refinery\/features\/(\d+)\/tasks\/([^/]+)\/run-text\?note=(.*)$/.exec(path);
      const body = m && runTextAnswer(features.find((f) => f.n === Number(m[1])), m[2], decodeURIComponent(m[3]));
      if (body) return answer(body);
    }
    say(TOUR_REFUSAL);
    return { ok: false, status: 409, json: () => Promise.resolve({ error: TOUR_REFUSAL }) };
  }

  function disposeCards() {
    for (const dispose of cards) dispose();
    cards = [];
  }

  function blockElement(block, state) {
    if (block.who === 'you') return h('div', { class: 'ask-msg ask-msg-user' }, h('div', { class: 'ask-user-bubble', text: block.text }));
    if (block.who === 'worca') return h('div', { class: 'ask-msg ask-msg-assistant' }, h('div', { class: 'ask-md', text: block.text }));
    const ctx = { doc, events: ui.events, appendToComposer() {}, focusComposer() {},
      postCard: () => { say(TOUR_REFUSAL); return Promise.reject(new Error(TOUR_REFUSAL)); } };
    let built;
    if (block.who === 'question') built = buildQuestionCard({ id: block.id, state: state === 'answered' ? 'answered' : 'proposed', card: block.question }, ctx);
    else {
      const { written, ...stored } = data.cards[block.card];
      const applied = state === 'applied';
      built = buildRefineryCard({ id: block.id, state: applied ? 'applied' : 'proposed', card: applied ? { ...stored, result: { ok: true, written } } : stored }, ctx);
    }
    if (built.dispose) cards.push(built.dispose);
    return built.el;
  }

  function drawChat(chat) {
    disposeCards();
    ui.chat.hidden = !chat;
    ui.main.classList.toggle('has-chat', !!chat);
    ui.messages.replaceChildren();
    if (!chat) return;
    const thread = THREADS[chat.thread];
    for (const block of thread.slice(0, thread.findIndex((b) => b.id === chat.upTo) + 1)) {
      ui.messages.append(h('div', { class: 'rf-tour-block', 'data-tour-block': block.id }, blockElement(block, chat.states[block.id])));
    }
  }

  function findLit(lit) {
    if (lit.css) return ui.stage.querySelector(lit.css);
    if (lit.button) return [...ui.stage.querySelectorAll('button')].find((b) => b.textContent.trim() === lit.button) || null;
    return [...ui.messages.children].find((el) => el.dataset.tourBlock === lit.chat) || null;
  }

  /** What the page shows: feature, tab, row and mode. */
  const place = () => JSON.stringify(ui.view.context());

  /**
   * Outline the step's one thing and bring it into sight. Also after the page repainted itself and drew it anew: not
   * while the person looks at something else (another row can have a button of the same name), and without moving the
   * page under somebody who has clicked in it.
   */
  function light() {
    if (!ui || ui.root.querySelector('.rf-tour-lit') || (ui.looked && place() !== ui.place)) return;
    const step = STEPS[index];
    const el = findLit(step.lit);
    if (!el) return;
    el.classList.add('rf-tour-lit');
    if (!ui.looked && !step.at.textAt && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  /** Scroll the stage so the line of the document that starts with `text` is at its top. */
  function scrollToText(text) {
    const node = ui.stage.querySelector('pre.rf-doc')?.firstChild;
    const at = node ? node.data.indexOf(`\n${text}`) : -1;
    if (at < 0) return;
    const range = doc.createRange();
    range.setStart(node, at + 1);
    range.setEnd(node, at + 1 + text.length);
    if (typeof range.getBoundingClientRect !== 'function') return;
    ui.stage.scrollTop += range.getBoundingClientRect().top - ui.stage.getBoundingClientRect().top - 12;
  }

  function go(to) {
    if (!ui) return;
    index = Math.min(STEPS.length - 1, Math.max(0, to));
    remember((s) => s.setItem(STEP_KEY, String(index)));
    const step = STEPS[index];
    const at = step.at;
    const frame = step.frame ? data.frames[step.frame] : null;
    features = structuredClone([...data.others, frame].filter(Boolean));
    let form = null;
    if (at.form) {
      const preview = runTextAnswer(frame, at.form.taskId, '');
      form = { ...at.form, preview, workflowId: preview.workflowId, error: '', confirm: null, busy: false };
    }
    ui.view.present({ features, open: at.board ? null : data.n, mode: step.mode, row: at.row ?? null, view: at.view, kind: at.kind,
      creating: !!at.creating, form, drafts: at.drafts, projects: structuredClone(PROJECTS), workflows: [{ id: 'wf_auto', name: 'Auto' }, ...structuredClone(WORKFLOWS)] });
    drawChat(step.chat);
    for (const key of at.details || []) {
      for (const d of ui.stage.querySelectorAll('details[data-key]')) if (d.dataset.key === key) d.open = true;
    }
    for (const el of ui.root.querySelectorAll('.rf-tour-lit')) el.classList.remove('rf-tour-lit');
    ui.looked = false;
    ui.place = place();
    light();
    if (at.textAt) scrollToText(at.textAt);
    ui.count.textContent = `Step ${index + 1} of ${STEPS.length}`;
    ui.chapters.value = String(step.chapter);
    ui.title.textContent = step.title;
    ui.text.textContent = step.say;
    say('');
    const hadFocus = doc.activeElement === ui.back;
    ui.back.disabled = index === 0;
    ui.next.textContent = index === STEPS.length - 1 ? 'Start again' : 'Next';
    if (hadFocus && ui.back.disabled) ui.next.focus();
  }

  const forward = () => go(index === STEPS.length - 1 ? 0 : index + 1);
  const backward = () => go(index - 1);

  function onWindowKey(e) {
    const target = e.target;
    const element = target && target.nodeType === 1 ? target : null;
    if (element?.closest(ABOVE)) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { stop(); return; }
    const plain = !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) && !element?.closest(OWN_KEYS);
    if (plain && NEXT_KEYS.has(e.key)) { stop(); forward(); return; }
    if (plain && BACK_KEYS.has(e.key)) { stop(); backward(); return; }
    if (!element || !ui.root.contains(element)) e.stopPropagation();
  }

  /** A link, and a button of an example Chat card, only say the line (the capture phase: their own handler never runs). */
  function onClick(e) {
    if (ui.stage.contains(e.target)) ui.looked = true;
    const el = e.target.closest?.('a[href], button, summary');
    if (!el || (!el.matches('a[href]') && !ui.messages.contains(el))) return;
    e.preventDefault();
    e.stopPropagation();
    say(TOUR_REFUSAL);
  }

  function onSubmit(e) {
    if (!ui.messages.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    say(TOUR_REFUSAL);
  }

  function open() {
    if (ui) return;
    const stage = h('div', { class: 'rf-tour-stage' });
    const messages = h('div', { class: 'rf-tour-messages' });
    const chat = h('aside', { class: 'rf-tour-chat', 'aria-label': 'Chat (example)', hidden: true }, h('h3', { class: 'rf-tour-chat-head', text: 'Chat (example)' }), messages);
    const main = h('div', { class: 'rf-tour-main' }, stage, chat);
    const count = h('span', { class: 'rf-tour-count' });
    const chapters = h('select', { class: 'rf-tour-chapters', 'aria-label': 'Chapter',
      onchange: (e) => go(STEPS.findIndex((s) => s.chapter === Number(e.target.value))) },
    CHAPTERS.map((title, i) => h('option', { value: String(i), text: title })));
    const title = h('h2', { class: 'rf-tour-title' });
    const text = h('p', { class: 'rf-tour-text' });
    const said = h('p', { class: 'rf-tour-said' });
    const back = h('button', { type: 'button', class: 'btn rf-tour-back', text: 'Back', onclick: backward });
    const next = h('button', { type: 'button', class: 'btn btn-primary rf-tour-next', text: 'Next', onclick: forward });
    const leave = h('button', { type: 'button', class: 'btn btn-quiet rf-tour-leave', text: 'Leave', onclick: () => { remember((s) => s.removeItem(STEP_KEY)); onLeave(); } });
    const bar = h('div', { class: 'rf-tour-bar' },
      h('div', { class: 'rf-tour-where' }, h('span', { class: 'rf-tour-label', text: 'Example · nothing is saved' }), count, chapters),
      h('div', { class: 'rf-tour-say', 'aria-live': 'polite' }, title, text, said),
      h('div', { class: 'rf-tour-controls' }, back, next, leave));
    // An open attribute, not showModal(): the top layer would cover the screensaver, and a modal dialog closes on Esc.
    const root = h('dialog', { class: 'rf-tour', open: true, 'aria-label': 'Refinery walkthrough', 'aria-modal': 'true' }, main, bar);
    root.addEventListener('click', onClick, true);
    root.addEventListener('submit', onSubmit, true);
    for (const type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, (e) => e.stopPropagation());
    const inerted = [...doc.body.children].filter((el) => !el.hasAttribute('inert') && !el.matches(ABOVE));
    for (const el of inerted) el.setAttribute('inert', '');
    doc.body.append(root);
    const events = new win.EventTarget();
    ui = { root, main, stage, chat, messages, count, chapters, title, text, said, back, next, events, inerted, view: null, watch: null, looked: false, place: '' };
    ui.view = mountRefineryView({ doc, host: stage, storage: memoryStorage(), events, fetchImpl,
      route: (p) => void ui?.view.show(p), openChat: () => say(TOUR_REFUSAL) });
    ui.watch = new win.MutationObserver(light);   // the page rebuilds itself (a resize, a look around): the outline follows
    ui.watch.observe(stage, { childList: true, subtree: true });
    win.addEventListener('keydown', onWindowKey, true);
    let kept = null;
    remember((s) => { kept = s.getItem(STEP_KEY); });
    const at = /^\d+$/.test(kept || '') ? Number(kept) : 0;
    go(at < STEPS.length ? at : 0);
    next.focus();
  }

  function close() {
    if (!ui) return;
    const { root, inerted, view, watch } = ui;
    win.removeEventListener('keydown', onWindowKey, true);
    watch.disconnect();
    disposeCards();
    view.destroy();
    ui = null;
    root.remove();
    for (const el of inerted) el.removeAttribute('inert');
    doc.querySelector('.rf-tour-open')?.focus();
  }

  return { open, go, close, get index() { return index; } };
}
