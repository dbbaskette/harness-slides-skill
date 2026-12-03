# Deliver a composed deck

The final review for a composed deck, after every slide is built and inspected
with [compositions](compositions.md).

```sh
node scripts/harness-slides.mjs compose render --file NEW_DIR --output deck.pptx
node scripts/harness-slides.mjs drive import --file deck.pptx --name TITLE
```

Before delivering, run `compose preview` on the finished build without
`--slide`. Beside the slide images it writes `contact-sheet.png`, every slide
numbered on one sheet, and `critic.json`, eight yes-or-no questions to answer
for each slide.

**Have it reviewed by someone who did not draw it.** Where the harness runs
subagents, hand one the preview directory and nothing else. It reads
`critic.json`, looks at the contact sheet and then each image, and answers the
questions; it sees what is on the slide, not what was meant. Where there is no
subagent, answer them yourself and record the reviewer as `author`.

```sh
node scripts/harness-slides.mjs compose critique --file PREVIEW_DIR --assessment critique.json
```

Fill the `answer` template from `critic.json`: `slides` must list every slide
once with eight boolean `answers` and a slide-specific inspection `note`. Every
false answer needs a matching finding; true answers have none. An all-pass review
still answers every question. The command verifies the actual deck and image
hashes. Legacy packets need a new preview; missing/changed artifacts cannot be
certified by an empty findings list.

Each no is a finding: `critical` when the slide misleads or its point cannot be
found, `major` when it is clearly weaker than it should be, `minor` otherwise.
The critique also names the three weakest slides; this ranking focuses inspection,
not a mandatory change to each slide. A clean inspected build needs no invented
repair or extra preview. Current artifact hashes and receipts must still match,
and the whole-deck review and user checkpoint below still apply.
A critical finding blocks delivery. Fix the critical and major findings in one
pass, preview again and have the new render critiqued; undo a fix that causes a
new finding. A reviewer does not change brand colors or what a slide says.

When the deck is bound to an approved design, review the build against it
as well: `review --compiled NEW_DIR --output REVIEW --design-project CONTENT`.
It renders `REVIEW/deck.pptx` and asks, for each slide, whether the visual
teaches what the design approved. `review --output REVIEW --packets`
returns every slide's picture and criteria in one call. Inspect each image
and mark it, answer every criterion with `review --assessment`, then
`design present` the review. Without LibreOffice, add `--renderer google`
to `review --compiled`: it renders through Google Drive, and the reviewed
deck is still `REVIEW/deck.pptx`. Deliver `REVIEW/deck.pptx`. The
independent `compose critique` still applies.

Note what was found and fixed in `presentation-brief.md`, with the deck hash the
preview returns. Then show the user the contact sheet and the images and wait, as
[the walkthrough](design-walkthrough.md#show-rendered-output-and-pause-again)
describes. The preview file and the delivered file are imports of the same
build.

With a native brand template, titles use layout placeholders. Neutral decks use
editable titles and neutral layouts. Both use the same writer for native groups,
attached/routed arrows, tables and charts. Google import preservation still needs
live acceptance for the actual deck; fixture/package checks do not establish it. Read
[review](review.md) for a design-bound review, a requested PDF export or an
editability check.

Hyperlinks are not available in compositions yet. A chart is written as a
native chart with its own workbook, so its data can be edited in PowerPoint.
What Google Slides makes of it on import has not been checked; for a deck
going to Google Slides, look at each chart in the Google preview.
