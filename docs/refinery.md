# Refinery (proof of concept)

A requirements board behind the **Refinery** switch in Labs. A card is one feature, from a need to agreed requirements
and tasks, one column per stage. The PO writes business and stakeholder requirements; the Developer derives system and
software requirements and the tasks. The card shows rule checks on every row, and a gate moves it only when they pass.
The traces and the specification documents are generated from the card. The data is one JSON file, `refinery.json`.

## With Chat

Worca's side [Chat](chat.md) is the companion on this page. It knows the open card, its stage, the tab, the open row
and the mode.

| Tool | What it does |
|---|---|
| `list_refinery_features` | Reads the board. |
| `get_refinery_feature` | Reads one card: failing checks, the open gate, trace gaps, what each mode may edit. |
| `check_refinery_requirement` | Runs the checks on a drafted text. |
| `propose_refinery_changes` | Proposes up to 20 changes as one card in the chat. |

**Nothing reaches a card without Apply.** A proposal that fails a check, or names a level that is closed at the card's
stage, is refused back to the model and never becomes a card. The card in the chat lists every change, says whether it
applies as PO or as Developer, and has **Apply** and **Dismiss**.

Apply writes all the changes at once, or none. It checks the proposal again against the card as it is then: if a row
changed since the proposal was made, a level was agreed meanwhile, or the new versions and suspect rows are no longer
the ones the card warned of, the card says why, stays proposed and offers **Ask again**, which fills the composer. A changed agreed requirement becomes a new version in draft, and what traces
to it becomes suspect. Chat never passes a gate, reopens a level or removes anything, and neither Apply nor Dismiss
starts another reply.

**Doors from the page.** **Ask Chat** on the card, **Ask Chat to fix this** on a requirement with a failing check
(it quotes what is typed, saved or not), **Ask Chat what is missing** beside a closed gate, and **Draft with Chat** on
an empty stakeholder or software level and on an empty plan. Each only fills the composer.

Typing you have not saved is kept. If the saved value changes under it (an applied proposal, another tab), the form
names the fields that changed; **Discard changes** shows the saved text.

With the switch off there are no Refinery tools, no page context and no doors, and a waiting card cannot be applied
(it can still be dismissed).
