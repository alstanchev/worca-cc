# Refinery: the interview

**Branch:** `feat/refinery`. **Scope:** when a PO adds a need, Chat can interview them with question
cards and end with one proposal. Do not rebuild, rename or restructure the board or Chat's companion.

This file has two parts:

- **A. The branch today**: what exists, what is known to be broken, and what done means.
- **B. The work**: what is built, the decisions, the contracts, the order of work and the tests.

The code on the branch is the truth where this file and the code differ on a name, a line or a
signature. This file wins on behaviour.

---

## A. The branch today

### A.1 What exists

Refinery is a board for taking a feature from a need to agreed requirements and tasks, used by a PO
and a Developer on the same data, behind the Labs flag `refinery`. Worca's Chat is a companion on it:
it knows the open card, reads the board, checks a requirement and proposes changes as a
`refinery-change` card the person applies or dismisses.

| File | Holds |
|---|---|
| `src/shared/refinery/chat-texts.mjs` | `SUGGESTIONS`, `DOORS`, `DRAFT_TEXT`: the texts of Chat's suggestions and of the page's buttons into Chat. |
| `src/core/refinery/chat-prompt.mjs` | `REFINERY_RULES` and the card digest: the `[refinery]` block of a turn. |
| `src/core/refinery/mock-proposal.mjs` | The offline proposal for mock mode. |
| `src/core/ask/refinery-tools.mjs`, `refinery-deps.mjs` | `refineryToolFamily`: `list_refinery_features`, `get_refinery_feature`, `check_refinery_requirement`, `propose_refinery_changes`. |
| `src/core/ask/events.mjs` | `REFINERY_PROPOSAL_NAMES`, option `onRefineryProposal`. |
| `src/core/ask/turn.mjs` | `refineryCard` (the open card's number, from the turn's context), `_onRefineryProposal`. |
| `ui/routes/chat/thread-cards.mjs` | The card route: the `question` branch and the `refinery-change` branch. |
| `ui/public/refinery/view.mjs` | The page. `door(label, what)` makes a button into Chat; `createPanel()` is the new-need panel; `needTab(f)` the Need tab. |
| `src/core/engines/mock.mjs` | The mock engine's Refinery arm (`refineryDraft`, `refineryStep`, `refineryFrames`). |
| `test/refinery-*.test.mjs`, `test/ask-refinery-*.test.mjs`, `test/ask-api-refinery-card.test.mjs`, `test/ui-refinery-chat-card.test.mjs` | The tests of the board's Chat companion. |
| `docs/refinery.md` | The reference, with a "With Chat" section. |

What the interview reuses from Worca's Chat, unchanged:

- `src/core/ask/question-card.mjs` (pure): `validateQuestion(input)` →
  `{ ok, card: { type: 'question', answer, question, options?, placeholder? } }` or `{ ok: false, errors }`;
  `checkQuestionAnswer`, `questionEventPrompt` (the next turn's text; it starts
  `[worca event] question card`), the limits.
- The tool `ask_question` is served only when `deps.chatQuestions` is set, which `tool-deps.mjs` does
  only for a thread bound to a chat-channel conversation. A browser chat never has it.
- `events.mjs` fires `onQuestion` for `mcp__worca__ask_question`; `_onQuestion` in `turn.mjs` validates
  the input again and adds `{ kind: 'card', state: 'proposed', card }` unless the turn already holds an
  open question.
- The card route's `question` branch checks the answer, flips the card to `answered` and calls
  `startScopeEventTurn(id, { scope: null, text, notice, … })` in `ui/server.mjs`. That turn runs with
  the thread's stored context, which names no page.
- The browser's question card builder, `ui/public/chat/question-card.mjs`.
- `openChat({ text, quote })` opens the side chat and fills the composer. It does not send.

### A.2 How this plan fits the branch

