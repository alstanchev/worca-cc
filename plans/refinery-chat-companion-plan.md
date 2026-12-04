# Refinery: Chat as a companion

**Branch:** `feat/refinery`. **Scope:** make Worca's Chat a companion on the Refinery board that is
already on this branch. Do not rebuild, rename or restructure the board.

This file has four parts:

- **A. The branch today**: what exists, what is known to be broken, and how this plan is adapted to it.
- **B. Reference**: how the board works (sections 3 and 4). The code on the branch is the truth where
  the two differ.
- **C. The work**: sections 12 to 19.
- **Appendix A**: the word lists and patterns the checks use.

---

## A. The branch today

### A.1 What exists

Refinery is a board for taking a feature from a need to agreed requirements and tasks, used by a PO
and a Developer on the same data. It is behind the Labs flag `refinery` and works end to end:

| File | Holds |
|---|---|
| `src/shared/refinery/model.mjs` | Levels, stages, gates, `editableLevels`, `tasksEditable`, `reopenTarget`, `stageBefore`. |
| `src/shared/refinery/checks.mjs` | `checkRequirement`, `checkSet`, `checkPlan`, `checkGate`, `summarize`, `vagueWords`, `WORD_LISTS`. |
| `src/shared/refinery/documents.mjs` | `OUTLINES`, `renderDocument`. |
| `src/core/refinery/store.mjs` | The JSON store (`<worca home>/refinery.json`): `listFeatures`, `createFeature`, `updateFeature`, `addRequirement`, `updateRequirement`, `removeRequirement`, `saveTask`, `passGate`, `reopen`, `resetSample`. |
| `src/core/refinery/seed.mjs` | `seedFeatures()`: the sample board, cards #5 to #15. |
| `ui/routes/refinery/board.mjs`, `index.mjs` | The routes under `/api/refinery`. |
| `ui/public/refinery/view.mjs`, `refinery.css`, `refinery.html` | The page: `mountRefineryView({ doc, host, route, fetchImpl, storage })`. |

The page is wired in `ui/public/app.js` (search for `refinery`), `ui/public/shell/sidebar.html`,
`ui/public/topnav.mjs`, `ui/public/parts.json`, `ui/routes/index.mjs` and
`src/shared/flags/registry.mjs`.

### A.2 How this plan is adapted to the branch

Where section C says something that does not fit the branch, these lines win.

1. **Reading must not write.** `read()` in `store.mjs` writes the sample board to disk when the file
   is missing. Chat's tools run in a child process and must be read-only. Change `read()` so a missing
   file yields the sample board in memory and nothing is written until the first change.
2. **The view builds its own head** inside `host`; there is no separate tools host. Add `context()`
   and the `openChat` dependency to the existing module and leave its structure alone.
3. **No tests exist for the board.** Do not backfill them. Create `test/refinery-view.test.mjs` with
   only the cases section 18 lists for this work. The other test files of section 18 are new.
4. **`docs/refinery.md` does not exist.** Create it with a five-line description of the page and the
   "With Chat" section. Leave the flag's registry entry as it is.
5. **Tasks:** the store already edits a task by id (`saveTask`). `edit_task` in a proposal uses the
   same rules. The page needs no task-editing UI for this work.
6. **The sample board** for the mock proposal test is `seedFeatures()`.
7. **Text glyphs:** the page's check rows use text characters as icons. Leave them. Everything new
   (the chat card, the doors) uses `ui/public/icons.mjs` and no text glyph.
8. Section numbers 12 to 19 and the order-of-work step numbers are kept as written.

### A.3 Known failures on the branch, not part of this work

Do not fix these, and do not count them against this change:

- `test/ui-how-it-works-copy.test.mjs`: "every sidebar area has a guide" fails, because the Refinery
  row has no guide.
- `test/ui-onboarding-shell.test.mjs` and `test/ui-topnav-shell.test.mjs`: the count of sidebar rows
  is pinned at 14 and is 15.
- `test/ui-chat-route.test.mjs` and `test/ui-design-route.test.mjs`: they pin Chat and Design as
  neighbours in the sidebar; Refinery sits between them.
- `test/ui-design-language.test.mjs`: the glyph rule, because of item 7 above.

### A.4 This machine

`node` here is 23.6.0. Every test file that imports `jsdom` crashes at import on it (`undici` needs
zlib zstd), whatever it tests. So:

- Write the jsdom tests this plan asks for, but they cannot be run here. Say so in the final report;
  do not call them passing.
- Prove the work with the tests that do not need jsdom (the proposal, store, tools, turn, API, prompt
  and mock tests), run by name with `node tools/test.mjs <file>…`, and with `npm run test:related`.
- A crash at import of a jsdom test file is not a failure of this change.

To try the page by hand without touching real data:

```
SB=$(mktemp -d); HOME=$SB WORCA_HOME=$SB PORT=4410 WORCA_MOCK=1 WORCA_FLAGS=refinery npm start
```

### A.5 Done means

