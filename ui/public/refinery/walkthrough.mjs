// ui/public/refinery/walkthrough.mjs — the Refinery walkthrough (#refinery/walkthrough): a second Refinery page on a
// practice board with a ring around the one button to press next, and what the last press did marked. The page is Refinery's own, with its own data source,
// storage and event target: a write is answered with a state the real store produced at build time
// (walkthrough-data.mjs), Chat is played with the real Chat cards, and nothing leaves this module. Loaded with import()
// the first time it opens. Nothing here runs at load time.

import { DOORS, DRAFT_TEXT } from '../../../src/shared/refinery/chat-texts.mjs';
import { buildQuestionCard } from '../chat/question-card.mjs';
import { createGuideSpot } from '../guide-spot.mjs';
import { buildRefineryCard } from './chat-card.mjs';
import { mountRefineryView } from './view.mjs';
import { WALKTHROUGH_DATA } from './walkthrough-data.mjs';
import { END, FILLS, RUN, STEPS } from './walkthrough-steps.mjs';

/** What moves the practice board, in the order of the path: a write of the page, or an Apply of a Chat card. */
const MOVES = Object.freeze([
  { board: 'need', method: 'POST', path: '/api/refinery/features' },
  { board: 'stakeholder', card: 'revised' },
  { board: 'ready', method: 'POST', path: '/api/refinery/features/1/gates/agree-stakeholder' },
  { board: 'software', method: 'POST', path: '/api/refinery/features/1/gates/pick-up' },
  { board: 'derived', card: 'derive' },
  { board: 'plan', method: 'POST', path: '/api/refinery/features/1/gates/agree-software' },
  { board: 'project', method: 'PUT', path: '/api/refinery/features/1/project' },
  { board: 'tasked', card: 'tasks' },
  { board: 'build', method: 'POST', path: '/api/refinery/features/1/gates/create-tasks' },
  { board: 'running', method: 'POST', path: '/api/refinery/features/1/tasks/T-1-1/start' },
  { board: 'built' },   // the played run ends
  { board: 'verify', method: 'POST', path: '/api/refinery/features/1/gates/finish-build' },
  { board: 'syr', method: 'POST', path: '/api/refinery/features/1/requirements/SYR-1-1/result' },
  { board: 'swr', method: 'POST', path: '/api/refinery/features/1/requirements/SWR-1-1/result' },
  { board: 'validate', method: 'POST', path: '/api/refinery/features/1/gates/finish-verify' },
  { board: 'accepted', method: 'POST', path: '/api/refinery/features/1/requirements/STR-1-1/result' },
  { board: 'done', method: 'POST', path: '/api/refinery/features/1/gates/accept' },
].map(Object.freeze));

/** The doors into Chat of the path, by the text each fills the composer with. */
const DOOR_TALK = Object.freeze({ [DOORS.interview]: 'question', [DRAFT_TEXT.software]: 'derive', [DOORS.draftTasks]: 'tasks' });
/** How far the interview's Chat is, in order. */
const INTERVIEW = Object.freeze(['question', 'interview', 'discuss', 'revised']);
const REFUSED = 'Not part of the walkthrough.';
const DRAFTS_KEY = 'worca.refinery.drafts';