1. **The Build column is being built separately** ("tasks into work"), on a branch off this one, and
   lands after or beside this work. It changes `chat-prompt.mjs`, `chat-texts.mjs`, `refinery-tools.mjs`,
   `view.mjs`, `mock.mjs` and `ui/server.mjs` too. Keep every edit in those files small and local: add
   lines next to their neighbours, do not reorder, reformat or rename what is there.
2. **`ui/server.mjs` is near its size cap.** The one change there is an edit in place (B.4). If a cap
   check fails anywhere, raise the cap the way the branch's earlier changes did
   (`tools/split-by-feature/size-caps.json` and `size-caps-raises.json`).
3. **No guide and no changelog entry.** `docs/refinery.md` gets a short "The interview" part in "With
   Chat".

### A.3 Known failures on the branch, not part of this work

Do not fix these, and do not count them against this change:

- `test/ui-how-it-works-copy.test.mjs`: "every sidebar area has a guide" fails, because the Refinery
  row has no guide.
- `test/ui-onboarding-shell.test.mjs` and `test/ui-topnav-shell.test.mjs`: the count of sidebar rows
  is pinned one lower than it is.
- `test/ui-chat-route.test.mjs` and `test/ui-design-route.test.mjs`: they pin Chat and Design as
  neighbours in the sidebar; Refinery sits between them.
- `test/ui-design-language.test.mjs`: the glyph rule, because the page's check rows use text
  characters as icons.

If another test fails before you change anything, list it in the final report as found, not caused.

### A.4 This machine

`node` here is 23.6.0. Every test file that imports `jsdom` crashes at import on it (`undici` needs
zlib zstd), whatever it tests. So:

- Write the jsdom tests this plan asks for, but they cannot be run here. Say so in the final report;
  do not call them passing.
- Prove the work with the tests that do not need jsdom, run by name with `node tools/test.mjs <file>…`,
  and with `npm run test:related`.

To try the page by hand without touching real data and without a model:

```
SB=$(mktemp -d); HOME=$SB WORCA_HOME=$SB PORT=4410 WORCA_MOCK=1 WORCA_FLAGS=refinery npm start
```

### A.5 Done means

1. The node-only tests of B.6 exist and pass, and the node-only tests already on the branch still pass.
2. `npm run test:related` shows no failure other than those of A.3 and the jsdom import crashes of A.4.
3. In mock mode, over HTTP against a throwaway server: "interview me" on a card in Need gives a
   question card; answering it with no page context in the request gives a `refinery-change` card for
   the same Refinery card; the board file is unchanged until that card is applied; with the flag off
   the question tool is not served.
4. The final report lists what was verified, how, and what could not be verified on this machine.

---

## B. The work

### B.1 What is being built

A PO knows the need, not the form. Instead of leaving them with an empty card, Chat asks.

**What the person sees.** They add a need and press "Add and interview", then send the message waiting
in the composer. Chat answers with one line and a question card. A question is either a pick (two to
six options, the last one "Something else") or a short text. They answer; Chat asks the next one.
After at most seven questions, or as soon as they type that it is enough, a `refinery-change` card
arrives with a sharper need, one business requirement and the stakeholder requirements, each with an
acceptance criterion. The reply says which answer each requirement came from and what was assumed.
They apply it, or dismiss it and say what to change.

**What is asked:** who has the need and who else it touches; what goes wrong today, and how often;
what somebody must be able to do once it is solved; how one can tell it works (a number, a limit, an
example to try); what is out of scope; deadlines, rules or systems it has to fit; how important it is.
A question the need or an earlier answer already settles is skipped.

**Out of scope:** an interview that starts by itself; interview answers stored anywhere but in the
chat; a counter that enforces the seven questions; an interview for the Developer's side; any change
to Worca's `ask_question` or to the question card in the browser.

### B.2 Decisions

All settled. If a question comes up, answer it from this table.

