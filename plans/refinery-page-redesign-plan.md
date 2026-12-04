# Refinery: the page, redrawn

**Branch:** `feat/refinery`. **Scope:** the Refinery page gets a new layout and look. The board of
columns becomes a list of features; the opened card stops being a side panel with tabs and becomes one
page with every level on it. The data, the API, the checks, the gates and Chat's behaviour stay as they are.

This file has two parts:

- **A. The branch today**: what exists and what the design is.
- **B. The work**: what is built, the decisions, the order of work and the tests.

The code on the branch is the truth where this file and the code differ on a name, a line or a
signature. This file wins on behaviour and on what the page looks like.

---

## A. The branch today

### A.1 What exists

| File | Holds |
|---|---|
| `ui/public/refinery/view.mjs` | The whole page: `mountRefineryView`, the board (`card`, `board`), the opened card (`panel`, `foot`), the tabs (`needTab`, `levelsTab`, `planTab`, `tracesTab`, `documentsTab`), the forms, the unsaved-typing store (`remember`), the doors into Chat (`door`), and `context()` for Chat. |
| `ui/public/refinery/refinery.css` | The page's CSS, tokens only. |
| `ui/public/refinery/chat-card.mjs` | The `refinery-change` card in the side chat (Apply, Dismiss, Ask again). |
| `src/shared/refinery/model.mjs`, `checks.mjs`, `progress.mjs`, `documents.mjs`, `proposal.mjs`, `chat-texts.mjs` | Stages, levels, gates, the checks (`checkRequirement`, `checkGate`, `vagueWords`, `summarize`), task progress, the documents, proposals (`previewProposal`), the words the page and Chat share. |
| `src/core/refinery/store.mjs` | The data. A feature has `requirements`, `tasks` and `events` (`at`, `who`, `what`). |
| `ui/routes/refinery/*.mjs` | The API. |
| `test/refinery-view.test.mjs`, `test/refinery-view-state.test.mjs`, `test/ui-refinery-chat-card.test.mjs` | The page's tests. |
| `docs/refinery.md` | The reference. |

### A.2 The design

`plans/refinery-page-design/` holds the design as 21 screens that open in a browser
(`Board.dc.html` first; `README.md` there lists them). Each file is a template plus a class with
sample data, so the markup, the sizes and the words can be read straight from the file.

The screens this plan builds, and the ones it only borrows the look from:

| Screen | Use |
|---|---|
| `Board.dc.html` | The list of features. **Build.** |
| `Main.dc.html`, `Developer.dc.html`, `Structure.dc.html` | The feature page: header, levels, rows, the open row, the chain, the gaps. **Build.** |
| `Plan.dc.html`, `Build.dc.html`, `BuildStates.dc.html` | The tasks section. **Build the left side.** |
| `Edit.dc.html` | Editing a row in place, with check chips that follow the typing. **Build.** |
| `Reopen.dc.html` | The reopened line, "Version n" and "Suspect" on a row. **Build the left side.** |
| `Documents.dc.html`, `History.dc.html` | The two views beside the requirements. **Build.** |
| `Proposed.dc.html` | Rows of a waiting proposal shown in the list before Apply. **Build (step 9).** |
| `Dark.dc.html`, `Phone.dc.html` | What the page looks like in dark mode and in a narrow window. **Check against.** |
| `NewNeed.dc.html`, `Ready.dc.html`, `Verify.dc.html`, `VerifyByHand.dc.html`, `Validate.dc.html`, `Done.dc.html`, `Progress.dc.html` | **Look only.** What they add in behaviour is not in this plan (B.3). |

In every screen the right-hand column stands for Worca's side chat. It is not built here: the side
chat exists and stays as it is.

### A.3 Known red tests

The full suite on this branch has failures that plain `dev` does not have. Some are guards this page
never met: glyph marks (`✓`, `✗`) where Worca asks for icons, checkboxes, the label "Ask Chat", and
pinned lists of sidebar rows, flags and CSS parts. Step 1 lists them. This plan fixes the ones the
page's own markup causes (B.2, D12) and leaves the rest alone.

---

## B. The work

### B.1 What is built

1. **The list of features** replaces the columns. Three groups: "Your turn", "With the developer"
   (in Developer mode: "With the PO"), "Done". A row: the number, the title with the stage's name
   under it, a nine-step track, and the chips the card has today. Clicking a row opens the feature.
