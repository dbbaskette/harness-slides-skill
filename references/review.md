# Render, inspect, repair

| Built with | While building | Before delivery |
| --- | --- | --- |
| [Compositions](compositions.md) | `compose preview` per batch, as compositions says | [Deliver](compose-deliver.md): `compose preview` of the whole build, every image opened and critiqued. With an approved design, also `review --compiled` and [native critique](native-critique.md)'s assessment. Nothing else is required unless a PDF export or an editability check was asked for |
| Typed components or scenes | Render each changed slide | This page, plus [font screening and critique](quality.md) |
| Native template tools | Render each changed slide | This page, plus [native critique](native-critique.md) |
| Scoped edits to an existing deck | Render each changed slide | This page; compare with the source |
| [Recreation of a source](recreate.md) | Render each slide beside its source page | Compare every slide with its source page; count nodes and arrows |

Inspect each built/changed slide while its design context is fresh. View the
rendered pixels: rendering alone is not an inspection. Fix clipping, overlaps,
wrapping, awkward spacing, contrast and missing artwork. Check content, notes,
links, diagram relationships and editability separately. The tiny grey "HS" at
the bottom right of built slides is the intentional Harness Slides mark: keep
it, do not report it, and never add it to a deck the user brought.

For new decks, redesigns and full reworks, compare even distant slides
for repeated layouts that obscure different stories. Check the planned icon
IDs against the renders and remove stray authoring labels. Then check each slide's composition against
its own takeaway, relationships and evidence. Reconsider inherited lists or
grids when a diagram, image, meaningful icon, color grouping, chart or plain text
would communicate that slide better. Numbers must convey useful order or
reference. Repair within the agreed editing scope.

For PPTX, rendering needs LibreOffice (`soffice`) and Poppler (`pdftoppm`,
`pdfinfo`). Fonts and LibreOffice differences can affect fidelity; verify in the
intended editor. Unchanged slides are reused from verified cached renders.

```sh
node scripts/harness-slides.mjs review --file deck-work/versions/v000001/build/deck.pptx --output deck-work/versions/v000001/build/review
```

For Google, add `--renderer google` to `review` to render through the Drive
preview pool ([Google Slides](google-slides.md)); do not substitute scene HTML.

Keep text selectable, diagrams as editable shapes/connectors/labels, and tables
as native cells. Embed PowerPoint chart data; retain required formulas/links.
In a disposable copy, change a title, move/relabel a diagram node, edit a table
cell and change a chart value for the object types present. If verification is
only structural or objects stay flattened, disclose the limitation; do not claim
full editability.

Compare delivered count/order, content, relationships, notes, links and hidden
status with the source within the agreed scope. Review requested exports too.
Master/theme/font changes require rechecking every affected slide. Complete final
coverage on the delivered revision: open every final image at readable size. Then
review deck consistency and rhythm. Repeated formats should be justified by
similar content, not copied from the first slide. Do not change a suitable
composition merely to manufacture variety.
After viewing, record real findings with the returned revision hash:

```sh
node scripts/harness-slides.mjs review --output ./review --mark 1,2 --revision HASH --note "Inspected at delivery size; findings and fixes..."
```

Use `--status unresolved` for remaining defects. Several reviewers can mark at
once. Any deck/revision change clears final coverage. Do not mark unseen slides as reviewed. Workspace status stays a
draft until its current artifact is reviewed; Google delivery also requires
reviewing the imported deck's Google preview. HTML previews and structural PASS
are not visual QA.

Use `workspace repair --project DIR --slide ID` for one slide's findings and
expected scene digest. After a repair, render affected slides and complete final
coverage of the deck.

Complete pixel inspection and creative assessment separately: judge the title
against actual evidence and the composition against the slide's intended
relationship. A bulk inspection note certifies neither creative quality nor user
acceptance. Then show the rendered deck and wait at
[the user-review checkpoint](design-walkthrough.md#show-rendered-output-and-pause-again).

## Export completeness

Run `delivery inspect --file scene.json --format pdf [--companion PATH ...]` for
requested PDF delivery. The report records scene/order, companion hashes, visible
URLs and notes/reference concerns; it is screening, not factual or access approval.
Judge whether essential explanation, reasoning and claim-changing caveats are
actually available in each delivered format. A PDF does not expose slide notes.
Keep important qualifications visible, or deliver the explicitly referenced
authorized companion and verify its contents and reader access. Missing material
keeps delivery unresolved. Preserve scoped wording/count/order; adding notes or
restructuring requires the existing scope.

Verify real hyperlink destinations and appendix coverage, exported count/order
and every final page's pixels. Native editability remains a separate check. A
dense legitimate reference appendix and a text-focused slide are valid; neither
needs artwork for approval. Save the completeness judgment with delivered hashes
and target revision. Changed scenes, companions, assets or exports need fresh
review of affected evidence.

Reusing earlier slide inspections (a studio, or an integration that opts in
with `--review-context`) follows [inspection reuse](review-reuse.md).