| # | Decision | Why |
|---|---|---|
| I1 | The person starts the interview with a button and sends the first message themselves. Typing "that is enough" at any point ends it with a proposal. | Nothing is sent to a model without the person's press. |
| I2 | The questions are Chat's existing question card, asked through a Refinery tool of its own, `ask_refinery_question`, a fifth member of `refineryToolFamily`. `ask_question` and `deps.chatQuestions` are not touched. | Worca serves `ask_question` only to chats bound to a chat channel. A Refinery tool leaves every other chat's tool list as it is and sits behind the same flag. |
| I3 | The interview keeps nothing outside the chat: the answers are chat messages and the result is a proposal the person applies. A question writes nothing to the board, and neither does an answer. | No second store. The board changes only on Apply, as today. |
| I4 | A question card remembers its Refinery card: the parent adds `refinery: { n }` to the card it mints. `n` is the tool input's `feature`, else the turn's `refineryCard`. Without either no card is made. The child's answer is never trusted for it. | The turn after an answered card does not carry the page context, so the card has to. |
| I5 | When an answered question card has `refinery.n` (a positive integer) and the flag is on, the card route starts the next turn with `view: 'refinery'` and `rfFeature: n` merged over the thread's context. No `rfMode` or `rfTab` is sent. | The `[refinery]` block and the tools' default card come from the turn's context. The person may be on another page by then; the interview stays on its card. |
| I6 | The cap of seven questions is a rule for the model, not a counter in code. One open question per turn stays enforced by the parent, as for `ask_question`. | A counter would need the thread's history in the tool process for a limit that costs little when missed. |
| I7 | The interview is for the PO's side: a card in Need or Stakeholder requirements. In later stages Chat may still ask a single question when it cannot go on without the answer. | That is where the form is empty and the person knows the answers. |
| I8 | The buttons fill the composer and send nothing. "Add and interview" appears wherever the new-need panel shows; "Interview me" on the Need tab only in PO mode, for a card in `need` or `stakeholder` with no live stakeholder requirement. Both only when the page was given `openChat`. | Same rule as the page's other buttons into Chat. |
| I9 | An answer costs one chat turn. `docs/refinery.md` says so. | The person should know before they start. |

### B.3 What Chat is told

In `REFINERY_RULES`, replace the line

```
- If the need is too thin to draft from, ask one question and wait.
```

with these lines, word for word, in this place:

```
- When the person asks to be interviewed, or the card has no stakeholder requirement and the need is
  too thin to draft from: interview. Ask one question per turn with ask_refinery_question, then stop
  and wait for the answer. Seven questions at most. Skip what the need or an earlier answer already
  says.
- Interview topics, in this order: who has the need and who else it touches; what goes wrong today
  and how often; what somebody must be able to do once it is solved; how one can tell it works (a
  number, a limit or an example to try); what is out of scope; deadlines, rules or systems it has to
  fit; how important it is.
- Ask a "choice" question when two to six answers cover it, and make the last option "Something
  else". After "Something else", ask the same thing as a "text" question. Ask "text" otherwise.
- After the last answer, or as soon as the person says it is enough, put everything in one
  propose_refinery_changes: the need rewritten if the answers changed it, one business requirement,
  and the stakeholder requirements with their acceptance criteria. Say which answer each requirement
  came from.
- Outside an interview, when you cannot go on without one fact, ask it with ask_refinery_question
  and wait.
```

Every other rule stays as it is. Tests that pin the rules are updated with it.

### B.4 Contracts

- **`src/core/ask/refinery-tools.mjs`**: a fifth def,
  `ask_refinery_question { feature?: integer, answer, question, options?: array, placeholder? }`
  (required: `answer`, `question`), described for the model as: ask the person ONE question about the
  Refinery card, shown as a card they answer with a click (`choice`: options, each
  `{ id, label, description? }`) or a short text (`text`); stop after calling it and wait for the
  answer. Handler: resolve `feature` as the other tools do (an unknown card and no card refuse with the
  same messages the other tools use); `r = deps.refinery.validateQuestion(input)`; not ok →
  `throw new AskToolError(r.errors.join('\n'))`; ok → `{ ok: true, card: { ...r.card, refinery: { n } } }`.
  The option limits are `validateQuestion`'s own; do not add a second set.