1. The node-only test files of section 18 exist and pass.
2. `npm run test:related` shows no failure other than those of A.3 and the jsdom import crashes of A.4.
3. In mock mode, over HTTP against a throwaway server: a chat turn on a Refinery card that asks for a
   draft produces a `refinery-change` card; applying it changes the Refinery card; a stale card is
   refused with 409; with the flag off the tools are not listed and the routes refuse.
4. The final report lists what could not be verified on this machine.

---

# B. Reference: how the board works

## 3. Vocabulary and data

### 3.1 Modes

`po` (label "PO") and `dev` (label "Developer").

### 3.2 Levels

| key | label | id prefix | owner mode | document |
|---|---|---|---|---|
| `business` | Business requirement | `BR` | po | BRS |
| `stakeholder` | Stakeholder requirement | `STR` | po | StRS |
| `system` | System requirement | `SYR` | dev | SyRS |
| `software` | Software requirement | `SWR` | dev | SRS |

Parent levels (what a requirement of a level may derive from):
`business: []`, `stakeholder: [business]`, `system: [stakeholder]`, `software: [stakeholder, system]`.
The system level is optional: a software requirement may derive straight from a stakeholder
requirement.

### 3.3 Stages (the board's columns, left to right)

| key | label | whose turn |
|---|---|---|
| `need` | Need | po |
| `stakeholder` | Stakeholder requirements | po |
| `ready` | Ready for development | dev |
| `software` | Software requirements | dev |
| `plan` | Plan | dev |
| `build` | Build | dev |
| `verify` | Verify | dev |
| `validate` | Validate | po |
| `done` | Done | nobody |

### 3.4 Other lists

- Requirement types: `Functional`, `Performance`, `Interface`, `Usability`, `Quality`,
  `Human factors`, `Process`, `Design constraint`.
- Grades (priority, risk, difficulty): `High`, `Medium`, `Low`.
- Verification methods: `Inspection`, `Analysis`, `Demonstration`, `Test`.
- Requirement statuses: `draft`, `agreed`, `verified`, `validated`, `dropped`.
- Task sizes: `S`, `M`, `L`.

### 3.5 Shapes

```
Feature {
  n: number                 // unique, from the store's counter; shown as #n
  title: string
  need: string
  stage: stage key
  poOwner: string           // who added the need
  devOwner: string          // set at pick up; '' before
  seq: { business, stakeholder, system, software, task }   // last used sequence per kind
  requirements: Requirement[]
  tasks: Task[]
  events: { at: ISO string, who: string, what: string }[]  // append-only
  reopened?: { from: stage key, to: stage key, who: string, why: string, at: ISO string }
}

Requirement {
  id: string                // `${prefix}-${feature.n}-${seq}`, e.g. STR-12-3; never reused
  level: level key
  statement: string
  type: one of the types    // default 'Functional'
  version: number           // starts at 1
  owner: string
  source: string
  priority: grade           // default 'Medium'
  rationale: string
  risk: grade | ''
  difficulty: grade | ''
  acceptance: string        // stakeholder level: the acceptance criterion
  method: method | ''       // dev levels
  criterion: string         // dev levels: "passes when"
  status: status            // starts 'draft'
  derivesFrom: string[]     // ids of parents
  dependsOn: string[]       // ids of other requirements
  suspect?: true            // present only while suspect
  agreedVersion?: number    // set the first time it is agreed; present means "was agreed at least once"
}

Task {
  id: string                // `T-${feature.n}-${seq}`
  title: string
  description: string
  size: 'S' | 'M' | 'L'     // default 'M'
  satisfies: string[]       // ids of software requirements
  suspect?: true
}
```

Store file: `{ "version": 1, "next": <next feature number, starting at 1>, "features": Feature[] }`.
A missing or unreadable file reads as an empty board with `next: 1`.

---

## 4. Rules

### 4.1 What can be edited when

`editableLevels(mode, stage)`:

- `po` while the stage is `need` or `stakeholder` → `business`, `stakeholder`.
- `dev` while the stage is `software` → `system`, `software`.
- otherwise nothing.

The title and the need text follow the PO rule above. Tasks are editable by `dev` while the stage is
`plan`.

Adding the first requirement to a card in `need` moves it to `stakeholder`.

### 4.2 Checks on one requirement

`checkRequirement(r, siblings)` returns rows `{ key, label, ok, detail, byPerson }`, in this order.
`siblings` are all the feature's requirements. "dev level" means system or software.

