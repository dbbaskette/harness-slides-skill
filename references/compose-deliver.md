# Deliver a composed deck

Run [compose preview](compositions.md) on the finished build without `--slide`.
Give an independent reviewer only the preview directory where delegation is
available and permitted. Otherwise review as `author`. Inspect `contact-sheet.png`
and each native image. Compare layouts across the full sheet, including
nonadjacent slides. Redesign repeated boxes and arrows that hide different
relationships. Document the purpose of deliberate repetition. Check that
planned library icons appear consistently and internal draft labels stayed
out of visible copy. Log exceptions in the brief.

Copy the answer template in `critic.json` to `answers.json` and fill it. Include
each slide once, eight boolean answers, a specific inspection note and a matching
finding for each false answer only. A slide that compares equals needs no single
emphasis. Rank the three weakest slides even on a pass. Rate misleading or
unreadable points critical, clear weaknesses major and other issues minor.

```sh
node scripts/harness-slides.mjs compose critique --file PREVIEW_DIR --assessment answers.json
```

The command checks the deck and images are unchanged and writes `critique.json`.
Critical issues block delivery. Fix critical and major findings together,
preserve wording and brand, preview again and repeat critique. Revert fixes
that introduce defects. A clean inspection needs no invented changes.

For design-bound decks also run
`review --compiled NEW_DIR --output REVIEW --design-project CONTENT`
(add `--renderer google` without LibreOffice). Use `review --output REVIEW --packets`,
inspect and mark each image against the approved design, answer all criteria
with `review --assessment` and run `design present`. Deliver `REVIEW/deck.pptx`.

Log fixes and the preview deck hash in `presentation-brief.md`. Show the sheet and
images and [wait for acceptance](design-walkthrough.md#show-rendered-output-and-pause-again).
Otherwise deliver `PREVIEW_DIR/deck.pptx`, the exact file you critiqued. Do not
render it again.

For authorized [Google delivery](google-slides.md) use
`drive import --file PREVIEW_DIR/deck.pptx --name TITLE`. Check every
chart and confirm preservation live. Compositions lack hyperlinks. See
[review](review.md) for design checks, PDF or editability.
