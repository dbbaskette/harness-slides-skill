# Draft the deck before building it

Use for new decks and full reworks. To retain a source's diagrams and layout,
follow [recreation](recreate.md) instead. Settle the story before drawing.

## Write the outline

```sh
node scripts/harness-slides.mjs outline contract --brand brand-contract.json
```

Omit `--brand` throughout for neutral live or reading defaults. Otherwise use
the brand limits at the end of the contract. Read it once for fields, examples,
word budgets and evidence rules. Allow about two minutes per live content slide.

Write one takeaway per slide. Count the real points, decide their relationship
and identify the focal point unless they carry equal weight. Keep each sentence
whole. Use `parts` for short diagram labels. The build may add no claims.
Include qualifications and a citation the audience can follow where needed.
Keep internal IDs in `provenance` and supporting evidence IDs in `sources`.
Write speaker notes with the source behind the claim.

## Check it and show it

```sh
node scripts/harness-slides.mjs outline draft --file outline.json --brand brand-contract.json --output draft.html
```

`draft` runs the outline checks, returns findings and writes a self-contained
page. For checks alone use `outline check` with the same inputs and no output.
Fix structure errors and address findings such as long titles, repeated claims
or dense runs. Open or send the whole page. Explain that the grey wireframes
show wording and order. Each slide gets a fresh design during the build.

Ask about claims, wording, order and emphasis. Revise the outline and rewrite
the same draft page. Follow the [walkthrough](design-walkthrough.md). Record
the person's actual approval in `approval`. Showing a draft alone never counts.

## Choose the look from real slides

When a brand supplies directions, use its `look samples` and `look choose`.
Show the samples, wait for the choice and keep the resulting outline with
`direction`, `house`, `layouts` and the person's words in `approval`. Skip this
only for a direction already approved for this deck. Confirm identity with a
cover if needed. Content slides still need their own layouts.

Without that workflow, reuse approved directions and artwork. For unsettled
treatment, emphasis or color roles, [compare looks on one slide](look-compare.md).
Skip settled choices. Choose for the user only with explicit autonomy and
explain the choice.

Presentation Studio and Training Studio host draft approval, look choice and
final acceptance. Preserve every checkpoint and bind the person's actual
answer to any engine design session.

## Start the build

Add the chosen direction, house rules, source `material` and template layouts
for cover, section and closing slides (`compose layouts`). Refresh the draft
to show the direction.

```sh
node scripts/harness-slides.mjs outline start --file outline.json --brand brand-contract.json --output NEW_DIR
```

Use the returned brand path for compilation. The project contains the opening,
section and closing slides, `parts.json`, briefs for groups of three or four
content slides, `presentation-brief.md` with the approvals and `project.json`
for history, Studio and resume.

Follow [compositions](compositions.md) in order or use a
[parallel build](parallel-lead.md). Merge with `compose merge`, register with
`compose compile --file composition.json --brand BRAND_FROM_START --output NEW_DIR_INSIDE_PROJECT --project PROJECT`,
then preview and review. Route any change to approved wording, claims or
slide order back through the outline.