| key | label | passes when | detail when it fails |
|---|---|---|---|
| `necessary` | Necessary | rationale is not blank **and** (source is not blank **or** it derives from something) | "Give the rationale." / "Name the source, or the requirement it derives from." |
| `unambiguous` | Unambiguous | the statement contains none of the vague words (Appendix A) | each hit as `"word" (kind)`, comma-separated |
| `complete` | Complete | the statement is not blank; contains "shall"; has text before and after the first "shall"; holds no placeholder; and, when the type is Performance, holds a number with a unit | the first that fails: "Write the statement." / "Say what it shall do: use \"shall\"." / "Name the subject before \"shall\"." / "Name the action after \"shall\"." / "A placeholder is left in the statement." / "A performance requirement needs a number and a unit." |
| `singular` | Singular | exactly one "shall" **and** no second action joined on (Appendix A) | "More than one \"shall\": split it." / "Two actions are joined: split it." |
| `feasible` | Feasible | *dev levels only:* difficulty and risk are both set | "Set the difficulty and the risk." |
| `verifiable` | Verifiable | *stakeholder:* acceptance is not blank. *dev levels:* method and criterion are both set. *business:* no such row | "Say how it will be accepted." / "Pick a verification method." / "Say what passing looks like." |
| `correct` | Correct | it derives from at least one requirement, and every id it derives from is a live (not dropped) requirement of one of its parent levels. The row exists for dev levels always, and for the stakeholder level only when the feature has at least one live business requirement. No row for the business level | "Link the requirement it derives from." / "Not found or dropped: <ids>." |
| `conforming` | Conforming | the id matches `^(BR\|STR\|SYR\|SWR)-\d+-\d+$` and type, owner and priority are set | "Fill in: <fields>." / "The id does not fit the pattern." |
| `appropriate` | Appropriate | always `ok: true`, `byPerson: true` | "Judged by a person; Refinery has no rule for it." |

`failing(rows)` = rows that are not ok and not `byPerson`.

### 4.3 Checks on a set and on a plan

`checkSet(feature, levels)` where `levels` is the PO pair or the developer pair. "Mine" = the
feature's live requirements at those levels; "main" = `software` for the developer pair, otherwise
`stakeholder`.

| key | label | passes when |
|---|---|---|
| `present` | At least one <main level label, lower case> | one exists |
| `each` | Every requirement passes its checks | no requirement in "mine" has a failing row; detail lists the ids to fix |
| `complete` | Complete: every stakeholder requirement is derived | *developer pair only:* every live stakeholder requirement has a live system or software requirement deriving from it; detail lists the orphans |
| `suspect` | Every suspect requirement is confirmed | none in "mine" is suspect; detail "Its parent changed; confirm or edit: <ids>." |
| `consistent` | Consistent: ids are unique and dependencies exist | ids in "mine" are unique and every `dependsOn` id exists in the feature |

`checkPlan(feature)`:

| key | label | passes when |
|---|---|---|
| `tasks` | At least one task | one exists |
| `covered` | Every software requirement has a task | every live software requirement is in some task's `satisfies` |
| `traced` | Every task satisfies a requirement | no task has an empty `satisfies` |
| `suspect` | Every suspect task is confirmed | no task is suspect; detail "Its requirement changed; confirm or replace: <ids>." |

`summarize(feature)` for the card: counts per level, `toFix` (draft requirements with a failing row),
`suspect` (suspect requirements plus suspect tasks), `tasks`.

### 4.4 Gates

| key | label | mode | offered in stage | lands in | checks |
|---|---|---|---|---|---|
| `agree-stakeholder` | Agree stakeholder requirements | po | need, stakeholder | ready | `checkSet` on business + stakeholder |
| `pick-up` | Pick up | dev | ready | software | none |
| `agree-software` | Agree software requirements | dev | software | plan | `checkSet` on system + software |
| `create-tasks` | Create tasks | dev | plan | build | `checkPlan` |

Passing a gate:

1. Wrong mode → refuse (403). Wrong stage → refuse (409). A failing check → refuse (422) and return
   the failing rows.
2. The two "agree" gates set every `draft` requirement of that mode's levels to `agreed` and set its
   `agreedVersion` to its current version.
3. `pick-up` sets `devOwner` to the person acting.
4. The stage becomes `landing(feature, gate.to)` (4.6). If the card has a `reopened` mark and the new
   stage is not before `reopened.from`, remove the mark.
5. Append an event with the gate's label.

### 4.5 Reopening, versions and suspect marking

**Reopen.** `reopenTarget(mode, stage)`:

- `po`, stage is `ready` or later, and not `done` → `stakeholder`.
- `dev`, stage is `plan` or later, and not `done` → `software`.
- otherwise null (nothing to reopen). A done card is never reopened: a change to an accepted feature
  is a new need.

Reopening needs a non-blank reason. It sets
`reopened = { from, to, who, why, at }` and moves the card to `to`. `from` is the card's stage before
the move, except when the card already carries a `reopened` mark whose `from` is later than the
current stage: then that later `from` is kept. Nothing is deleted. Append the event
"Reopened from <stage label>: <reason>".

**Saving a requirement** (the level must be editable, 4.1):

- If no field changed, do nothing: no event, no version change.
- If it changed and the requirement was `draft`: store it, clear `suspect`, event "<id> changed".
- If it changed and the requirement was not `draft`: store it, clear `suspect`, set `agreedVersion` to
  the old version if it is not set yet, raise `version` by one, set status `draft`, **mark what traces
  directly to it suspect**, event "<id> changed: version <n>".

**Marking suspect** for a changed requirement `r`: every other live requirement whose `derivesFrom`
includes `r.id`, and every task whose `satisfies` includes `r.id`, gets `suspect: true`. Nothing
further down is touched.

