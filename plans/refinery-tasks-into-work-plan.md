# Refinery: tasks into work

**Branch:** `feat/refinery`. **Scope:** make the Build column of the Refinery board work: a task
starts a Worca run and follows it. Do not rebuild, rename or restructure what is on the branch.

This file has three parts:

- **A. The branch today**: what exists, what is known to be broken, and how this plan is adapted to it.
- **B. Reference**: how the board works (sections 3 and 4). The code on the branch is the truth where
  the two differ.
- **C. The work**: sections 20 to 27.

Review this plan against the branch before implementing. Where the plan cannot work as written, or
where the code offers a simpler way to the same behaviour, say so and settle it first; ask the person
about anything that changes what they will see or what it costs them.

---

## A. The branch today

### A.1 What exists

Refinery is a board for taking a feature from a need to agreed requirements and tasks, used by a PO
and a Developer on the same data, behind the Labs flag `refinery`. Worca's Chat is a companion on it.

| File | Holds |
|---|---|
| `src/shared/refinery/model.mjs` | Levels, stages, gates, `editableLevels`, `tasksEditable`, `reopenTarget`, `stageBefore`. |
| `src/shared/refinery/checks.mjs` | `checkRequirement`, `checkSet`, `checkPlan`, `checkGate`, `summarize`. |
| `src/shared/refinery/documents.mjs` | `OUTLINES`, `renderDocument`. |
| `src/shared/refinery/proposal.mjs`, `chat-texts.mjs` | Chat's proposals (validate, preview) and the texts of Chat's suggestions and doors. |
| `src/core/refinery/store.mjs` | The JSON store (`<worca home>/refinery.json`), the only module that touches the file: features, requirements, `saveTask` (add, edit, remove, confirm), `passGate`, `reopen`, `landing`, `applyProposal`. |
| `src/core/refinery/seed.mjs` | `seedFeatures()`: the sample board, with cards in every column. |
| `src/core/refinery/chat-prompt.mjs`, `mock-proposal.mjs` | Chat's rules (`REFINERY_RULES`) and card digest; the offline proposal. |
| `src/core/ask/refinery-tools.mjs`, `refinery-deps.mjs` | Chat's four Refinery tools. |
| `ui/routes/refinery/board.mjs`, `index.mjs` | The routes under `/api/refinery`, including the generic gate route `POST /api/refinery/features/:n/gates/:gate`. |
| `ui/public/refinery/view.mjs`, `refinery.css`, `refinery.html`, `chat-card.mjs` | The page (`mountRefineryView`) and Chat's proposal card. |
| `test/refinery-*.test.mjs`, `test/ask-refinery-*.test.mjs`, `test/ask-api-refinery-card.test.mjs`, `test/ui-refinery-chat-card.test.mjs` | The tests written with the Chat companion. |

Today a card in Build, Verify, Validate or Done only says "Start work, verification and acceptance are
not in the proof of concept". Nothing on the branch knows about projects or runs.

### A.2 How this plan is adapted to the branch

Where part C says something that does not fit the branch, these lines win.

1. **Section 25 (Chat) changes code that exists.** `REFINERY_RULES` gains the one line; tests that pin
   the rules or the suggestions are updated with it. Chat's proposals already refuse task changes
   outside Plan; keep that.
2. **The sample board.** Give every task of a sample card that sits in Verify or later
   `done: { how: 'hand', by: 'Sample', note: 'Sample data' }`, so the sample agrees with the new rules.
   Sample cards in Build keep their tasks to do. Do not touch stored boards: a stored card in Verify or
   later whose tasks have no `done` is left where it is.
3. **A stored card has no `project`, `run` or `done`.** Every reader must treat them as absent. No
   migration of the file.
4. **`ui/server.mjs` is at its size cap.** Add only the construction of the hook and its one call next
   to the Requirements run hook. If the cap check still fails, raise the cap the way the branch's last
   change did (`tools/split-by-feature/size-caps.json` and `size-caps-raises.json`).