- **`src/core/ask/refinery-deps.mjs`**: `refinery.validateQuestion = validateQuestion` from
  `./question-card.mjs`.
- **`src/core/ask/events.mjs`**: `REFINERY_QUESTION_NAMES = new Set(['mcp__worca__ask_refinery_question'])`
  and an option `onRefineryQuestion`, fired the way `onQuestion` is; status label `Asking a question`.
- **`src/core/ask/turn.mjs`** `_onRefineryQuestion(input, text, isError)`: as `_onQuestion` (return on
  `isError`, on a result that is not `ok === true`, on an input `validateQuestion` refuses, and when
  the turn already holds a proposed question block), then `n = input.feature ?? this.refineryCard`;
  not a positive integer → return; add
  `{ kind: 'card', id: <new card id>, state: 'proposed', card: { ...r.card, refinery: { n } } }` and
  persist, the way `_onQuestion` does. Wired where `onRefineryProposal` is wired.
- **`ui/routes/chat/thread-cards.mjs`**, `question` branch: `const n = found.block.card.refinery?.n;`
  and `const ctx = Number.isSafeInteger(n) && n > 0 && flagEnabled('refinery') ? { view: 'refinery', rfFeature: n } : null;`
  passed as `ctx` to `startScopeEventTurn`. Nothing else in the branch changes: the answer check, the
  flip, the notice and the deferred-reply bookkeeping stay.
- **`ui/server.mjs`** `startScopeEventTurn(threadId, { …, ctx = null })`: the turn starts with
  `ctx ? { ...(t.context || {}), ...ctx } : (t.context || {})` as its context. Edited in place.
- **`ASK_SYSTEM_RULES` rule 1** and the served-tools fixtures gain the fifth name, where the four are.
- **The browser's question card builder** is not changed. A `question` card with an extra `refinery`
  field must draw and answer as any other; check that nothing validates the card's keys strictly.
- **`src/shared/refinery/chat-texts.mjs`**:
  `DOORS.interview = 'Interview me about this need, one question at a time, then propose the requirements.'`;
  `SUGGESTIONS.need.items` starts with `'Interview me about this need'`.
- **`ui/public/refinery/view.mjs`** (only with `openChat`):
  - `createPanel()`: a second button "Add and interview" beside "Add the need". It does what "Add the
    need" does and, once the new card is open, calls `openChat({ text: DOORS.interview })`. A failed
    add opens nothing.
  - `needTab(f)`: in PO mode, for a card in `need` or `stakeholder` with no live stakeholder
    requirement, a `door('Interview me', () => ({ text: DOORS.interview }))`.
- **`src/core/engines/mock.mjs`**: two arms, both before the draft arm and before the existing
  question-event arm (`qEvent`).
  1. `refinery && /\binterview\b/i.test(userText)` →
     `atool(MSG1, 'toolu_mock_rfq', 'mcp__worca__ask_refinery_question', MOCK_RF_QUESTION)`,
     `uresult('toolu_mock_rfq', JSON.stringify({ ok: true }))`, answer `[mock] One question first.`
     `MOCK_RF_QUESTION = { answer: 'choice', question: 'Who has this need?', options: [{ id: 'users', label: 'The people who use the product' }, { id: 'operators', label: 'The people who run the product' }, { id: 'other', label: 'Something else' }] }`.
  2. `refinery` and a user text that starts with `[worca event] question card` → the proposal frames
     the draft arm gives (or `[mock] ${refinery.firstStep}` when there is no proposal).
  The event turn's context names the card (I5), so the mock's `refinery` is filled as on a typed turn.