**Confirming** ("Still holds"): on a suspect requirement (its level must be editable) or a suspect
task (tasks must be editable), remove `suspect` and append "<id> confirmed: still holds". Confirming
changes no version and marks nothing.

**Adding** a requirement to a reopened level marks nothing. It simply has nothing below it yet, so the
next level's gate stays closed until something derives from it or a task satisfies it.

**Removing** a requirement: allowed only if it was never agreed (`status` is `draft` and
`agreedVersion` is not set). Otherwise refuse (409) with "An agreed requirement cannot be removed."
Removing also takes its id out of every other requirement's `derivesFrom`.

### 4.6 Where a card lands after a gate

`landing(feature, to)`:

- No `reopened` mark → `to`.
- Otherwise walk forward from `to` towards `reopened.from` and stop at the first stage that cannot be
  left yet:
  - at `ready`: stop if there is no `devOwner`; else go to `software`;
  - at `software`: stop if any dev-level requirement is `draft` or `agree-software`'s checks have a
    failing row; else go to `plan`;
  - at `plan`: stop if `create-tasks`'s checks have a failing row; else go to `build`;
  - at `build` or later: jump to `reopened.from`.

Examples: a card reopened from Build where the PO changed nothing returns straight to Build. One where
the PO edited a stakeholder requirement stops in Software requirements, because the derived software
requirements are suspect. One where the PO added a stakeholder requirement stops there too, because
nothing derives from it.

### 4.7 Documents

`renderDocument(kind, feature)` in `src/shared/refinery/documents.mjs` returns Markdown for `kind` in
`StRS`, `SRS`. This work does not change it.

---

# C. The work: Chat as a companion

## 12. What is being built

Somebody filling in a card needs help at every step: what to write where, why a check fails, what the
software requirements for these stakeholder requirements should be, which tasks cover them, and what
is still missing. This work puts that help in **Worca's own Chat**, open beside the board.

With the side chat open on Refinery, Chat:

1. **Knows where the person is:** the open card, its stage, the open tab and row, and the mode.
2. **Reads the card:** every requirement and task, which checks fail, what the gate still needs, and
   where the traces have gaps.
3. **Explains:** what a step asks for, and why a check fails, with a rewrite that passes.
4. **Drafts:** business and stakeholder requirements from the need, software requirements from the
   stakeholder requirements, tasks from the software requirements, and rewrites of existing rows.
   Every draft goes through the same checks as the card before the person sees it.
5. **Writes only on acceptance:** a draft arrives as a card in the chat. Apply writes it into the
   Refinery card; Dismiss drops it.
6. **Points out gaps:** a parent nothing derives from, a software requirement with no task, and things
   the need or a business requirement promises that no stakeholder requirement covers.

Chat never passes a gate, never reopens a level and never removes anything. Agreeing stays with the
person.

### Out of scope

- A chat built into the card panel. The companion is the shared side chat.
- Accepting part of a proposal. A proposal is applied whole or dismissed; rows are edited in the card
  afterwards.
- Chat removing requirements or tasks, passing gates, reopening.
- Sending unsaved typing to Chat by itself (see D17).

## 13. Decisions

| # | Decision | Why |
|---|---|---|
| D12 | The companion is Worca's shared side chat, extended with page context, a tool family and one card kind. No second chat engine. | One chat everywhere; it works on every engine Chat supports, with Chat's own cost limits and history. |
| D13 | Chat proposes; a person applies. Nothing reaches a Refinery card without the Apply button. | The rule Chat already follows: "Nothing changes until you apply a card." |
| D14 | A proposal that fails a check is refused back to the model with the failing rows, and never becomes a card. | The person should only ever review drafts that pass. The model fixes its own wording. |
| D15 | Apply is all or nothing and is validated again against the card as it is at that moment. An edit whose "before" no longer matches is refused. | The card may have changed since the proposal was made. |
| D16 | Chat's Refinery tools, context and card are behind the same `refinery` flag. | One switch for the feature. |
| D17 | Unsaved typing is not sent with the page context. A button on the form quotes it into the composer, where the person sees it before sending. | The context header is small and validated; free text goes through the composer, in plain sight. |
| D18 | A proposal is applied in the mode that owns each change's level, whatever mode the page shows. The card says which. | The mode is a view. What matters is that the level is open at the card's stage. |
| D19 | Applying a proposal starts no follow-up chat turn. | A follow-up turn costs money and adds nothing: the Refinery card already shows the result. |

## 14. Page context

### 14.1 What the page reports

The view gains `context()`, returning ids only:

```
{ rfFeature: number | null, rfTab: 'need'|'stakeholder'|'software'|'plan'|'traces'|'documents' | null,
  rfRow: string | null,          // the open requirement or task id
  rfMode: 'po' | 'dev' }
```

`app.js` `getPageContext()` gains a `refinery` branch that adds these keys to `view: 'refinery'`.

### 14.2 Where it has to be registered

Follow how `tmScope` (Team metrics) travels end to end and mirror each place:

