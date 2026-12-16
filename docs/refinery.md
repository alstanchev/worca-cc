# Refinery (proof of concept)

A page of features behind the **Refinery** switch in Labs. It opens as **columns**, one per stage from Need to Done, each
holding the features at that stage as cards; a card opens the feature. The **Columns · List** switch in the head brings
back the list grouped by whose turn it is (**Your turn**, the other mode, **Done**), where each row shows the feature's
stage as a track of nine steps. The browser remembers the choice. Open one and the feature has one page: a stage
line, the title and the need, the gate, a **Next step** line that says what to do now (with a **Go to** button when
there is a row to go to), and one selected item. The page has two panes. On the left, full height like the Runs list,
is the **tree** of the requirements and tasks: business requirements at the top, what derives from each below it on
connector lines, and the tasks under the software requirement they satisfy. Its rows are drawn like run rows: a mark for
the state, the statement, the id and the state in words (**Unsaved** shows while a row has typing nobody has saved).
**All · Needs you** keeps only the rows that need you now. The button at the head of the tree collapses it to a narrow
rail; the browser remembers the choice. Drag the tree's edge to set its width (arrow keys move it, Home or a double-click
resets it); the browser remembers that too. Everything else sits in the right pane, which scrolls on its own. The right
pane shows **one selected item**: a
requirement or a task with its checks, its facts (each id in **Derives from** goes to that row) and its form. With no
row selected it shows the **Overview**: what is missing before the gate, the gaps, the work, and the buttons that add
requirements and tasks. At narrow widths the two panes stack, with **Back to the tree** in the item. The PO's tree ends at the stakeholder requirements; one line under each says what the
developer has done with it and unfolds the developer's rows, read only. There is also a **Documents** view and a
**History** view. The PO writes business and stakeholder requirements; the Developer derives system and software
requirements and the tasks. Every row shows rule checks, and a gate moves the feature only when they pass.
The specification documents are generated from the feature, and **Copy as Markdown** copies one. The data is one JSON
file, `refinery.json`.

A new board starts with sample cards, #5 to #15. **Remove sample data** in the board's head takes them off, with whatever
was done on them, and **Add sample data** puts them back as new. Neither touches the cards you added: those start at #16.

## Building

Once a card's tasks are created it sits in Build. The Developer works on it in the tree: select a task to start it, mark it done by hand or build it again.

**The project.** A card has one project: a git project registered in Worca, picked in Plan or Build, and optionally a
branch the first task starts from. It can change in Plan or Build while every run on the card was stopped or failed; a
run that is live, or one that finished its work, fixes it. The old runs stay on their tasks, and the next run uses the
new project.

**Start work** on a task starts an ordinary Worca run. The form first shows where the run starts from and the whole
text it will be told (the task, the software requirements it satisfies, the stakeholder requirements behind them, what
is built already and what to leave alone); you can pick the workflow and add a note. Nothing starts before **Start**.

| State | Developer | PO |
|---|---|---|
| Nothing done yet | To do | To do |
| A run is working | Being built | Being built |
| The run is paused or was interrupted | Paused | Waiting for the developer |
| The run failed or was stopped | Failed / Stopped | Did not finish |
| Finished by a run, or marked done by hand | Done | Done |
| Done, then edited: to be confirmed in Plan | Done, to confirm | Being checked |

The task follows its run without a reload: its state, a link to the run, its cost, its branch and its pull request
when the run opens one. A pull request link can appear only on the next change of the board or a reload after the run
is done. When a run waits for an answer, the task's row and item show **Waiting for you**; answer on the run's page. The PO sees the
same progress in plain words, with no buttons.

**One live run per card.** While a task is being built, no other task of the card starts. A paused run blocks the
others too: resume or stop it on its page first.

**Tasks build on branches.** A task's run starts from the branch of the nearest earlier task that was done by a run;
with none, from the card's start branch; with none, from the project's checked-out branch. A task that is built again
follows the same rule, so it does not contain the work of later tasks. Refinery creates and merges nothing in git.

