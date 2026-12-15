# Build a long deck in parallel

Several workers each build a section of a composed deck at once. The lead
follows [lead a parallel build](parallel-lead.md); this page is the worker's.

## If you are a worker

Titles, claims, the direction and the slide order are fixed; how each slide is
drawn is yours. Read [design](design.md) and
[compositions](compositions.md), open the [gallery](gallery.md) example for
each relation you are drawing, and
run `compose contract --brand` for the sizes. Design each slide from what it
must make the audience understand, not from the nearest row of boxes. Keep the
brand's body size for this deck's delivery; a section that shrinks its text to
fit more in will not match the others. Write
only your section file, with the deck's `direction` copied unchanged and your ID
prefix on every node. Use only asset IDs that `assets status` lists. Do not copy
image files into a section. Place a recorded icon as `{type:icon,id,asset:ID}`.

Under an approved design, add `--design-project CONTENT --section` to each
`compile` and `preview`. A refusal names the slide that is missing, extra,
out of order, retitled or given a changed `intent`.
Give each slide speaker `notes`. Check with `compose compile` and no `--output`
until it fits, then preview your slides together and inspect every image. Name
your weakest slide and explain its observed defect or why it passes inspection.
Repair only observed defects, at most two revisions per slide. After each repair,
preview the changed revision and inspect every changed image. Return remaining
defects to the lead after that. Workers can preview at the same time. Drive
previews share the preview pool: pass the brief's `--pool-size`, and omit
`--file-id` or pass your latest `pool.receipt`. A refused receipt means another
preview took the file, so preview again.

If inspection finds no actionable defect and nothing changes, return the existing
inspected preview and its still-valid receipt; do not invent a fix or another
preview pass. A missing or refused receipt needs a fresh preview. The lead still
reviews the whole deck and completes its exact-revision review and user approval;
do not render or deliver the deck yourself.

Return the section file, the final preview directory, the preview's
`pool.receipt`, what you changed after looking, and anything you could not do.
