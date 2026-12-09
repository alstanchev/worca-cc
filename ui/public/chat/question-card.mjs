// ui/public/chat/question-card.mjs — freeform chat D5: the `question` card (ask_question). A choice question uses the
// chat ask-card grammar (chat/question.mjs); a text question shows a one-field answer form. Both answer on the existing
// card route: { choice } | { text }.
import { registerChatCard } from './extensions.mjs';
import { buildChatQuestion, buildChatReceipt } from './question.mjs';

export const QUESTION_TYPE = 'question';

export function buildQuestionCard(block, ctx) {
  const doc = ctx.doc;
  const card = (block && block.card) || {};
  const rf = card.refinery && typeof card.refinery === 'object' ? card.refinery : null;   // an interview's question: its extras
  if (block.state === 'answered') {
    if (card.deferred) return { el: buildChatReceipt(doc, `Passed to the developer as ${card.deferred}`), dispose: () => {} };
    const picked = card.answer === 'choice' ? ((card.options || []).find((o) => o.id === card.choice) || {}).label || card.choice : card.answerText;
    return { el: buildChatReceipt(doc, `Answered: ${picked || ''}`), dispose: () => {} };
  }
  if (block.state !== 'proposed') return { el: buildChatReceipt(doc, 'Not answered'), dispose: () => {} };
  const focus = () => { if (typeof ctx.focusComposer === 'function') ctx.focusComposer(); };
  /** "Ask the developer": posts { defer: true }; `lock(true|false)` disables and restores the Answer button. */
  const askDeveloper = (lock, show) => {
    const btn = doc.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-quiet'; btn.textContent = 'Ask the developer';
    btn.addEventListener('click', async () => {
      const restore = lock(true);
      btn.disabled = true;
      try { await ctx.postCard(block, { defer: true }); focus(); }
      catch (err) { show((err && err.message) || 'Could not pass the question on.'); btn.disabled = false; restore(); }
    });
    return btn;
  };
  if (card.answer === 'choice') {
    const suggested = rf && rf.suggested;
    const { el, destroy } = buildChatQuestion(doc, {
      id: `chat-q-${block.id}`, heading: 'Your turn',
      questions: [{ id: 'q', text: card.question || '', ...(rf && rf.why ? { why: rf.why } : {}),
        options: (card.options || []).map((o) => {
          const opt = { value: o.id, label: o.label, sub: o.description || '' };
          if (suggested && o.id === suggested) { const chip = doc.createElement('span'); chip.className = 'chat-q-suggested'; chip.textContent = 'Suggested'; opt.chip = chip; }
          return opt;
        }) }],
      submitLabel: () => 'Answer',
      onSubmit: async (picks) => { await ctx.postCard(block, { choice: picks.get('q') }); focus(); },
    });
    if (rf && rf.defer) {
      const go = el.querySelector('[data-qpanel-submit]');
      const err = el.querySelector('.chat-rc-q-err');
      const lock = (on) => { const was = go.disabled; const set = on || was; go.disabled = set; return () => { if (go.disabled === set) go.disabled = was; }; };
      el.querySelector('.qpanel-foot')?.appendChild(askDeveloper(lock, (m) => { if (err) { err.textContent = m; err.hidden = false; } }));
    }
    return { el, dispose: destroy };
  }
  const el = doc.createElement('form');
  el.className = 'chat-rc-q chat-q chat-q-text';
  const head = doc.createElement('h3'); head.className = 'chat-rc-q-head'; head.textContent = card.question || '';
  if (rf && rf.why) { const why = doc.createElement('span'); why.className = 'qwhy'; why.textContent = rf.why; head.appendChild(why); }
  const input = doc.createElement('textarea'); input.className = 'chat-q-input'; input.maxLength = 2000; input.rows = 3;
  if (rf && rf.suggested) input.value = rf.suggested;
  input.placeholder = card.placeholder || 'Your answer'; input.setAttribute('aria-label', card.question || 'Answer');
  const line = doc.createElement('div'); line.className = 'chat-q-err'; line.setAttribute('role', 'status');
  const btn = doc.createElement('button'); btn.type = 'submit'; btn.className = 'btn'; btn.textContent = 'Answer';
  el.append(head);
  if (rf && rf.suggested) { const note = doc.createElement('p'); note.className = 'chat-q-note'; note.textContent = 'Suggested answer. Change it or send it.'; el.appendChild(note); }
  el.append(input, line, btn);
  if (rf && rf.defer) {
    const lock = (on) => { const was = btn.disabled; const set = on || was; btn.disabled = set; return () => { if (btn.disabled === set) btn.disabled = was; }; };
    el.appendChild(askDeveloper(lock, (m) => { line.textContent = m; }));
  }
  const onSubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) { line.textContent = 'Type an answer first.'; return; }
    btn.disabled = true;
    try { await ctx.postCard(block, { text }); }
    catch (err) { line.textContent = (err && err.message) || 'Could not send the answer.'; btn.disabled = false; }
  };
  el.addEventListener('submit', onSubmit);
  return { el, dispose: () => el.removeEventListener('submit', onSubmit) };
}

export function registerQuestionCard() { registerChatCard(QUESTION_TYPE, buildQuestionCard); }