**A run follows the project's settings.** It may wait for you, and it may open a pull request per task; each later
pull request then contains the earlier tasks' commits.

**When Worca refuses a start**, the form shows Worca's reason. A start that needs something the form has no field for
(a required tag, a choice for a diverged branch, a sync that fails because you are offline, a consent) is made on
Worca's own **New run** page instead, and the task is then marked done by hand.

**Run the tasks in order** starts the next task whenever the one before finishes done, as the person who turned it on,
with the project's default workflow. It turns off, and says why, when a run does not finish (a pause counts, including
a server shutdown), when a start is refused, when no task is left, when the card leaves Build, and when a run finished
while Refinery was not listening (during a restart).

**Done by hand** marks a task finished outside Worca, with a note saying what was done and where; **Undo** takes it
back. Editing a done task, or one whose run is live, marks it suspect: in Plan, **Still holds** keeps it done and
**Build again** sets it back to do. A task that has a run is not removed.
In Build the developer edits a task that has no run, no earlier runs and is not done (title, description, size, what it satisfies); every software requirement that had a task still has one afterwards, and every task satisfies one. A task that has started is not edited, and nothing is edited while a start is in progress for the card. Adding and removing a task stay in Plan.

**Work is done** moves the card to Verify once every task is done and the tasks still cover every software requirement.

## Verifying

In Verify the developer records what they saw for every live system and software requirement. Open the requirement,
write what you saw, and press **Passed**, **Failed** or **Record a gap**. A note is needed for all three. Recording
again replaces the result; the older one is kept under **Earlier results**.

A **failed** requirement has three ways on: **Fix in Build** adds a new task at the end that satisfies it (it starts
from the work of the last task done by a run) and puts the card back in Build, with no reopened mark; **Record a gap**;
or **Change the requirement**, which opens the Overview where the developer reopens the software requirements. The
Verification card on the Overview does the same for every failed requirement at once.

A result stays valid when other tasks finish later, and the block names them ("Checked before T-7-3."), so the person
decides if it still holds. It reads **Check again** only when a task that satisfies the requirement, or something
derived from it, was finished after the result. A change to a requirement moves its result to the earlier results;
**Still holds** keeps it.

**Check with Chat**, on the Verification card, fills the composer. Chat reads what the task runs left and proposes a
result for each requirement, naming the test or the code it read, and asks about the ones a run cannot show. Nothing is
recorded until you press **Apply** on the card in the chat. Until then the requirement shows as **Proposed** in the tree,
and its Verification block shows the proposed result with its evidence.

**Verification done** opens when every requirement has passed or is a gap, and moves the card to Validate.

## Accepting

In Validate the PO decides on every live stakeholder requirement. **Accept** records it; when gaps were recorded below
it, the button reads **Accept with the gap** (or the number of gaps) and names them, and a gap recorded since is
refused so the PO looks again. **Not accepted** needs a note. **Send back to the developer** shows once a requirement
is not accepted: the card returns to Verify and the software requirements below it are marked failed with the PO's
reason, so the developer sees what to fix.

**Go through them in Chat**, on the Acceptance card, fills the composer. Chat asks about one stakeholder requirement per
turn, then proposes the results of the ones you answered as one card; they are recorded on **Apply**. A card that accepts
a requirement above a gap names the gap, and Apply is refused when another gap was recorded since.

**Accept feature** opens when every stakeholder requirement is accepted, and moves the card to Done. The documents show
the results: a Result and Evidence column in the software requirements specification and Acceptance rows in the
stakeholder one.

## The walkthrough

**Walkthrough**, in the board's head (also on an empty board), opens `#refinery/walkthrough`: one need is taken to an
accepted feature by pressing Refinery's own buttons. The button to press next has a blue ring with one line about it, the
forms are already filled in, and what the last press did is marked in green. After an **Apply** in Chat the added rows
are marked in the tree and pressing one opens it, so what was added is read before the path goes on. The page is not
dimmed and can be scrolled, but nothing else can be pressed. **Back** returns to the step before as it was; **Leave**,
Esc, the browser's Back or any other page of Worca ends it; a reload starts it again from the first step.

