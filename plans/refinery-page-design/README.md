# Requirements page: clickable design

A design of the requirements page for Worca, following ISO/IEC/IEEE 29148: one feature moves from a need
to accepted, through nine stages, with Chat asking one question at a time and proposing every change
before it is written.

## Open it

Open [Board.dc.html](Board.dc.html) in a browser. There is no server and no build step. The screens link
to each other, and every screen has a link back to the list of features above its title.

The font (Poppins) loads from Google Fonts. Without a connection the screens fall back to the system font.

## The screens

The flow of one feature, in order:

| Screen | What it shows |
|---|---|
| [Board](Board.dc.html) | All features, grouped by whose turn it is |
| [NewNeed](NewNeed.dc.html) | A new need: three questions build the first two requirements |
| [Main](Main.dc.html) | PO: the interview, checks per requirement, the gate "Agree requirements" |
| [Ready](Ready.dc.html) | Developer: read what was agreed, pick it up or send a question back |
| [Developer](Developer.dc.html) | Developer: derive software requirements, close the gaps |
| [Plan](Plan.dc.html) | Tasks for every software requirement |
| [Build](Build.dc.html) | Tasks being built, questions of a run answered in Chat |
| [Verify](Verify.dc.html) | Each software requirement against its "passes when" |
| [Validate](Validate.dc.html) | PO: each stakeholder requirement against its "accepted when" |
| [Done](Done.dc.html) | The accepted feature, read only |

One situation each:

| Screen | What it shows |
|---|---|
| [Proposed](Proposed.dc.html) | Answers shown as "Proposed" rows before Apply |
| [Edit](Edit.dc.html) | Editing a requirement by hand, with checks that react as you type |
| [Reopen](Reopen.dc.html) | Changing an agreed requirement: reason, version 2, a suspect requirement below it |
| [Structure](Structure.dc.html) | The optional system level, a requirement with two children, the list of gaps |
| [VerifyByHand](VerifyByHand.dc.html) | Verification by inspection, analysis and demonstration |
| [BuildStates](BuildStates.dc.html) | Failed and stopped runs, earlier attempts of a task |
| [Progress](Progress.dc.html) | What the PO sees while the developer plans, builds and verifies |

Around a feature, and other looks:

| Screen | What it shows |
|---|---|
| [Documents](Documents.dc.html) | The stakeholder and software requirements specifications, written from the list |
| [History](History.dc.html) | Every gate and every change, by day |
| [Dark](Dark.dc.html) | The PO screen with Worca's dark colours |
| [Phone](Phone.dc.html) | The PO screen for a narrow window: one view at a time. Narrow the browser window to see it |

## What to know

- All values are sample data for one feature, #8.
- Every screen starts from its own fixed data. A choice made on one screen does not carry to the next.
- The message box at the bottom of Chat does nothing.
- On [Build](Build.dc.html) the buttons "Start work", "Done by hand" and "Open the run" do nothing.
  On [BuildStates](BuildStates.dc.html) every button works.
- A run or a fix finishes the moment it starts.
- Colours, type and components are Worca's design system. Light mode everywhere except [Dark](Dark.dc.html).

## Files

- `*.dc.html`: one screen each. The markup is a template; the `<script>` at the end of the file holds the
  screen's sample data and what each click does.
- `support.js`: draws a screen when its file is opened in a browser.