5. **Text glyphs:** the page's check rows use text characters as icons. Leave them. Everything new uses
   `ui/public/icons.mjs`.
6. **No guide and no changelog entry** for this work. `docs/refinery.md` gets the "Building" section.
7. Section numbers 20 to 27 and the order-of-work step numbers are kept as written. "Part 1" in the
   text means the board as it is on the branch (part B); sections 7.7 and 16 it mentions are, on the
   branch, the drafts in `view.mjs` (`remember`) and `REFINERY_RULES`.

### A.3 Known failures on the branch, not part of this work

Do not fix these, and do not count them against this change:

- `test/ui-how-it-works-copy.test.mjs`: "every sidebar area has a guide" fails, because the Refinery
  row has no guide.
- `test/ui-onboarding-shell.test.mjs` and `test/ui-topnav-shell.test.mjs`: the count of sidebar rows
  is pinned at 14 and is 15.
- `test/ui-chat-route.test.mjs` and `test/ui-design-route.test.mjs`: they pin Chat and Design as
  neighbours in the sidebar; Refinery sits between them.
- `test/ui-design-language.test.mjs`: the glyph rule, because of item 5 above.

### A.4 This machine

`node` here is 23.6.0. Every test file that imports `jsdom` crashes at import on it (`undici` needs
zlib zstd), whatever it tests. So:

- Write the jsdom tests this plan asks for, but they cannot be run here. Say so in the final report;
  do not call them passing.
- Prove the work with the tests that do not need jsdom, run by name with `node tools/test.mjs <file>…`,
  and with `npm run test:related`.
- A crash at import of a jsdom test file is not a failure of this change.

To try the page by hand without touching real data (mock mode starts runs that spend no tokens):

```
SB=$(mktemp -d); HOME=$SB WORCA_HOME=$SB PORT=4410 WORCA_MOCK=1 WORCA_FLAGS=refinery npm start
```

A project for the walk-through is any small git repository with one commit, registered in that
throwaway install.

### A.5 Done means

1. The node-only test files of section 26 exist and pass, and the node-only tests already on the branch
   still pass.
2. `npm run test:related` shows no failure other than those of A.3 and the jsdom import crashes of A.4.
3. In mock mode, over HTTP against a throwaway server with a temporary git project: a card in Build
   gets its project; Start work on a task starts a run; when the run is done the task is done without
   a second request; "Work is done" moves the card to Verify; with the flag off the routes refuse.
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
| `unambiguous` | Unambiguous | the statement contains none of the vague words (the lists in `checks.mjs`) | each hit as `"word" (kind)`, comma-separated |
| `complete` | Complete | the statement is not blank; contains "shall"; has text before and after the first "shall"; holds no placeholder; and, when the type is Performance, holds a number with a unit | the first that fails: "Write the statement." / "Say what it shall do: use \"shall\"." / "Name the subject before \"shall\"." / "Name the action after \"shall\"." / "A placeholder is left in the statement." / "A performance requirement needs a number and a unit." |
| `singular` | Singular | exactly one "shall" **and** no second action joined on (the lists in `checks.mjs`) | "More than one \"shall\": split it." / "Two actions are joined: split it." |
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

# C. The work: tasks into work

## 20. What is being built

Once a card's tasks are created it sits in Build, and until now nothing happens there. This work makes
Build work: the developer starts a Worca run for a task from the card, and the card follows that run.

1. **A card gets a project**: the Worca project its work happens in, and optionally the branch the
   work starts from.
2. **Start work** on a task starts a Worca run. Refinery writes the run's task text from the task, the
   software requirements it satisfies and the stakeholder requirements behind those. The developer
   sees that text before starting and can add a note.
3. **The task follows its run**: being built, waiting for the developer, paused, failed, stopped,
   done; with a link to the run, its cost, its branch and its pull request when there is one. The
   board and the card update while the run works, without a reload.
4. **Tasks build on each other**: a task's run starts from the branch of the task before it, so the
   last task's branch holds the whole feature.