| Place | Addition |
|---|---|
| `src/core/ask/prompt.mjs` `CONTEXT_KEYS` | Validators: `rfFeature` a positive integer; `rfTab` one of the six; `rfRow` matches `^(BR\|STR\|SYR\|SWR\|T)-\d+-\d+$`; `rfMode` `po` or `dev`. |
| `ui/server.mjs` `resolveAskContext` | Look the card up in the store; keep its title and stage for the header. An unknown number is dropped, not an error. |
| `src/core/ask/prompt.mjs` `buildContextHeader` | One line: `Refinery card #16 "Cabinets software" · stage Plan · tab Software · row SWR-16-3 · mode Developer`. Without an open card: `Refinery board · mode PO`. |
| `src/shared/ask-where.mjs` `WHERE_PAGES` | `refinery: page('Refinery', <the sidebar row's icon>)`. |
| `src/core/ask/contexts.mjs` `PAGE_LABELS` | `refinery`. |
| `ui/public/ask-side-suggest.mjs` | Suggestions (14.3). |

### 14.3 Suggestions in the empty side chat

Chosen by `rfTab` (and by whether a card is open). A suggestion only fills the composer.

| Where | Heading | Items |
|---|---|---|
| Board, no card open | Ask about this board | "What should I work on next?" · "Which cards are stuck, and why?" |
| Need tab | Ask about this need | "Help me sharpen this need" · "What would the stakeholder requirements be?" |
| Stakeholder tab | Ask about these requirements | "Draft the stakeholder requirements from the need" · "What is missing here?" · "Fix the requirements that fail" |
| Software tab | Ask about these requirements | "Derive the software requirements" · "What is missing here?" · "Fix the requirements that fail" |
| Plan tab | Ask about this plan | "Draft the tasks" · "Is every requirement covered?" |
| Traces, Documents | Ask about this card | "Where are the gaps in this card?" |

### 14.4 The card digest in the prompt

When the context names a card and the flag is on, the turn prompt gains a `[refinery]` block, built on
the server by `refineryPromptBlock(feature, ctx)` in `src/core/refinery/chat-prompt.mjs` and added
where the Design and Workflows blocks are added. It holds:

1. The rules of 16.
2. A digest of the card: number, title, stage, whose turn, the need, each requirement as
   `id · level · status · vN · statement` with its failing check labels, each task as
   `id · size · title · satisfies`, the open gate checks, the trace gaps, and the reopened reason.

The digest is capped at 6,000 characters. Over the cap it keeps the header, the counts and the failing
rows and ends with "Call get_refinery_feature for the rest."

## 15. Tools, proposals and the card

### 15.1 Files

| File | What it holds |
|---|---|
| `src/shared/refinery/proposal.mjs` (new) | Pure: `normalizeProposal`, `validateProposal(feature, proposal)`, `previewProposal`. Imports only the shared refinery modules. |
| `src/core/refinery/store.mjs` | New export `applyProposal(n, proposal, { who })`: validates and writes every change in one write of the file. |
| `src/core/refinery/chat-prompt.mjs` (new) | `refineryPromptBlock`, the digest. |
| `src/core/refinery/mock-proposal.mjs` (new) | `mockRefineryProposal(feature)` (18). |
| `src/core/ask/refinery-tools.mjs` (new) | The tool family: definitions and handlers. Pure; everything comes through `deps`. |
| `src/core/ask/refinery-deps.mjs` (new) | `defaultRefineryDeps()`: binds the store readers and the validator, and returns no tools while the flag is off. |
| `src/core/ask/mcp-stdio.mjs` | Spread `defaultRefineryDeps()` into `createAskToolServer`, beside the other families. |
| `src/core/ask/events.mjs` | A name set for `propose_refinery_changes` and an `onRefineryProposal` hook, like the environment proposal's. |
| `src/core/ask/turn.mjs` | `_onRefineryProposal`: validate again in the parent, then add the card block. |
| `ui/routes/chat/thread-cards.mjs` | A branch for the `refinery-change` card (15.5). |
| `ui/public/refinery/chat-card.mjs` (new) | The card's builder. |
| `ui/public/app.js` | Register the builder with `registerChatCard('refinery-change', …)` before the panel is created; hand the view `openChat`. |
| `ui/public/chat/moments.mjs` | Put `refinery-change` in the list its test asks for. |
| `docs/refinery.md`, `docs/chat.md` | A "With Chat" section and a pointer to it. |

The environment proposal is the pattern to copy throughout: `src/core/ask/security-tools.mjs`,
`security-deps.mjs`, `env-proposal.mjs`, the `ENV_PROPOSAL_NAMES` set in `events.mjs`,
`_onEnvProposal` in `turn.mjs`, the `environment` branch in `thread-cards.mjs`, and
`ui/public/chat/environment-card.mjs`. Search for the places that list card types by hand
(`ui/server.mjs`, `src/core/ask/prompt.mjs`, `src/core/ask/store.mjs`) and add the new type where the
neighbouring proposal cards are listed.

### 15.2 The tools

All four are listed only while the `refinery` flag is on. `feature` defaults to the card in the page
context.