It is a practice board. A second Refinery page is mounted with its own data source, storage and event target, Chat is
played with the real Chat cards, and the run is played too, so nothing reaches the server, a model or a run, and the
person's board, mode, layout and unsaved typing stay as they are. While it is open the Chat beside the page is hidden.

- `ui/public/refinery/walkthrough.mjs` mounts it (loaded with `import()` the first time it opens);
  `walkthrough-steps.mjs` is the path as data, with what each step marks (`shows`); the ring is the `exclusive` mode of
  `ui/public/guide-spot.mjs`.
- `ui/public/refinery/walkthrough-data.mjs` holds the board after every write, produced by the real store. After a
  change to the store or to the stored shapes build it again: `node tools/build-refinery-walkthrough.mjs`
  (`--check` only compares). `test/refinery-walkthrough-data.test.mjs` fails until it is rebuilt.
- `node tools/verify-refinery-walkthrough-cdp.mjs` presses the whole path in headless Chrome (needs Chrome; not part of
  `npm test`).

## With Chat

Worca's side [Chat](chat.md) is the companion on this page. It knows the open card, its stage, the view (the page,
Documents or History), the open row and the mode.

| Tool | What it does |
|---|---|
| `list_refinery_features` | Reads the board. |
| `get_refinery_feature` | Reads one card: failing checks, the open gate, trace gaps, what each mode may edit. |
| `check_refinery_requirement` | Runs the checks on a drafted text. |
| `propose_refinery_changes` | Proposes up to 20 changes as one card in the chat, including a verification or acceptance result (`record_result`) in Verify and Validate. |
| `ask_refinery_question` | Asks the person one question as a card (a pick or a short text). |

**Nothing reaches a card without Apply.** A proposal that fails a check, or names a level that is closed at the card's
stage, is refused back to the model and never becomes a card. The card in the chat lists every change, says whether it
applies as PO or as Developer, and has **Apply**, **Dismiss** and **Discuss or change**.

