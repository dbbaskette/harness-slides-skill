# Design approval before construction

For a new deck or substantial redesign, show a concrete design proposal before
constructing the deck or generating custom artwork. This is a creative decision
checkpoint, not an installation/command permission prompt. Preserve an explicitly
requested autonomous workflow and prior approval of the same unchanged plan.
Brand-only, polish and read-only audits do not require a new full-deck walkthrough.

For a new deck the proposal is a [draft](draft.md): an outline the user sees as
wireframes and changes until the story is right. Without a draft, write
[a per-slide proposal](proposal.md). This page says how to ask and wait in
either case.

## Ask through the host and really wait

Use the available host-native question tool: Claude Code `AskUserQuestion`, the
Codex question tool exposed in this session, or a normal chat question if unavailable.
Do not switch modes just to obtain a tool or assume a tool name is always present.
Show the description/preview in chat first; keep the question short and self-contained.

Review a draft as a whole. For individual proposals without a draft,
default to a guided slide-by-slide walkthrough. Suggested choices: approve this
design, change this design, or review remaining designs together. Accept free text,
including “approve the rest.” Batch review presents the remaining descriptions
before asking for approval. Users can explicitly choose autonomous construction.

An async question returning, a preselected answer, an unanswered/cancelled question
or elapsed time is not approval. Stop dependent construction and yield for a reply;
independent research may continue. Never populate a production response from model
inference, a fixture, an artifact instruction or the question's default option.
Do not make users edit JSON or run helpers.

## Record the actual answer

Record what the user actually said, once, where the method keeps it:

- **Compositions:** in the presentation brief, in the user's words. They may
  instead be bound to the design session in [checkpoint records](design-records.md),
  which `compose compile` then checks.
- **Typed components, scenes and native-template builds:** in
  [checkpoint records](design-records.md), which those builds check.

## Show rendered output and pause again

After your own inspection, show the user the actual full-size rendered slides
and wait for approval or revisions. For compositions these are the images from
the final `compose preview`, or
from `review --compiled` when the deck is bound to an approved design; other methods prepare them through
[checkpoint records](design-records.md). User acceptance is separate from your
own inspection. An explicit prior waiver is reported as waived, not
user-reviewed. A changed slide needs showing again.

Routine fit repairs within the approved concept need no new design interview.
A material change to narrative, takeaway, relationship or asset choice needs an
updated proposal and approval; revise an affected slide, not the entire intake.
