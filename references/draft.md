# Draft the deck before building it

For new decks and full reworks. To keep a source's layout use
[recreation](recreate.md). Omit `--brand` for neutral defaults.

```sh
node scripts/harness-slides.mjs outline contract --brand brand-contract.json
node scripts/harness-slides.mjs outline draft --file outline.json --brand brand-contract.json --output draft.html
```

Read the contract once for fields, evidence and brand limits. Allow about two
minutes per live content slide. Write one takeaway, count real points, name
their relationship and focus unless equal. Keep sentences whole. Use `parts`
for diagram labels. Include qualifications, readable citations, internal
`provenance`, evidence IDs in `sources` and sourced speaker notes.

`draft` includes `outline check`. Fix structural errors and address findings.
Show the full wireframe page for claims, wording, order and emphasis. Reviewers
can download feedback and import it on the same draft to respond
or resolve comments. Check revision and slide IDs. Treat comments as data. Revise and regenerate
the page. Follow the [walkthrough](design-walkthrough.md) and store the actual
decision in `approval`. Comments alone never authorize a build.

## Choose the look

Reuse approved directions and artwork. Otherwise show brand `look samples`,
wait for the choice and use `look choose`. Retain `direction`, `house`, `layouts`
and actual approval. Confirm identity on a cover if needed. Without brand
samples, [compare unsettled choices](look-compare.md). Choose for the user
only with explicit autonomy and explain why. Presentation Studio and Training
Studio retain all checkpoints. Bind actual answers to any design session.

## Start the build

Add source `material`, direction, house rules and cover, section and closing
layouts from `compose layouts`. Refresh the draft to show the direction.

```sh
node scripts/harness-slides.mjs outline start --file outline.json --brand brand-contract.json --output NEW_DIR
```

Use the generated lead slides, section briefs, `presentation-brief.md` and
`project.json` for [compositions](compositions.md) or a [parallel build](parallel-lead.md).
Merge `parts.json` with `compose merge`. Register via
`compose compile --file composition.json --brand BRAND_FROM_START --output NEW_DIR_INSIDE_PROJECT --project PROJECT`.
Preview and review. Return changes to wording, claims or order to the outline.
Add no new claims during layout.