| Tool | Input | Returns |
|---|---|---|
| `list_refinery_features` | none | For each card: number, title, stage, whose turn, counts per level, tasks, `toFix`, `suspect`, reopened or not. |
| `get_refinery_feature` | `feature?` | The whole card; per requirement its failing check rows; the gate offered now, its mode and its open checks; the trace gaps (stakeholder requirements nothing derives from, software requirements no task satisfies); which levels each mode may edit now; the reopened mark. |
| `check_refinery_requirement` | `feature?`, `level`, the requirement fields | The check rows of 4.2 for that text in that card, as if it were added. Writes nothing. For explaining and trying a rewrite. |
| `propose_refinery_changes` | A proposal (15.3) | `{ ok: true, card }` when it validates; otherwise a tool error whose text lists every problem, one per line. |

### 15.3 A proposal

```
Proposal { feature: number, summary: string (at most 200 characters), changes: Change[] (1 to 20) }

Change =
  { op: 'add_requirement', ref?: string, level, statement, type?, priority?, source?, rationale?,
    risk?, difficulty?, acceptance?, method?, criterion?, derivesFrom?: string[] }
| { op: 'edit_requirement', id, set: { any of the fields above except level } }
| { op: 'add_task', ref?: string, title, description?, size?, satisfies: string[] }
| { op: 'edit_task', id, set: { title?, description?, size?, satisfies? } }
| { op: 'edit_need', set: { title?, need? } }
```

`ref` is a short local name ("a", "br1"). A later change in the same proposal may name it in
`derivesFrom` or `satisfies`, so one proposal can add a business requirement and the stakeholder
requirements that derive from it. On apply every ref is replaced by the id the store gave.

`validateProposal(feature, proposal)` returns `{ ok, errors: string[], changes, warnings: string[] }`.
It applies the changes to a copy of the card, in order, and refuses when:

1. the card does not exist or is done;
2. a change's target is not open at the card's stage for the mode that owns it (section 4.1). The error says
   what a person has to do first, for example "The stakeholder requirements are agreed. The PO has to
   reopen them before they can change.";
3. an id or a ref is unknown, a ref is used twice, or a field has the wrong type or is too long;
4. an added or edited requirement has a failing row in `checkRequirement` on the changed copy. The
   error names the row: `STR (new, "a"): Unambiguous: "easy" (subjective)`;
5. an added or edited task has no title, or satisfies nothing, or names something that is not a live
   software requirement;
6. an edit sets nothing, or sets every field to what it already is.

`changes` is the normalized list with, for every add, the id it would get, and for every edit, a
`before` with the current value of each field it sets. `warnings` are things the person should know
and are shown on the card: "STR-16-2 is agreed: this makes it version 2, and SWR-16-4, SWR-16-5 become
suspect."

### 15.4 The card in the chat

Stored on the reply as `{ kind: 'card', id, state: 'proposed', card: { type: 'refinery-change',
feature, featureTitle, stage, summary, changes, warnings } }`.

It shows:

- A heading: `Refinery · #16 Cabinets software`, a link to `#refinery/16`.
- The summary line.
- "Applies as PO" or "Applies as Developer" (both when the proposal has both).
- One row per change. An add shows the id it will get, the level or "Task", the statement or title,
  and under it the fields that matter (acceptance criterion; method and passes when; derives from;
  size and satisfies). An edit shows the id and, per field, the old text struck through and the new
  text.