- **`docs/refinery.md`**, in "With Chat": "The interview": how to start it, what is asked, that an
  answer costs one chat turn, that nothing is written before Apply, and how to end it early.

### B.5 Order of work

Each step ends with its tests green.

1. The question tool: `refinery-tools.mjs`, `refinery-deps.mjs`, the tool-list fixtures and rule 1.
   Red first: the question-tool cases in `test/ask-refinery-tools.test.mjs`.
2. The card: `events.mjs`, `turn.mjs`. Red first: the question case in `test/ask-refinery-turn.test.mjs`.
3. The turn after an answer: `thread-cards.mjs`, `ui/server.mjs`. Red first: the answer case in
   `test/ask-api-refinery-card.test.mjs` (needs step 5's mock; write the test first, finish it there).
4. The rules and texts: `chat-prompt.mjs`, `chat-texts.mjs`, and the tests that pin them.
5. Mock: `mock.mjs`. The interview case in `test/ask-api-refinery-card.test.mjs` goes green.
6. The page: `view.mjs`, with the jsdom cases in `test/refinery-view.test.mjs` (written, not run here).
7. `docs/refinery.md`, size caps, `npm run test:related`, the mock walk of A.5 item 3.

### B.6 Tests

Without a DOM:

- `test/ask-refinery-tools.test.mjs`: a valid pick and a valid text return `{ ok: true, card }` with
  `refinery.n`; each `validateQuestion` refusal reaches the model as the tool error; the card defaults
  to the open card; the exact tool list now has five names and still no gate, reopen or remove tool.
- `test/ask-refinery-turn.test.mjs`: a question call → one `question` card with `refinery.n` from the
  input, else from `refineryCard`; neither → no card; a second question in the same turn adds nothing;
  `isError` → no card.
- `test/ask-api-refinery-card.test.mjs` (mock mode): "interview me" with the context of a sample card
  in Need → a question card; `POST` the answer `{ choice: 'users' }` with no context → 200, the card
  is `answered`, a turn starts and a `refinery-change` card for the same Refinery card appears; the
  board file is unchanged throughout. Twin: a question card without `refinery` starts its turn with
  the chat's context only.
- `test/ask-mcp-stdio.test.mjs`: the flag-on list has the five tools; the flag-off list has none.
- `test/refinery-chat-prompt.test.mjs`: the pinned rules include the interview lines.
- `test/ui-ask-side-suggest.test.mjs`: the Need tab's first suggestion.

With a DOM (jsdom; written, not run on this machine):

- `test/refinery-view.test.mjs`: "Add and interview" adds the need, opens the card and calls
  `openChat` with the interview text; a failed add does not call it; "Interview me" shows on the Need
  tab only in PO mode with no stakeholder requirement; neither button without `openChat`.

### B.7 What must stay true

1. A question and its answer write nothing to the board.
2. An answered interview question stays on its Refinery card: the turn after the answer has the card
   in its context whatever page the person is on by then.
3. A question card without `refinery` behaves exactly as today.
4. With the flag off, `ask_refinery_question` is not served and an answered card starts its turn with
   the chat's context only.
5. `ask_question`, `deps.chatQuestions` and every non-Refinery chat's tool list are unchanged.
6. Chat still cannot pass a gate, reopen a level or remove anything.

### B.8 Risks

| Risk | Answer |
|---|---|
| The person moves to another card during an interview | The question card carries its own card number (I4) and the next turn runs on that card (I5); its proposal names that card. |
| A real model asks more than seven questions, or several in one turn | One open question per turn is enforced by the parent; the cap is a rule (I6). Typing "that is enough" ends it. |
| An answer is free text that reaches the next turn's prompt | Worca's own event text quotes it (`questionEventPrompt`); the rules grant no write path without Apply. |
| The Refinery card was removed between question and answer | The turn's block has no card to digest; Chat says so. No write path is involved. |