5. **Run the tasks in order**: one switch starts the next task whenever the one before finishes done,
   and stops at the first run that does not.
6. **Done by hand**: a task finished outside Worca is marked done with a note.
7. **A gate out of Build**: "Work is done" moves the card to Verify once every task is done.
8. The PO sees the same progress in plain words and never has to open a run.

### Out of scope

- Recording verification results and acceptance. A card arrives in Verify and waits there.
- A workspace (several repositories) as a card's target. One project per card.
- Refinery opening pull requests or merging. The run's own page does that, as for any run.
- Starting several tasks of one card at the same time.
- Choosing the engine, guardrails, model or per-step settings from the card. The run uses the
  install's defaults for the chosen workflow; the run's own page is where a run is steered.
- Chat starting work.

## 21. Decisions

| # | Decision | Why |
|---|---|---|
| D20 | A run is started through Worca's own run handler, in process, as the person who pressed the button. Never around it. | Budgets, tags, guardrails, engine checks and branch rules all live in the handler. Its refusal is shown as it is. |
| D21 | A card has one project, picked from Worca's registered projects, and it cannot change once a run has started. | Branches of two projects cannot build on each other. |
| D22 | One live run per card. | Tasks are in build order and each starts from the one before; two at once would fork the feature. |
| D23 | A task's run starts from the branch of the nearest earlier task that is done by a run; with none, from the card's start branch; with none, from the project's checked-out branch. Every run gets its own new branch. | Uses only what Worca already does. Refinery creates and merges nothing in git. |
| D24 | Refinery stores what it needs about a run on the task (ids, status, branch, times) and updates it from the run's events. Live extras (waiting for an answer, cost, link, pull request) are read when the board is sent. | The board, the checks and Chat's tools must work from the store alone; the extras are for display. |
| D25 | Leaving Build is a gate the developer presses, like every other move. A finished run does not move the card. | The stage changes only by a gate or a reopen. |
| D26 | Running in order is done by Refinery: when a task's run ends done and the switch is on, it starts the next one as the person who turned it on. | Worca's "run after" makes scheduled tickets, which would need a second kind of link. One mechanism is enough. |
| D27 | A done task that is edited, or that becomes suspect, counts as not done until the developer says, in Plan, that it still holds or that it is to be built again. | The work was done for the old text. Only a person can say whether it still fits. |
| D28 | A reopen does not stop a live run. | Stopping work is the developer's call, on the run's page. |

## 22. Data and rules

### 22.1 Shapes (additions to 3.5)

```
Feature {
  ...
  project?: { key: string, name: string }   // the Worca project; name is kept for display
  startBranch?: string                      // optional; where the first task starts from
  auto?: { by: string, at: ISO string }     // present while "run the tasks in order" is on
}

Task {
  ...
  run?: Run            // the newest run of this task
  runs?: Run[]         // earlier attempts, oldest first
  done?: { how: 'run' | 'hand', by: string, at: ISO string, note?: string }
}

Run {
  runId: string                 // the id the run handler was given
  pipelineId?: string           // learned from the run's first state event
  status: string                // Worca's run status, as last heard; 'starting' until the first event
  workflowId: string
  sourceBranch?: string         // what it started from, when Refinery named one
  branch?: string               // the run's own branch, learned from its state
  note?: string
  startedBy: string
  startedAt: ISO string
  endedAt?: ISO string
}
```

### 22.2 A task's state

`taskState(task)` in `src/shared/refinery/model.mjs`, first match wins:

| State | When | Shown as (Developer) | Shown as (PO) |
|---|---|---|---|
| `done` | `done` is set and the task is not suspect | Done | Done |
| `check` | `done` is set and the task is suspect (only ever seen in Plan, see 22.7) | Done, to confirm | Being checked |
| `working` | `run.status` is `starting` or `running` | Being built | Being built |
| `held` | `run.status` is `paused` or `interrupted` | Paused | Waiting for the developer |
| `failed` | `run.status` is `error` or `stopped` | Failed / Stopped | Did not finish |
| `todo` | otherwise | To do | To do |