- The warnings.
- Buttons: **Apply** (primary) and **Dismiss**.
- After Apply: the ids written, "Added STR-16-4, STR-16-5.", and the link. After a refusal: the
  reasons and "Ask again" (which fills the composer with "The card changed. Please propose that
  again."). After Dismiss: "Dismissed."

The card follows the same look and level rules as the other proposal cards and is shown at every UI
level.

### 15.5 Applying

`POST /api/ask/threads/:id/cards/:cardId` with `state: 'applied'`, in the new branch:

1. Refuse when the flag is off.
2. `applyProposal(n, proposal, { who })`. It runs `validateProposal` against the card as it is now,
   and additionally refuses an edit whose `before` differs from the current value ("STR-16-2 changed
   since this was proposed."). On refusal the answer is 409 with the reasons; the card stays
   `proposed` and shows them.
3. On success every change is written in one write, by the rules of part B: an add takes the next id;
   a changed agreed requirement becomes a new version in draft and marks its direct children and tasks
   suspect; the first requirement on a card in Need moves it to Stakeholder requirements. The owner of
   an added requirement is the person applying. Each change appends an event ending in
   "(proposed in Chat)".
4. Flip the card to `applied` with the written ids as its result, and broadcast `refinery-changed`.
   Start no follow-up turn.

`state: 'dismissed'` flips the card and writes nothing.

## 16. What Chat is told

The `[refinery]` block opens with these rules, word for word:

```
You are helping someone fill in a Refinery card. Refinery takes a feature from a need to agreed
requirements and tasks. The PO owns business and stakeholder requirements; the Developer owns system
and software requirements and tasks.

- Read before you write: call get_refinery_feature unless the card digest below is complete.
- Put drafts in the card with propose_refinery_changes. Never write a list of requirements in the
  reply and ask the person to copy it. Say in one or two lines what you proposed and why.
- One requirement per statement, with exactly one "shall": "<subject> shall <action>". Name the
  subject. A stakeholder requirement's subject is a person or role, or the product as they see it.
  A software requirement's subject is a part of the software.
- Never use: it, they, them, these, those; easy, simple, fast, quick, efficient, flexible, robust,
  intuitive, user friendly; some, many, few, several, often, usually, typically, approximately;
  best, most, optimal; etc, and so on; if possible, as appropriate, where possible; "shall not".
  Repeat the noun instead of a pronoun. Give a number and a unit instead of an adjective.
- Every requirement needs a rationale. A stakeholder requirement needs an acceptance criterion a
  person can try. A software requirement needs a difficulty, a risk, a verification method and what
  passing looks like, and derives from the stakeholder requirement it serves.
- A Performance requirement states a number with a unit.
- Tasks are in build order. Each satisfies at least one software requirement, and every software
  requirement is satisfied by a task. Give each task a one-line description.
- If the proposal is refused, fix exactly the rows it names and propose again. Do not show the
  person a draft that failed.
- State the assumptions you made (numbers, limits, what you left out) in the reply.
- Say what is missing: a parent nothing derives from, a software requirement with no task, and
  anything the need or a business requirement promises that no requirement below it covers.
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
- You cannot agree, pick up, create tasks, reopen or remove. When a level is agreed and has to
  change, tell the person to reopen it. When the checks pass, tell them which button is theirs.
- You cannot start work, mark a task done or press Work is done. Tell the person which button is
  theirs.
- Never say something was added or changed. It is proposed until the person presses Apply.
```

If Chat's system prompt keeps a list of every tool it serves (a test checks it), add the four tools
there in the same style as their neighbours.

## 17. Doors from the page into Chat

The view takes one more dependency, `openChat({ text, quote })`, which opens the side chat and fills
the composer without sending.

| Where | Control | Fills the composer with |
|---|---|---|
| The card panel's head | "Ask Chat" (quiet button) | nothing; it opens the chat on this card |
| An open requirement form with a failing check | "Ask Chat to fix this" | text "Why do these checks fail, and how should this requirement read?"; quote: the statement as typed and the failing check lines |
| The gate foot while a check is open | "Ask Chat what is missing" | "What is still missing before this card can move on?" |
| A level with no requirements, when it is editable | "Draft with Chat" beside the Add button | the matching suggestion of 14.3 |
| The Plan tab with no tasks, when tasks are editable | "Draft with Chat" | "Draft the tasks" |

These controls are hidden when Chat is not available on the install. Unsaved typing reaches Chat only
through the quote of the second row.

## 18. Offline mode and tests

**Mock mode.** With `WORCA_MOCK=1` no model runs. Add a scenario to the mock chat engine
(`src/core/engines/mock.mjs`) for a turn whose context view is `refinery` with a card and whose text
contains "draft", "derive", "tasks" or "fix": it answers with a `propose_refinery_changes` call whose
proposal is `mockRefineryProposal(feature)`, and the parent makes the card from it as in a real turn.
`mockRefineryProposal` is deterministic and always validates:

- stage need or stakeholder: a business requirement if the card has none, and two stakeholder
  requirements deriving from the card's first business requirement, built from the card's title;
- stage software: one software requirement for every stakeholder requirement nothing derives from;
- stage plan: one task for every software requirement no task satisfies;
- anything else: no proposal; the reply says what the person has to do first.

**Tests to write.**

- `test/refinery-proposal.test.mjs`: every refusal of 15.3 with its message; refs resolve; an edit of
  an agreed requirement produces the version warning; `changes` carries ids and `before`.
- `test/refinery-store-proposal.test.mjs`: `applyProposal` writes all or nothing; a stale `before` is
  refused; version and suspect rules hold; events are written; a card in Need moves on.
- `test/ask-refinery-tools.test.mjs` (pattern: `test/ask-security-tools.test.mjs`): the four tools
  with fake deps; nothing is listed with the flag off; the propose tool's error text lists the failing
  rows.
- `test/ask-refinery-turn.test.mjs` (pattern: `test/ask-chat-actions-turn.test.mjs`): a fake model
  stream that calls the propose tool yields one `refinery-change` card; an invalid one yields a
  notice and no card.
- `test/ask-api-refinery-card.test.mjs` (pattern: `test/ask-api-env-cards.test.mjs`): seed a card,
  apply it over HTTP, the Refinery card changes and `refinery-changed` is broadcast; a stale card
  answers 409 and stays proposed; dismiss writes nothing; flag off refuses.
- `test/ui-refinery-chat-card.test.mjs` (jsdom): the builder shows adds, edits with before and after,
  warnings, both buttons, and each end state.
- `test/refinery-chat-prompt.test.mjs`: the digest names failing rows and gaps and respects the cap.
- `test/refinery-mock-proposal.test.mjs`: the mock proposal validates at each stage on the sample
  board.
- Extend `test/refinery-view.test.mjs`: `context()` follows the open card, tab, row and mode; each
  door of 17 calls `openChat` with the right text and quote; the doors are absent without `openChat`.
- Extend the page-context tests the same way their neighbours are written: `test/ask-where.test.mjs`,
  `test/ask-contexts.test.mjs`, `test/ui-ask-page-chips.test.mjs`, `test/ui-ask-side-suggest.test.mjs`
  and the `validateClientContext` cases in `test/ask-prompt.test.mjs`.

**Existing tests that pin lists this part adds to:** `test/chat-moments.test.mjs` (every card type is
classified), the tool list check in `test/ask-prompt.test.mjs`, and the import and write-verb rules in
`test/ask-tools.test.mjs`.

## 19. Order of work and acceptance

Each step ends green.

12. `proposal.mjs` and `applyProposal`, with their two test files.
13. The tool family and its deps; wire it into the tool server.
14. The propose hook in `events.mjs` and `turn.mjs`; the card type in the hand-written lists.
15. The card builder, its registration, and the apply branch in `thread-cards.mjs`.
16. Page context end to end, the suggestions, and the `[refinery]` block with the rules.
17. The doors from the page (17).
18. The mock scenario, the docs, and the pinned tests. Then the full suite.

**Walk-through** (mock mode, flag on, a card in Need with a title and a need):

1. Open the card and press "Ask Chat". The side chat opens; its page chip says Refinery; the
   suggestions are the Need tab's.
2. On the Stakeholder tab press "Draft with Chat" and send. A card appears in the chat listing a
   business requirement and stakeholder requirements, "Applies as PO", Apply and Dismiss.
3. Apply. The Refinery card moves to Stakeholder requirements and shows the new rows as Passes,
   without a reload. The chat card says what was added and links to the card.
4. Type a vague statement into a requirement and press "Ask Chat to fix this". The composer holds the
   question and quotes the typed text and the failing checks. Nothing was sent or saved.
5. Ask for another draft on the Stakeholder tab and leave its card unapplied. Press Agree stakeholder
   requirements, then Apply the waiting card: it is refused, because the level is agreed now, says
   the PO has to reopen it, and stays proposed.
   Then switch to Developer and pick up. "Draft with Chat" on the Software tab proposes one software
   requirement for every stakeholder requirement nothing derives from. Apply.
6. In Plan, "Draft with Chat" proposes tasks covering every software requirement. Apply, then Create
   tasks yourself.
7. Ask Chat to agree the requirements for you. It answers that agreeing is yours and names the
   button; no card appears and nothing changes.
8. Turn the flag off: the doors and the row are gone, and Chat lists no Refinery tools.

With a real model (not part of the automated tests), repeat steps 2, 5 and 6 on a need of your own and
check that every proposed row passes its checks and that the reply names its assumptions and the gaps.

---

## Appendix A. Word lists and patterns

Matching is case-insensitive. A word hits when it is not directly preceded or followed by a letter
(so "it" hits in "turn it into" and not in "its" or "iterate"). A multi-word entry is matched as
written.

```js
export const WORD_LISTS = Object.freeze({
  superlative: ['best', 'most', 'highest', 'lowest', 'optimal', 'maximum possible'],
  subjective: ['user friendly', 'user-friendly', 'easy to use', 'easy', 'simple', 'intuitive', 'cost effective', 'fast', 'quick', 'quickly', 'efficient', 'flexible', 'robust', 'seamless', 'nice'],
  'vague pronoun': ['it', 'they', 'them', 'these', 'those'],
  ambiguous: ['almost always', 'significant', 'minimal', 'sufficient', 'adequate', 'reasonable', 'approximately', 'normally', 'typically', 'generally', 'usually', 'often', 'several', 'many', 'few', 'some'],
  'open-ended': ['provide support', 'but not limited to', 'as a minimum', 'etc', 'and so on'],
  comparative: ['better than', 'higher quality', 'faster than', 'improved'],
  loophole: ['if possible', 'as appropriate', 'as applicable', 'where possible', 'if practical', 'if necessary', 'to the extent possible'],
  negative: ['shall not'],
});

// one regex per word: new RegExp(`(^|[^a-z])${escaped}($|[^a-z])`, 'i')

const PLACEHOLDER_RE = /\b(TBD|TBC|TODO)\b|\?\?\?|<[^>]*>|lorem ipsum/i;
const ID_RE = /^(BR|STR|SYR|SWR)-\d+-\d+$/;
// A second action after "shall": a joining word followed by a verb. Tested on the text after the first "shall".
const SECOND_ACTION_RE = /\b(and|or)\s+(also\s+)?(shall|send|sends|show|shows|store|stores|log|logs|notify|notifies|create|creates|delete|deletes|update|updates|display|displays|allow|allows|provide|provides|export|exports|record|records|retry|retries|reject|rejects|accept|accepts)\b/i;
const NUMBER_UNIT_RE = /\d+(\.\d+)?\s*(ms|s|sec|seconds?|min|minutes?|h|hours?|days?|%|kb|mb|gb|rows?|requests?|users?|items?|per\s+\w+)\b/i;
```

The subject is the trimmed text before the first "shall"; the action is the trimmed text after it.
`vagueWords(text)` returns `[{ kind, word }]` in list order. The lists are English only.