function memoryStorage(entries) {
  const map = new Map(Object.entries(entries));
  return { entries: () => Object.fromEntries(map), getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

/**
 * The walkthrough inside `section` (the Refinery view), in the place of `#refinery-host`. `onLeave` is called once it
 * has closed itself: Leave, Esc, or Open my board. `fetchImpl` and `postCard` are the practice page's data source.
 */
export function mountRefineryWalkthrough({ doc, win = doc.defaultView, section, data = WALKTHROUGH_DATA, steps = STEPS, runMs = 1500, onLeave = () => {} }) {
  let root = null;
  let stage = null;
  let chat = null;
  let main = null;
  let view = null;
  let spot = null;
  let events = null;
  let observer = null;
  let timer = 0;
  let board = [];
  let move = 0;        // the next entry of MOVES
  let talk = '';       // how far the played Chat is
  let index = 0;       // the current step; -1 at the end card
  let pressed = false;
  let running = false;   // the played run has begun and not ended
  let ran = false;       // the played run is over
  let disposers = [];
  let storage = null;
  let past = [];         // how everything was when each step's button was pressed: Back returns to it

  const at = (key) => MOVES.findIndex((m) => m.board === key) < move;
  const w = { get stage() { return stage; }, get chat() { return chat; }, get talk() { return talk; }, at };

  function advanceBoard() {
    board = structuredClone(data.boards[MOVES[move].board]);
    move += 1;
  }

  const answer = (status, body) => ({ ok: status < 400, status, json: () => Promise.resolve(body) });
  async function fetchImpl(path, init = {}) {
    const method = (init.method || 'GET').toUpperCase();
    later();
    if (method === 'GET') {
      if (path === '/api/refinery') return answer(200, { features: structuredClone(board) });
      if (path === '/api/refinery/projects') return answer(200, { projects: structuredClone(data.projects) });
      if (path === '/api/workflows') return answer(200, { workflows: structuredClone(data.workflows) });
      if (path.startsWith('/api/refinery/features/1/tasks/T-1-1/run-text?')) return answer(200, structuredClone(data.runText));
    }
    const expected = MOVES[move];
    if (!expected || expected.path !== path || expected.method !== method) return answer(409, { error: REFUSED });
    advanceBoard();
    return answer(200, { features: structuredClone(board) });
  }

  // ---- the played Chat ----
  const cardCtx = () => ({ doc, events, postCard: (block, body) => postCard(block.wt, body), appendToComposer: discuss, focusComposer() {} });
  function disposeCards() {
    for (const dispose of disposers) dispose?.();
    disposers = [];
  }
  function says(text) {
    const msg = doc.createElement('div');
    msg.className = 'ask-msg ask-msg-user';
    const bubble = doc.createElement('div');
    bubble.className = 'ask-user-bubble';
    bubble.textContent = text;
    msg.appendChild(bubble);
    return msg;
  }
  const questionBlock = (answered) => ({ id: 'walkthrough-question', wt: 'question', state: answered ? 'answered' : 'proposed',
    card: { answer: 'text', question: data.question.question, ...(answered ? { answerText: answered } : {}), refinery: { suggested: data.question.suggested } } });
  function proposal(key, state) {
    const { written, ...card } = data.cards[key];
    return { id: `walkthrough-${key}`, wt: key, state, card: state === 'applied' ? { ...card, result: { ok: true, written } } : card };
  }
  function built(build, block) {
    const { el, dispose } = build(block, cardCtx());
    if (dispose) disposers.push(dispose);
    return el;
  }
  let said = '';   // the person's message of the door that is open
  let taken = false;   // its proposal is applied
  function drawChat(answered, applied) {
    disposeCards();
    taken = applied;
    if (!talk) { chat.replaceChildren(); return; }
    const parts = [says(said)];
    const last = applied ? 'applied' : 'proposed';
    if (INTERVIEW.includes(talk)) {
      parts.push(built(buildQuestionCard, questionBlock(answered)));
      if (talk !== 'question') parts.push(built(buildRefineryCard, proposal('interview', talk === 'revised' ? 'superseded' : 'proposed')));
      if (talk === 'discuss') parts.push(composer());
      if (talk === 'revised') parts.push(says(wish), built(buildRefineryCard, proposal('revised', last)));
    } else parts.push(built(buildRefineryCard, proposal(talk, last)));
    chat.replaceChildren(...parts);
  }
  let answerText = '';
  let wish = '';   // what the person says about the suggestion
  /** The box the person types in, as the real Chat has one: it is shown while a suggestion is talked over. */
  function composer() {
    const form = doc.createElement('form');
    form.className = 'rf-wt-composer';
    const box = doc.createElement('textarea');
    box.className = 'chat-q-input';
    box.setAttribute('aria-label', 'Message');
    box.rows = 3;
    box.value = wish;
    const send = doc.createElement('button');
    send.type = 'submit';
    send.className = 'btn btn-sm btn-primary';
    send.textContent = 'Send';
    form.append(box, send);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (talk !== 'discuss') return;
      talk = 'revised';
      drawChat(answerText, false);
      later();
    });
    return form;
  }
  /** "Discuss or change" of a card fills that box; what the person would type is filled in too. */
  function discuss(text) {
    if (talk !== 'interview') return;
    talk = 'discuss';
    wish = `${text} ${data.discuss}`;
    drawChat(answerText, false);
    later();
  }
  function door(o) {
    const next = DOOR_TALK[o && o.text];
    if (!next) return;
    talk = next;
    said = o.text;
    answerText = '';
    drawChat('', false);
    later();
  }
  async function postCard(key, body) {
    if (key === 'question' && talk === 'question' && typeof body.text === 'string') {
      talk = 'interview';
      answerText = body.text;
      drawChat(answerText, false);
    } else if (body.state === 'applied' && MOVES[move]?.card === key) {
      advanceBoard();
      drawChat(answerText, true);
      void view.changed();
    } else throw new Error(REFUSED);
    later();
    return {};
  }

  // ---- the light ----
  const lightable = (step) => () => {
    const el = step.find(w);
    return el && !el.disabled ? el : null;
  };
  function showChatFor(step) {
    const on = !!step?.chat;
    main.classList.toggle('has-chat', on);
    chat.hidden = !on;
  }
  /** Mark what the last press did: the page is redrawn at will, so this runs after every change of it. */
  let shows = [];
  function mark() {
    const now = new Set(shows.flatMap((sel) => [...main.querySelectorAll(sel)]));
    for (const el of main.querySelectorAll('.rf-wt-new')) if (!now.has(el)) el.classList.remove('rf-wt-new');
    for (const el of now) if (!el.classList.contains('rf-wt-new')) el.classList.add('rf-wt-new');
    return [...now];
  }
  function show(list) {
    shows = list;
    for (const el of mark().reverse()) el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });   // the first one last: it is the one to see
  }
  function light(i) {
    index = i;
    pressed = false;
    showChatFor(steps[i]);
    show(steps[i].shows);
    spot.retarget({ target: lightable(steps[i]), text: steps[i].line, side: steps[i].side, back: i > 0 });
  }
  function finish() {
    index = -1;
    pressed = false;
    showChatFor(null);
    const h = (tag, cls, text) => { const el = doc.createElement(tag); el.className = cls; if (text) el.textContent = text; return el; };
    const card = h('div', 'rf-wt-end');
    const open = h('button', 'btn btn-sm btn-primary', END.lit);
    open.type = 'button';
    open.addEventListener('click', () => leave());
    card.append(h('p', 'rf-wt-end-text', END.text), open);
    root.appendChild(card);
    show(END.shows);
    spot.retarget({ target: () => open, text: END.line, back: true });
  }
  /** The light moves on once the lit button was pressed, the page shows what the press did and the next button is there. */
  function check() {
    if (!root || index < 0 || !pressed || running || !steps[index].done(w)) return;
    if (steps[index].run && !ran) {
      running = true;
      show(RUN.shows);
      spot.retarget({ target: null, text: RUN.line, back: true });
      timer = win.setTimeout(() => {
        timer = 0;
        advanceBoard();
        running = false;
        ran = true;
        void view.changed();
        later();
      }, runMs);
      return;
    }
    if (index === steps.length - 1) { finish(); return; }
    if (lightable(steps[index + 1])()) light(index + 1);
  }
  let queued = false;
  function later() {
    if (queued) return;
    queued = true;
    win.setTimeout(() => { queued = false; check(); }, 0);
  }
  const onPressed = () => { if (index < 0) return; pressed = true; later(); };
  // A second press of the lit button while its first one is still being answered would be a request nobody expects.
  const onPress = (e) => {
    if (index < 0) return;
    if (pressed) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    past[index] = { view: view.state(), storage: storage.entries(), board, move, talk, said, answerText, wish, taken, ran };
  };

  function mountPage(entries, state) {
    view?.destroy();
    const fresh = doc.createElement('div');   // a new one each time: a late answer to the page before draws into nothing
    fresh.className = 'rf-wt-stage';
    if (stage) stage.replaceWith(fresh); else main.prepend(fresh);
    stage = fresh;
    storage = memoryStorage(entries);
    const page = mountRefineryView({ doc, host: stage, events, fetchImpl, openChat: door, storage, state, route: (p) => { void page.show(p); } });
    view = page;
    void view.show(state?.open ?? '');
  }
  /** One step back: what the last press did is undone, and its button is lit again. */
  function back() {
    const i = pressed ? index : (index < 0 ? steps.length : index) - 1;
    const was = past[i];
    if (!root || !was) return;
    if (timer) win.clearTimeout(timer);
    timer = 0;
    running = false;
    root.querySelector('.rf-wt-end')?.remove();
    ({ board, move, talk, said, answerText, wish, ran } = was);
    mountPage(was.storage, was.view);
    drawChat(talk === 'question' ? '' : answerText, was.taken);
    light(i);
  }

  function open() {
    if (root) return;
    root = doc.createElement('div');
    root.id = 'refinery-walkthrough';
    root.className = 'rf-wt';
    main = doc.createElement('div');
    main.className = 'rf-wt-main';
    chat = doc.createElement('aside');
    chat.className = 'rf-wt-chat';
    chat.setAttribute('aria-label', 'Chat');
    chat.hidden = true;
    main.append(chat);
    root.appendChild(main);
    root.addEventListener('click', onPress, true);
    section.appendChild(root);
    const host = section.querySelector('#refinery-host');
    if (host) host.hidden = true;
    board = structuredClone(data.boards.empty);
    move = 0;
    talk = '';
    said = '';
    answerText = '';
    wish = '';
    taken = false;
    past = [];
    shows = [];
    running = false;
    ran = false;
    index = 0;
    pressed = false;
    events = new win.EventTarget();
    stage = null;
    view = null;
    mountPage({ [DRAFTS_KEY]: JSON.stringify(FILLS) });
    spot = createGuideSpot({ mode: 'exclusive', exitLabel: 'Leave', onBack: back, target: lightable(steps[0]), text: steps[0].line, side: steps[0].side,
      doc, win, onTargetClick: onPressed, onDismiss: () => leave() });
    observer = new win.MutationObserver(() => { mark(); later(); });
    observer.observe(root, { subtree: true, childList: true, attributes: true });
  }

  function close() {
    if (!root) return;
    if (timer) win.clearTimeout(timer);
    timer = 0;
    observer.disconnect();
    spot.destroy();
    disposeCards();
    view.destroy();
    root.remove();
    root = null;
    const host = section.querySelector('#refinery-host');
    if (host) host.hidden = false;
  }
  function leave() {
    if (!root) return;
    close();
    onLeave();
  }

  return { open, close, step: () => index, fetchImpl, postCard };
}
