# Deliver a composed deck

Run [compose preview](compositions.md) on the finished build without `--slide`.
Give an independent reviewer only the preview directory where delegation is
available and permitted. Otherwise review as `author`. Inspect `contact-sheet.png`
and each native image.

Fill the `critic.json` answer template. Include each slide once, eight boolean
answers, a specific inspection note and a matching finding for each false
answer only. Rank the three weakest slides even on a pass. Rate misleading
or unreadable points critical, clear weaknesses major and other issues minor.

```sh
node scripts/harness-slides.mjs compose critique --file PREVIEW_DIR --assessment critique.json
```

Require current deck and image hashes and receipts. Regenerate legacy packets.
Critical issues block delivery. Fix critical and major findings together,
preserve wording and brand, preview again and repeat critique. Revert fixes
that introduce defects. A clean inspection needs no invented changes.

For design-bound decks also run
`review --compiled NEW_DIR --output REVIEW --design-project CONTENT`
(add `--renderer google` without LibreOffice). Use `review --output REVIEW --packets`,
inspect and mark each image against the approved design, answer all criteria
with `review --assessment` and run `design present`. Deliver `REVIEW/deck.pptx`.

Log fixes and preview deck hash in `presentation-brief.md`. Show the sheet and
images and [wait for acceptance](design-walkthrough.md#show-rendered-output-and-pause-again).
For unbound work render the same build with
`node scripts/harness-slides.mjs compose render --file NEW_DIR --output deck.pptx`.
For authorized [Google delivery](google-slides.md) use
`drive import --file deck.pptx --name TITLE` on the reviewed file. Check every
chart and confirm preservation live. Compositions lack hyperlinks. See
[review](review.md) for design checks, PDF or editability.