Take the exact status words from the run handler (the set it calls settled: done, stopped, error,
paused, interrupted). An unknown status counts as `working`.

A run that waits on a question or a gate is still `working`; the display adds "Waiting for you" from
the live extras (22.6).

### 22.3 The project

`setProject(n, { project, startBranch, mode, who })`: Developer only; the card is in Plan or Build;
refused once any task has a run ("The project cannot change after work has started."). The key must be
a registered project (injected lookup). `startBranch` is trimmed, at most 200 characters, and is not
checked here: the run handler refuses a branch that does not exist, and its message is shown.

### 22.4 Starting work

`startWork(n, taskId, { workflowId, note, mode, confirmEarlier }, who, deps)` in
`src/core/refinery/work.mjs`. Refused, in this order:

1. Not Developer mode, or the card is not in Build → 409 "Work starts in Build."
2. The card has no project → 409 "Pick the project first."
3. Another task of the card is `working` → 409 "T-16-2 is being built. One task at a time."
4. This task is `working` or `held` → 409 with "Open the run" as the way on; a held run is resumed
   or stopped on its own page first.
5. This task is `done` or `check` → 409 "This task is done."
6. An earlier task (in list order) is not `done` and `confirmEarlier` is not true → 409 with
   `code: 'EARLIER_NOT_DONE'` and the ids; the page asks "T-16-2 is not done. This run will not have
   its work. Start anyway?" and sends again with `confirmEarlier: true`.
7. `note` longer than 2,000 characters → 400.

Then:

- `sourceBranch` by D23.
- The run body: `{ projectDir: <the project's path>, title, prompt, workflowId, sourceBranch? }`.
  `workflowId` defaults to the install's default workflow, read the way the New run dialog reads it.
- Call `deps.startRun(body, { runId })` with a fresh id. A refusal (any non-2xx) is returned to the
  page with the handler's own status and message, and nothing is stored.
- On success, in one write: move the old `run` to `runs`, set `run` (status `starting`), append the
  event "T-16-3: work started".

Two starts for one card must not interleave: hold a per-card lock from the first check to the write.

### 22.5 What the run is told

`runText(feature, taskId, { note })` in `src/shared/refinery/run-text.mjs`, pure, returns
`{ title, prompt }`.

`title`: `#16 T-16-3 <task title>`, cut to 120 characters.

`prompt`, exactly this outline (a section with nothing in it is left out):

```
# <task id>: <task title>

Part of feature #<n> "<feature title>". Do this task only.

## The task
<description, or the title again when there is none>

## Software requirements this task satisfies
- <SWR id> (<type>, priority <priority>): <statement>
  Verified by <method>: <criterion>

## Why: the stakeholder requirements behind them
For context. Do not build more of them than the task asks.
- <STR id>: <statement>
  Accepted when: <acceptance>

## Already built in this feature
- <task id>: <title>

## Not part of this task
Later tasks cover these. Leave them alone.
- <task id>: <title>

## Note from <who>
<note>

## When you are finished
For each software requirement above, say in the final report how it is met and how to check it,
using the requirement's id.
```

"Already built" lists earlier tasks that are done; "Not part of this task" lists every other task that
is not done. Dropped requirements are left out. The stakeholder list holds each parent once.

### 22.6 Following the run

`createRunEventHook({ notify, startNext })` in `src/core/refinery/work.mjs`, called by the server for
every event of every run, with `(runId, name, payload, pipelineId)`. It must be cheap and never throw:

- Keep an in-memory index `runId → { n, taskId }` and `pipelineId → { n, taskId }` of every task's
  newest run, built from the store on first use and kept current by `startWork`. An event for an
  unknown run returns at once. A resumed run has a new run id and the same pipeline id, so look the
  pipeline id up when the run id is unknown, and store the new run id.
- Only `state`, `done` and `error` events do work.
- From a `state` payload take the status, the pipeline id and the run's own branch, and write them
  when they differ from what is stored.