2. **The feature page** replaces the side panel and its tabs. It takes the place of the list while a
   feature is open. From top to bottom: the stage line with the mode switch; a line with a link back
   to the list, the number, and links to Documents and History; the title and the need; the gate;
   then one section per level, and the tasks.
3. **A row** shows its id, its statement, what it traces to, one dot per check and a status chip. It
   opens in place: the statement large with vague words marked, the checks as chips, "Accepted when"
   or "Passes when", the chain, the facts, and the doors into Chat.
4. **Editing** happens in the open row, with the check chips following the typing.
5. **The tasks section** shows the project line, "Run the tasks in order", and task rows that open
   to the description, the chain, the facts, the runs and the actions.
6. **Gaps**: a short list above the levels of every requirement with nothing below it or nothing above it.
7. **Documents** and **History** are views of the feature, reached from the line above the title.
8. **Proposed rows**: while a proposal for the open feature waits in the side chat, its changes show
   in the list as "Proposed" rows.

### B.2 Decisions

Every decision is settled. Where the design's sample data shows something the data does not have,
the data wins and the element is left out.

| # | Question | Decision |
|---|---|---|
| D1 | Columns or list? | List. `board()` and `card()` go. The groups come from `stageOf(f.stage).turn` against the mode: equal is "Your turn", the other mode is "With the developer" / "With the PO", no turn is "Done" for stage `done` and "Your turn" is never shown for it. Within a group, by number, newest first. An empty group is not drawn. No features at all: the intro text and "New need". |
| D2 | What does a list row show? | `#n`; the title; under it the stage's label; a track of nine steps, filled up to the feature's stage; then the chips `card()` shows today except "Your turn" (the group says it) and the STR / SWR / Tasks counts (dropped). The whole row is one button; `aria-current` is not used any more. |
| D3 | Where is "New need"? | In the list's header, as today (disabled outside PO mode with the same title). It opens the existing form (`createPanel`) in place above the groups, as a card, with the same fields and the buttons "Add the need" and "Add and interview". "Reset sample" stays beside it, quiet. |
| D4 | Side panel or page? | Page. `#refinery/<n>` draws the feature page in place of the list. `route('')` goes back. The "Close" button goes; the back link is `Requirements` with the `chevron` icon turned to point left, in the line above the title. |
| D5 | Tabs? | None for Need, Stakeholder, Software, Plan and Traces. Documents and History are two views (`s.view`: `'list'`, `'documents'`, `'history'`), switched by the links in the line above the title; the current one is shown in ink, weight 600, not underlined. |
| D6 | Which levels are drawn? | In order: Business, Stakeholder, System, Software, Tasks. A level is drawn when it has a row that is not dropped, or when the mode may edit it at this stage (`editableLevels`). Tasks are drawn from stage `plan` on, and before that as one quiet line when the mode is Developer ("Tasks are written once the software requirements are agreed."). In PO mode, before the stakeholder requirements are agreed, Software is one quiet locked line: "Opens once these are agreed." |
| D7 | What says a level is read only? | A note beside the level's name, in `--ink-2`: "read only: these belong to the Developer" / "the PO", or "agreed · read only" with the reopen form under the level when `reopenTarget` gives a target (the existing form and its words). |
| D8 | The need | The title is the page's `h1`, the need the paragraph under it. When the mode may edit the business level, a quiet "Edit" button beside the title opens the existing need form in place of the two. |
| D9 | The gate | In the header, right: a summary line and the gate's button, primary, disabled while `checkGate` has open checks. Under the header, while it is closed, a "What is missing" disclosure with the open checks (the list `foot()` builds today) and the door "Ask in Chat what is missing". The summary is `<passing> of <n> pass · <k> to fix` for the levels the gate checks, or the gate's own first open check when no requirement fails. After the last gate there is no button; stage `done` shows the chip "Accepted". |
| D10 | A row's status chip | One chip, 18px high. Suspect: amber "Suspect". Agreed, verified, validated: slate, the status with a capital. Draft and failing: amber "`<k>` to fix". Draft and passing: green "Passes", or "Changed" when it was agreed before. A version above 1 is a second, grey chip "Version `<n>`", before the status chip. "Unsaved" stays, amber, before both. |
| D11 | The dots | One 6px dot per row of `checkRequirement`: filled `--green` when it passes, a ring in `--amber` when it fails, a ring in `--line-2` for a check a person makes (`byPerson`). `aria-hidden`; the chip carries the meaning. |
| D12 | The checks in the open row | Chips, not a list with glyphs: the icon `check` or `x` from `icons.mjs`, the check's label, and for a failing one its detail in regular weight. Failing: `--amber-bg` / `--amber-ink-strong`. Passing and by-person: `--field` / `--ink-2`; a by-person chip shows its detail too. No `✓`, `✗` or `·` characters remain in the page. |
| D13 | Vague words | In the open row's statement, each word `vagueWords(statement)` returns is wrapped in a `mark` with `--amber-bg` and `--amber-ink-strong`, radius `--r-xs`. Only in the read view; never inside a field. |
| D14 | The chain | In every open requirement and task, under "Chain": the ancestors from the top, the row itself as "This requirement" / "This task" in weight 600, then its children, each indented 16px per step behind an elbow drawn in CSS (an 8px box with a 1px `--ink-3` border on its left and bottom; no new icon). An ancestor or child is a button that opens that row and scrolls it into view. A level-skipping parent is drawn as it is. Where nothing is below a requirement that is not at the last level, an amber chip "Nothing derives"; where nothing is above one that is not at the first level, "Derives from nothing"; for a software requirement with no task from stage `plan` on, "No task". The parents and children come from `derivesFrom` and the tasks' `satisfies`, as `tracesTab` reads them today. `tracesTab` goes. |
| D15 | What a row traces to | A short text before the dots, `--ink-2`, tabular numbers: for a requirement with children their ids joined by " · "; with none, at a level that needs children, "Nothing derives"; for a software requirement from stage `plan` on, its task ids or "No task"; for a task, "for `<ids>`". Empty when the level needs nothing. |
| D16 | Gaps | Above the levels, a section "Gaps" with one row per requirement that D14 marks, each a button that opens the row: id, statement, an amber chip with the same words. Drawn only when there is a gap and the mode may edit a level at this stage. |
| D17 | Read view or form? | A row the mode may edit opens in the read view with an "Edit" button; "Edit" shows the existing form in the same place, and "Cancel" returns. A row with unsaved typing opens in the form. A row the mode may not edit has no "Edit". |
| D18 | The form | The same fields, names and writes as today. Order: Statement; the check chips (they follow the typing, as `live` does today); "Accepted when" (stakeholder) or "Verification method" and "Passes when" (system, software); then a `details` "More fields" with Type, Stakeholder priority, Owner, Source, Rationale, Risk, Difficulty and "Derives from". Then Save (primary), Cancel, "Still holds" (when suspect), Remove (when never agreed), "Discard changes", "Fix this in Chat", and the unsaved note. The notes on suspect and on the next version stay. |
| D19 | "Derives from" | Not checkboxes: one toggle button per possible parent (`aria-pressed`, the parent's id, the statement as `title`), pressed in ink. The form still submits `derivesFrom` as the list of pressed ids; `snapshot()` and `remember()` learn the toggle so unsaved typing keeps working. |
| D20 | Adding a requirement | Under an editable level: a quiet full-width row "Add a `<level>`" with the `plus` icon, which creates the requirement and opens it in the form, as today. On an empty level, beside it, the doors "Draft in Chat" and "Interview me" under today's conditions. |
| D21 | Door labels | Worca's naming rule: "Ask in Chat" (the card), "Fix this in Chat", "Ask in Chat what is missing", "Draft in Chat", "Interview me", "Add and interview". What each fills the composer with does not change. |
| D22 | A task row | Id; the title with one line under it (`runLine` or the state in words, as today); the size as a grey chip; the state chip from `taskStateLabel` with today's tones, plus peach (`--peach-bg`, `--peach-ink-strong`) for a task that is being built, red (`--red-bg`, `--red-ink-strong`) for failed or stopped, and green for done. "Waiting for you" and "Suspect" stay as extra amber chips. |
| D23 | An open task | Description; Chain (the software requirements it satisfies, then "This task"); facts in a grid: Size, Owner, Workflow, Branch (the branch in `--mono`); the earlier runs as "Attempts", newest last, each with its line and its link to the run; then the actions it has today, as buttons of the same names, and the start, done-by-hand and project forms in place as today. Editing a task's title, description, size and what it satisfies uses the same Edit pattern as D17. |
| D24 | Project and "Run the tasks in order" | At the top of the Tasks section: the project line as today; the switch at the right of the section's head, with `autoLine` beside it. |
| D25 | Reopened | The line "Reopened by … : …" stays, under the header, in `--amber-ink-strong`. |
| D26 | Documents | A view, not a tab: a switch between the kinds in `OUTLINES`, a "Copy as Markdown" button (it copies `renderDocument`'s text and reads "Copied" until the kind changes), and the document as one card. The text is drawn as today; `documents.mjs` is not changed. |
| D27 | History | A view: the feature's `events`, newest first, grouped by day, each a row with the time, `what` and `who`. No filter. No events: "Nothing has happened yet." |
| D28 | What Chat is told | `context()` keeps its five keys. `rfTab` is no tab any more; it is: `'documents'` in the Documents and History views; else from the open row (`business`, `stakeholder` → `'stakeholder'`; `system`, `software` → `'software'`; a task → `'plan'`); else, with no open row, `'need'` for a feature with no stakeholder requirement in PO mode, `'stakeholder'` in PO mode otherwise, `'plan'` in Developer mode from stage `plan` on, `'software'` in Developer mode before it. `'traces'` is not sent any more. `TAB_LABELS` and Chat's modules are not changed. |
| D29 | Proposed rows | `chat-card.mjs` tells the page which proposal waits: when it draws or updates a `refinery-change` card it dispatches `refinery:proposal` on `document` with `{ feature, cardId, state, changes }` (`changes` as the card lists them; `state` `'waiting'`, `'applied'` or `'dismissed'`). The page keeps the newest waiting one for the open feature and draws it: a changed requirement shows the proposed statement with the saved one struck through under it; an added requirement or task is a row at the end of its level with the id the card shows or "New"; a removal is not drawn. Such a row has the chip "Proposed" in `--blue-bg` / `--blue-ink-strong`, the row tint `--blue-wash`, no dots for an added row, and cannot be opened for editing. It goes when the card is applied or dismissed, when the feature closes, and when the board changes under it. Nothing is written by this; Apply stays in the side chat. A proposal the side chat has not drawn in this page load is not shown. |
| D30 | Tokens | CSS uses Worca's tokens only (B.4). No hex, no shadow at rest, no pill shapes. Dark mode follows from the tokens; `Dark.dc.html` is what it should look like. |
| D31 | Narrow window | No fixed widths. Below 720px of page width a row's statement takes its own line under the id, dots and chip (`Phone.dc.html`), the header's two sides stack, and the facts grid falls to one column. The tab bar of `Phone.dc.html` is not built: the side chat is Worca's. |
| D32 | Size of files | `view.mjs` is split so no file of the page passes the repository's size guard and each part can be tested: the list, the feature page (header, gate, views), the rows and the form, the tasks section, the shared pieces (`h`, drafts). `mountRefineryView` stays the one entry point with the same `deps` and the same returned object. |
| D33 | Keeping the place | `holdPlace()` keeps working: a repaint keeps the scroll position, the focus and the caret, and which `details` are open. |

### B.3 Not in this plan

These are in the design and need more than a page change. They are left exactly as they are today:

- Recording verification and acceptance (`Verify.dc.html`, `VerifyByHand.dc.html`, `Validate.dc.html`);
  the note "Verification and acceptance are not part of Refinery yet." stays.
- A question at Ready before the pick-up (`Ready.dc.html`).
- A run's question, and the decision on a paused or failed task, answered in the side chat
  (`Build.dc.html`, `BuildStates.dc.html`, right column). They stay on the run's page.
- The run's steps unfolded inside a task ("Open the run"). The link to the run's page stays.
- Folding levels on an accepted feature (`Done.dc.html`), the sample switch of `Progress.dc.html`,
  and the tab bar of `Phone.dc.html`.
- Anything in Chat's prompt, tools, suggestions or the question card.

### B.4 The design's colours as tokens

The design files use literal values. On the page they are these tokens:

| Design | Token | Design | Token |
|---|---|---|---|
| `#F1F1EF` | `--bg` | `#FFFFFF` as a surface | `--panel` |
| `#F6F6F4` | `--field` | `#FBFBF9` | `--canvas-2` |
| `#19191B` | `--ink` | white on ink | `--on-ink` |
| `#5C5C63` | `--ink-2` | `#9A9AA1` | `--ink-3` |
| `#ECECEA` | `--line` | `#E3E3E0` | `--line-2` |
| `#EBEBE8` | `--hover` | `#D6D6D2` | `--radio-ring` |
| `#E2F3DF` / `#2C7535` | `--green-bg` / `--green-ink-strong` | `#5BAE5B` | `--green` |
| `#FCE8C8` / `#8E550B` | `--amber-bg` / `--amber-ink-strong` | `#E6962A` | `--amber` |
| `#DEEFF7` / `#2B6A8C` | `--blue-bg` / `--blue-ink-strong` | `#F3F9FC` | `--blue-wash` |
| `#E8ECF0` / `#4A5661` | `--slate-bg` / `--slate-ink-strong` | `#FCEEDA` / `#925A12` | `--peach-bg` / `--peach-ink-strong` |
| `#FBE3E0` / `#B23F33` | `--red-bg` / `--red-ink-strong` | radius 4 / 6 / 8 | `--r-xs` / `--r-ctrl` / `--r-card` |

Type: 22px weight 700 for the title, 18px weight 500 for the open row's statement, 13px body, 12px
meta, 11px chips, through the `--fs-*` and `--lh-*` tokens the page uses today (add no new token).
Ids are in the body font with tabular numbers, not in `--mono`; only a branch is in `--mono`.
Measures to keep: a chip is 18px high with 6px side padding and weight 500; a row is at least 40px
(52px with a second line); the list and the feature page sit in one column of at most 880px,
centred, with 24px around; sections are 16px apart, a section's name 4px above its card; a card is
`--panel` with a 1px `--line` border and `--r-card`, its rows divided by 1px `--line`.

### B.5 Order of work

Each step ends with the page's tests green.

1. **Read and list.** Run the suite once; write down the tests that are red before any change, in
   three groups: caused by the page's markup (to fix here), other Refinery guards, and red on `dev`
   too. Read `Board.dc.html`, `Main.dc.html`, `Developer.dc.html` and `Build.dc.html` in full.
2. **Split `view.mjs`** (D32) with no change in what is drawn. The tests stay green as they are.
3. **The list** (D1–D3) and the page shell: the route, the views, the back link (D4, D5).
4. **The header**: stage line, mode switch, title and need, the gate and "What is missing" (D8, D9, D25).
5. **Levels and rows**: sections, notes, the row, dots, chips (D6, D7, D10, D11, D15), then the open
   row's read view with check chips, marked words, facts and doors (D12, D13, D17, D21).
6. **The chain and the gaps** (D14, D16); remove the Traces tab.
7. **The form** (D18–D20), with unsaved typing and the stale note working as before.
8. **The tasks section** (D22–D24).
9. **Documents and History** (D26, D27), **what Chat is told** (D28), **proposed rows** (D29).
10. **CSS pass**: tokens only, the narrow layout (D30, D31), `holdPlace` (D33). Then `docs/refinery.md`:
    rewrite its first section and every place that names a column, a tab or an old door label.
11. **Final checks** (B.7).

### B.6 Tests

- `test/refinery-view.test.mjs` and `test/refinery-view-state.test.mjs` are rewritten to the new
  structure. Every behaviour they cover today keeps a test: the mode switch and its storage, opening
  and closing a feature by route, editing and saving a requirement, unsaved typing kept across a
  repaint and a reload, the stale-fields note, discard, the gate enabled and disabled, reopen, the
  start form and its preview, done by hand and undo, "Run the tasks in order", the doors and what
  they put into the composer, `context()`.
- New tests: the three groups of the list in both modes; the track; which levels are drawn per mode
  and stage (D6); each status chip of D10; the dots of D11; the check chips and that no glyph
  character is in the page's text (D12); marked vague words (D13); the chain for a requirement with
  two children, with a level-skipping parent, with nothing below, with nothing above (D14); the gaps
  section (D16); read view against form (D17); the "Derives from" toggles submit the same list as
  the checkboxes did and survive as unsaved typing (D19); the task row's chips per state (D22);
  Documents copy and History order (D26, D27); every case of `rfTab` (D28); proposed rows drawn,
  removed on apply and on dismiss, and not editable (D29).
- `test/ui-refinery-chat-card.test.mjs`: the event of D29 is dispatched with each state.
- The guard tests of step 1's first group are green.

### B.7 Final checks

1. The Refinery tests and the guards of step 1's first group are green; no test that was green
   before is red.
2. Start Worca in mock mode in a separate home (`HOME` and `WORCA_HOME` set to a temporary folder,
   `PORT=4400 WORCA_MOCK=1 WORCA_FLAGS=refinery npm start`), load the sample board, and with the
   repository's headless Chrome tooling (`tools/verify-*-cdp.mjs` are the pattern) take a picture of:
   the list in both modes; a feature in PO mode with a failing row open; the same in Developer mode
   with the chain of a requirement with children; a feature in Build with a task open; Documents;
   History; the feature page at 390px width; the feature page in dark mode.
3. Put each picture beside the design screen it comes from and list in the final report every
   difference that is left, with the reason.
4. Say in the final report what was verified, how, and what was not.
