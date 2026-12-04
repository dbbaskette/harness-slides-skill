# Render, inspect, repair

| Built with | While building | Before delivery |
| --- | --- | --- |
| [Compositions](compositions.md) | `compose preview` after each batch of up to three slides; inspect every changed image | [Deliver](compose-deliver.md): `compose preview` of the whole build, every image opened. With an approved design, also `review --compiled` and [native critique](native-critique.md)'s assessment. Nothing else is required unless a PDF export or an editability check was asked for |
| Typed components or scenes | Render each changed slide | This page, plus [font screening and critique](quality.md) |
| Native template tools | Render each changed slide | This page, plus [native critique](native-critique.md) |
| Scoped edits to an existing deck | Render each changed slide | This page; compare with the source |
| [Recreation of a source](recreate.md) | Render each slide beside its source page | Compare every slide with its source page; count nodes and arrows |

Inspect each built/changed slide while its design context is fresh. A reviewer
must actually view the rendered pixels; rendering alone is not an inspection.
Fix clipping, overlaps, wrapping, awkward spacing, contrast and missing artwork.
Check content, notes, links, diagram relationships and editability separately.

For new decks, redesigns and full reworks, check each slide's composition against
its own takeaway, relationships and evidence. Reconsider inherited lists or
grids when a diagram, image, meaningful icon, color grouping, chart or plain text
would communicate that slide better. Numbers must convey useful order or
reference. Assets should explain the content, and grouping should clarify real
relationships. Repair within the agreed editing scope.

For PPTX, rendering needs LibreOffice (`soffice`) and Poppler (`pdftoppm`,
`pdfinfo`). Font availability and LibreOffice differences can affect fidelity;
verify in the intended editor. The helper renders a PDF once and rasterizes
changed slides. Fingerprints include related masters/assets; cached renders are
reused only with matching renderer/font signatures and verified image hashes.

```sh
node scripts/harness-slides.mjs review --file deck-work/versions/v000001/build/deck.pptx --output deck-work/versions/v000001/build/review
```

For Google, prepare actual native previews or use a connector's full native
preview manifest. Do not substitute scene HTML. A manifest needs presentationId,
revision, renderer, expectedSlideCount and all slides `{id,title,hidden,image}`.
The thumbnail command covers every API-visible slide; verify skipped/hidden
status in the editor when relevant.

```sh
node scripts/harness-slides.mjs google previews --file-id ID --output ./native-previews
node scripts/harness-slides.mjs review --previews ./native-previews/native-previews.json --output ./review
```

Keep text selectable, diagrams as editable shapes/connectors/labels, and tables
as native cells. Embed PowerPoint chart data; retain required formulas/links.
Google charts need accessible backing Sheets. In a disposable copy, change a
title, move/relabel a diagram node, edit a table cell and change a chart value
for the object types present. If verification is only structural or objects stay
flattened, disclose the limitation; do not claim full editability.

Compare delivered count/order, content, relationships, notes, links and hidden
status with the source within the agreed scope. Review requested exports too.
Master/theme/font changes require rechecking every affected slide. Reuse unchanged
iteration evidence, then complete final coverage on the delivered revision.
Open every final image at readable size. Then review deck consistency and rhythm:
keep theme and narrative coherent while checking that repeated formats are
justified by similar content, rather than copied from the first slide. Do not
change a suitable composition merely to manufacture variety.
After viewing, record real findings with the returned revision hash:

```sh
node scripts/harness-slides.mjs review --output ./review --mark 1,2 --revision HASH --note "Inspected at delivery size; findings and fixes..."
```

Use `--status unresolved` for remaining defects. Any deck/revision change clears
final coverage. Do not mark unseen slides as reviewed. Workspace status stays a
draft until its current artifact is reviewed; Google delivery also requires a
fresh native revision check. HTML previews and structural PASS are not visual QA.

Use `workspace repair --project DIR --slide ID` for a compact repair packet,
including only the selected slide, findings and expected scene digest. After a
repair, build/render affected slides and complete final coverage of the deck.

Complete pixel inspection and creative assessment separately, then show the rendered
deck and wait at [the user-review checkpoint](design-walkthrough.md#show-rendered-output-and-pause-again).
A bulk inspection note alone does not certify creative quality or user acceptance.
Use technical findings to target repairs, then judge the title against actual
evidence and the composition against the slide’s intended relationship.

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

A studio may reuse a prior clear slide inspection only when verified native
render fingerprints, pixels, shared dependencies and order still match. Inspect
changed slides and their neighbors, check the current whole-deck contact sheet,
and retain explicit per-slide coverage with reuse provenance. This carries no
user approval. Missing or mismatched evidence requires fresh inspection.

## Focused draft iteration

An integration may opt in with `review --file deck.pptx --output DIR
--review-context context.json`. The local context has schema 1 and nonempty
`brand`, `fonts`, `layout` and `questions` identity strings. Change an identity
when its inputs or review recipe change. Keep the file with the project.

`draftPending` lists the slides needing inspection; `reusableInspections` lists
traceable earlier checks. Each reuse binds the exact pixels, native content,
renderer/fonts, context, slide order, immediate neighbors and design prompt.
Changed brand/global design, fonts, review questions or order expands the scope.
`--refresh` discards draft reuse. Existing calls retain revision-based behavior.

Inspect pending slides at full size and mark them. Then inspect the exact whole
deck for consistency and run `review --output DIR --finalize --revision HASH
--note TEXT`. This separate revision-bound consistency receipt is required for
readiness in the opted-in flow; creative assessment is still required when the
review has one. Retained inspection evidence never carries user approval.
Rendering one changed slide still converts the source deck to PDF; only the
invalidated pages are rasterized. Synthetic call counts are not live-model or
end-to-end rendering speed measurements.