- When the status becomes `done`: set `endedAt`, set `task.done = { how: 'run', by: run.startedBy,
  at }`, append "T-16-3: run done". When it becomes `error` or `stopped`: set `endedAt`, append
  "T-16-3: run failed" or "run stopped".
- Call `notify()` after a write, so every open board re-reads.
- Then run in order (22.8).

`src/core/requirements/start.mjs` does the same for the Requirements feature (`createRunEventHook`,
`createRunSummary`) and is the pattern to follow, including where the server calls it.

**Live extras.** When the board is sent to a page, each task with a run gets a `live` object from the
server's run summary: `{ waiting: boolean, costUsd, href, pr?: { url, number, state } }`. `href` is
the run's page. `live` is never stored and is absent when Worca no longer knows the run.

### 22.7 Done by hand, and done again

- `markDone(n, taskId, { note, mode, who })`: Developer, card in Build, task `todo` or `failed`, note
  required (1 to 500 characters, "what was done and where") → `done = { how: 'hand', ... }`, event
  "T-16-3: done by hand".
- `markDone` with `undo: true` on a task done by hand clears it.
- Editing a task's title, description or satisfies while it is done marks it suspect (D27).
- A suspect task keeps the card in Plan: Create tasks already asks that every suspect task is
  confirmed (4.3). So a done task that is suspect is settled there, by one of two buttons:
  **Still holds** (Part 1's confirm; it stays done) or **Build again** (`saveTask` with
  `rebuild: true`: clears `done` and `suspect`, keeps the runs as history, appends "T-16-3: to be
  built again"). Build again is offered only on a done task.
- A task that has a run is not removed.

### 22.8 Running in order

- `setAuto(n, { on, mode, who })`: Developer, card in Build, needs a project. On: store `auto`, append
  "Tasks run in order: on", and if no task is `working`, start the next task now.
- **The next task** is the first task in list order that is `todo`. A `failed` or `held` task before
  it stops the run in order instead.
- When a task's run ends `done` and `auto` is set: start the next task with `startWork` as `auto.by`,
  with the install's default workflow, no note, and `confirmEarlier` false.
- The switch turns off, with an event saying why, when: a run of this card ends other than done; a
  start is refused (the event carries the handler's message); no task is left; the card leaves Build;
  the developer turns it off.

### 22.9 The gate out of Build

Add to `GATES`: `'finish-build': { label: 'Work is done', mode: 'dev', from: ['build'], to: 'verify' }`.

`checkBuild(feature)`:

| Key | Label | Passes when | Detail |
|---|---|---|---|
| `tasks-done` | Every task is done | every task's state is `done` | the ids that are not, with their state |
| `covered` | Every software requirement is covered | as in `create-tasks` | the uncovered ids |

Passing it appends "Work is done" and clears `auto`.

`landing` (4.6) gains one step: at `build`, stop if `checkBuild` has a failing row; else go on to
`verify`, and from there jump to `reopened.from`. So a card reopened from Verify where nothing changed
returns to Verify; one with a suspect task stops in Plan, as before; and one where a task is to be
built again, or a task was added, stops in Build.

Tasks stay editable only in Plan. A card that needs a new task after work started is reopened by the
developer (software requirements), which brings it back through Plan.

## 23. Files and API

| File | What changes |
|---|---|
| `src/shared/refinery/model.mjs` | `finish-build` gate, `taskState`, the state labels per mode. |
| `src/shared/refinery/checks.mjs` | `checkBuild`; `checkGate` knows `finish-build`; `summarize` adds task counts per state. |
| `src/shared/refinery/run-text.mjs` (new) | `runText`. |
| `src/core/refinery/store.mjs` | `setProject`, `recordStart`, `recordRunEvent`, `markDone`, `setAuto`, the `finish-build` gate, the `landing` step, the suspect rule of 22.7, "a task with a run is not removed". Still the only module that touches the file. |
| `src/core/refinery/work.mjs` (new) | `startWork`, `createRunEventHook`, the index, the per-card lock, run in order. Does not import `ui/server.mjs`: the run handler, the project lookup and the default workflow arrive as dependencies. |
| `ui/routes/refinery/work.mjs` (new) | The routes below; binds the dependencies from the server; adds `live` to the board every Refinery route answers with. |
| `ui/server.mjs` | Two additions only: build the hook once, and call it where the Requirements run hook is called. The file is at its size cap; nothing else goes in. |
| `ui/public/refinery/view.mjs`, `refinery.css` | Section 24. |
| `docs/refinery.md` | A "Building" section. |

| Method and path | Body | Does | Refusals |
|---|---|---|---|
| `GET /api/refinery/projects` | | The registered projects as `{ key, name }`, for the picker | |
| `PUT /api/refinery/features/:n/project` | `{ project, startBranch?, mode }` | Sets the card's project | 409 after work started; 400 unknown project |
| `GET /api/refinery/features/:n/tasks/:id/run-text` | `?note=` | `{ title, prompt, sourceBranch, startsFrom }` for the preview; `startsFrom` says in words where it starts ("the work of T-16-2", "branch main", "the project's current branch") | 404 |
| `POST /api/refinery/features/:n/tasks/:id/start` | `{ workflowId?, note?, confirmEarlier?, mode }` | Starts work | 22.4, and the run handler's own |
| `POST /api/refinery/features/:n/tasks/:id/done` | `{ note, mode }` or `{ undo: true, mode }` | Done by hand | 409, 400 |
| `POST /api/refinery/features/:n/auto` | `{ on, mode }` | Run the tasks in order | 409 |
| `POST /api/refinery/features/:n/gates/finish-build` | `{ mode }` | The gate, through the existing gate route | 409 with the failing checks |

Every write answers `{ features }` and broadcasts `refinery-changed`, as in Part 1. All routes are
behind the `refinery` flag.

## 24. The page

**Card on the board (Build column).** Chips: "3 of 11 done"; "Being built" while a task is working;
"Waiting for you" when that run waits on an answer (Developer mode); "Failed" or "Paused" when a task
is; "In order" while the switch is on.

**Plan tab, card in Build or later.**

- A **Project** line on top. Developer, no project yet: a select of the registered projects, a field
  "Start from branch (optional)", and Save. With none registered: "Add a project in Worca first", a
  link to the Projects page. Set: "Project: <name> · starts from <branch or 'its current branch'>",
  with Change until work has started.
- Each task row gains its state (22.2) as a chip, and under the title one quiet line for its run:
  "Run <short id> · <workflow> · <cost> · branch <branch>", a link "Open the run", and "Pull request
  #12" when there is one. Earlier attempts collapse into "2 earlier runs".
- Developer mode, card in Build, per task:
  - `todo`, `failed`: **Start work** ("Start again" after a failure). It opens a form in the
    row: "Starts from: <startsFrom>", a workflow select (the install's workflows, default selected),
    "Note for this run (optional)", a collapsed "What the run will be told" showing the prompt, and
    the buttons Start and Cancel. A refusal is shown in the form in the handler's words.
  - `todo`, `failed`: **Done by hand**, which asks for the note.
  - `working`, `held`: "Open the run". No Start.
- Developer mode, card in Plan, on a task in state `check`: "Still holds" and "Build again".
- Above the tasks, Developer mode: the switch **Run the tasks in order**, with one line under it
  while on: "T-16-4 starts when T-16-3 is done." or why it turned off.
- PO mode: the same rows with the PO's words (22.2), no buttons, no run line; a done task shows who
  and when.

**Traces tab.** A fourth column, Work: per task its state; a gap reads "Not built".

**Gate foot in Build.** "Work is done" with its checks, as for the other gates. For the PO: "Waiting
for the Developer: work is done."

**Gate foot in Verify and later.** "Verification and acceptance are not part of Refinery yet."

**Live updates.** The page already re-reads on `refinery-changed`. Nothing else is needed.

**Unsaved typing.** The note fields join the drafts of 7.7 with the keys `start:<n>:<task id>` and
`done:<n>:<task id>`.

The Start form's refusal for an earlier task not done (22.4, 6) is a confirm in the form, not a
browser dialog.

## 25. Chat

Chat does not start work. The changes are small:

- The card digest and `get_refinery_feature` carry each task's state and, for a run, its status and
  branch (stored facts only).
- One line is added to the rules of section 16: "You cannot start work, mark a task done or press
  Work is done. Tell the person which button is theirs."
- A proposal that edits a done task says in its warnings that the task will need confirming again.
- In Build, the Plan tab's suggestions in the empty side chat become "What is left to build?" and
  "Why did this task fail?".

## 26. Tests

- `test/refinery-run-text.test.mjs`: the outline of 22.5 for a task with and without a description,
  with done and open neighbours, with a note; parents listed once; dropped requirements left out.
- `test/refinery-task-state.test.mjs`: every row of 22.2, and `checkBuild`.
- `test/refinery-work.test.mjs`: `startWork` with a fake run handler: each refusal of 22.4 in order;
  the source branch rule of D23 (earlier task done by a run, done by hand, none); a refused start
  stores nothing; two starts at once give one run. The hook with fake events: status, pipeline id and
  branch are stored; done marks the task; a resumed run is found by its pipeline id; an unknown run
  writes nothing; the hook never throws.
- `test/refinery-work-auto.test.mjs`: run in order starts the next task on done, stops on a failed
  run, on a refused start, when no task is left, and when the card leaves Build.
- `test/refinery-store-work.test.mjs`: `setProject` and its lock after work started; `markDone` and
  undo; editing a done task marks it suspect; Still holds and Build again; the `finish-build` gate;
  the three `landing` cases of 22.9.
- `test/refinery-api-work.test.mjs`: over HTTP with the shared app boot: the project picker, the
  run-text preview, a start that reaches the run handler, the flag off refuses. If a mock-mode run on
  a temporary git project finishes inside the suite's 20 second limit, also: start, wait for done,
  the task is done and `refinery-changed` was broadcast. If it does not fit, leave that to the
  walk-through and say so.
- Extend `test/refinery-view.test.mjs`: the Plan tab in Build for both modes, the Start form and its
  confirm, the chips, the Work column.

## 27. Order of work and acceptance

Each step ends green.

19. `taskState`, `checkBuild`, the gate and `runText`, with their tests.
20. The store functions and the `landing` step.
21. `work.mjs`: `startWork` and the hook, with a fake run handler.
22. The routes, the two lines in `ui/server.mjs`, and the live extras.
23. The page: project line, task states, Start form, Done by hand, the gate foot, Traces.
24. Run in order.
25. Chat's small changes, the docs, the API test. Then the full suite.

**Walk-through** (mock mode, flag on, one small git repository registered as a project, a card in
Build with three tasks):

1. Developer, Plan tab: pick the project. The line shows it.
2. Start work on the first task. The form shows where it starts from and what the run will be told.
   Start. The task says "Being built", the card on the board shows the chip, and "Open the run" leads
   to the run.
3. The run finishes. Without a reload the task is Done and shows its run line.
4. Start work on the third task: the form asks about the second, which is not done. Cancel.
5. Mark the second task done by hand with a note.
6. Turn on "Run the tasks in order". The third task starts by itself, from the first task's branch
   (the second has none), and finishes.
7. "Work is done" is offered and passes. The card moves to Verify.
8. PO mode on another card in Build: the same progress in plain words, no buttons.
9. Reopen the software requirements of the card in Verify, change one, agree again: the card stops in
   Plan, and the task that satisfies it reads "Done, to confirm". Press "Build again" and Create
   tasks: the card stops in Build with that task To do. Start work on it; when it is done, "Work is
   done" takes the card back to Verify. (With "Still holds" instead, Create tasks takes it straight
   back to Verify.)
10. Stop a run from its own page while its task is being built: the task reads Stopped and offers
    "Start again"; the switch, if it was on, is off and says why.
11. Flag off: the routes refuse.