**A suggestion can be talked over.** **Discuss or change** starts your message with the ids of the suggestion ("About
STR-16-4:") and sends nothing: say what should be different, or ask why. Chat proposes it again with the change, and the first card
reads "Replaced by a newer suggestion." You can also edit the text yourself (below). Nothing is written until Apply.

Apply writes all the changes at once, or none. It checks the proposal again against the card as it is then: if a row
changed since the proposal was made, a level was agreed meanwhile, or the new versions and suspect rows are no longer
the ones the card warned of, the card says why, stays proposed and offers **Ask again**, which fills the composer. A changed agreed requirement becomes a new version in draft, and what traces
to it becomes suspect. Chat never passes a gate or reopens a level; the one removal it may propose (`remove_requirement`) is written only when the person applies it. Neither Apply nor Dismiss starts
another reply, except on the proposal of an interview (below), which goes on with the next question.

**Doors from the page.** **Ask in Chat** on the feature, **Fix this in Chat** on a requirement with a failing check
(it quotes what is typed, saved or not), **Ask in Chat what is missing** under a closed gate, **Draft in Chat** on
an empty plan, **Derive in Chat** for the system and software requirements when the Software level is empty or a
stakeholder requirement has nothing derived from it, **Resolve all in Chat** / **Resolve {k} in Chat** under the Gaps
(the toggle in front of each gap picks it) and **Resolve in Chat** on the gap line of a selected requirement, **Add and interview** in the new-need card (it adds the
need first), **Interview me** for the business and stakeholder requirements while the PO's feature has no stakeholder requirement,
**Check with Chat** on the Verification card for the developer in Verify, and **Go through them in Chat** on the
Acceptance card for the PO in Validate. **Interview me**, **Derive in Chat** and **Draft in Chat** are the first row of
the Add card, above the adds they are for.
Each only fills the composer. With a detailed need, ask for the stakeholder requirements in one go instead: an empty side chat
suggests it on the Stakeholder tab, and the draft also adds the business requirement when the card has none.

Chat proposes results, and nothing more: it cannot finish the verification, fix in Build, send the card back or accept
the feature, and it proposes a gap or a rejection only when the person said so. The History line of a result applied
from Chat ends with "(proposed in Chat)".

**Proposed rows.** While a proposal waits in the chat, the page draws it in the list: added requirements and tasks as
rows marked **Proposed** at the end of their level, and a changed requirement or task with the new text and the saved
text struck. Nothing is written; **Apply** and **Dismiss** stay on the chat card. The rows go when the card is applied,
dismissed or refused, when the feature closes, and when the proposal no longer applies to the feature as it is.

**Deriving with Chat.** On a card in Software requirements, **Derive in Chat** starts an interview of the developer: at
most five questions about decisions that touch several requirements (the parts involved, interfaces, errors, kept data,
limits), each with a suggested answer, and every open question from the PO. An answer is proposed as an `answer_question`
change on a card in the chat; Apply writes it and the Overview's questions card shows it. Then Chat takes the stakeholder
requirements that nothing derives from, one at a time, and proposes the system and software requirements below each.

**Resolving gaps.** Chat takes the gaps in the order given, one at a time, asks one question and proposes the change. For
a requirement that derives from nothing it may propose `remove_requirement`, only when it derives from nothing, nothing
derives from it, no task satisfies it and it was never agreed, and only after you said nothing asks for it. Apply writes
the removal; until then the row shows **Proposed: remove**.

**Editing a proposal.** A proposed row has **Edit** on the page when its level is yours (and a changed row too). The form
saves into the proposal on the chat card, not into the board: the card then reads **Edited by you**, and Apply writes the
edited text. The edit is checked like Apply; a refusal shows **Not changed:** with the reasons and leaves the card as it
was. The chat has to be open to take the edit. After Apply, Chat is told you edited it and reads the card again.

**The interview.** Press **Add and interview** or **Interview me**, then send what is in the composer. Chat asks one
question per reply, each as a card you answer with a click or a short text: who has the need and who else it touches,
what goes wrong today and how often, what somebody must be able to do, how one can tell it works, what is out of scope,
what it has to fit (deadlines, rules, systems) and how important it is. It asks seven questions at most and skips what
is already said. With a PO's card (Need or Stakeholder requirements) the questions are in the PO's words: what people do,
see and need, never response codes or how the software is built.

Every question card shows **Chat's suggested answer** and one line on what it is based on. On a pick, the suggested
option carries the chip "Suggested"; on a text question the box starts with the suggestion, ready to change or send.
Nothing is picked for you. After each answer Chat proposes what that answer settles, in one small card, and stops. Apply
or Dismiss it, and the next question comes. **Ask the developer**, on a PO's question card, passes the question on instead
of answering it.

**What a press costs.** An answer costs one chat turn. So does Apply or Dismiss on a proposal of an interview, and
**Ask the developer**. Type that is enough at any point and Chat ends with one proposal of what is not proposed yet, and
says what waits for the developer. Nothing is written to the card before **Apply**, **Ask the developer** or **Answer**.
The turn after each press runs on the same card, even if you have moved to another page.

**Questions for the developer.** A question Chat or the PO passes on is stored on the feature with a number
(`Q-<card>-<k>`), its text, the requirement it is about (when it names one), who passed it on and when. The Overview
shows them in a card after **Gaps**: "Questions from the PO" in Developer mode, "Questions you passed to the developer"
in PO mode (read only). From Ready for development to Validate the developer writes an answer under each, and **Change**
replaces it. A question blocks no gate. A card holds 20 open questions at most. In Developer mode the open questions
count in the Overview's "open" chip, and a card from Ready for development to Validate shows a "1 question" chip on the
board and the list when nothing more urgent comes first.

Typing you have not saved is kept. If the saved value changes under it (an applied proposal, another browser tab), the form
names the fields that changed; **Discard changes** shows the saved text.

With the switch off there are no Refinery tools, no page context and no doors, and a waiting card cannot be applied
(it can still be dismissed).
