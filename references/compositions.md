# Compose slides

Use after an approved [draft](draft.md) or [per-slide proposal](proposal.md).
Keep the request, audience, delivery, direction and actual approval in
`presentation-brief.md`. For a visual match follow [recreation](recreate.md).

```sh
node scripts/harness-slides.mjs compose contract --brand brand-contract.json
node scripts/harness-slides.mjs compose layouts --brand brand-contract.json
```

Read the contract once for fields and brand limits. Plan from the content area,
title lines, role line heights, gaps and padding. Use the template's cover,
section breaks for long decks and closing layout. Fill each `pictures: 1` slot
with `picture` or choose `pictures: 0`. Keep content on the default layout.

## Direction and brief

Set one `direction`. Start panels at `neutral`. Reserve `focal` for the named
point alone, including when choosing text and arrow colors. Use ink for arrows.
Give each supporting fill a consistent job in `meanings`. Above ten content
slides, use two or three meanings to avoid `no-meanings`. Describe any recurring
device and its purpose in `motif`. Use brand roles for sizes, fills and ink.

Use [design](design.md) to write a claim title, count real units and choose
the relation. Record only the brief, e.g.
`"brief":{"relation":"order","focal":"step_three","rhythm":"dense"}`.
Name one focal node unless comparing equals. Alternate information (`dense`)
with pauses (`breathing`) or structure (`anchor`). Four dense slides in a row
trigger a finding.

Open just the matching [gallery example](gallery.md). Show the relationship
with native objects. Use `stack` for reading order or comparisons, `grid` for
peers, `free` for maps and intersections, `ring` for 3–8 steps around an optional
`hub`. Use `spacer` for deliberate gaps and arrow labels. A `table` compares
short exact values. A `chart` shows their pattern. For scaled custom bars,
place labels beside empty boxes.

## Wording and visual hierarchy

- Keep each approved sentence whole in one node or in notes beside the diagram.
  Use approved `parts` as separate labels. Without parts, labelled cards can
  express dependency. Pass `--outline outline.json` or an outline `--project ROOT`
  to catch split points, which block reading decks and flag live ones.
- Keep delivery-specific body type. Widen, restructure, split or shorten within
  approval before a word breaks. Reserve `label` for headings, `caption` for
  sources and caveats, `quote` for a statement and `metric` for one number
  beside body-size context. See [code spans](code-spans.md) when needed.
- Top-align card content unless every peer has equal copy. Use `tint` or `bar`
  for support, `solid` for focus and `outline` for boundaries or empty states.
  Respect tint restrictions. Mark secondary items `muted`, meaningful absences
  `struck` and broken items `failed`. Omit irrelevant absences. Avoid ASCII
  diagrams and hand-drawn strikeouts.
- Budget space consistently for slide-level `subtitle`, `caveat` and a
  reader-facing `source`. Keep evidence IDs in `sources` and internal IDs in
  `provenance`. Give every content slide `notes` with narration and evidence.
  Compilation appends provenance automatically.

## Assets

Search brand icons. Lead cards with distinct labelled icons or badges if
unavailable. Keep one meaning per icon. Prefer high-contrast `plain` or `outline`
on filled cards, subject to brand rules.

Use `assets icon ICON_ID --id ASSET_ID --brand brand-contract.json` for approved
icons and `assets status` for IDs. Reference `asset:ID` on image, icon or picture.
Run `assets check --project DIR --design-project DIR` before a design-bound
build. Resolve findings. Pass `--asset-project DIR` for separate assets.

## Build, look, fix

```sh
node scripts/harness-slides.mjs compose compile --file composition.json --brand brand-contract.json
node scripts/harness-slides.mjs compose compile --file composition.json --brand brand-contract.json --output NEW_DIR
node scripts/harness-slides.mjs compose preview --file NEW_DIR --output NEW_PREVIEW_DIR
```

Add `--design-project` to compile and preview for approved `intent`
([records](design-records.md)). Use `--project ROOT` to register builds inside
an outline project.

Work in threes. Check together without `--output`, fix the named nodes using
line and height diagnostics, then write a fresh build and preview once. Use
`--slide SLIDE_ID` for one slide. Inspect each native image for readability,
balance, crossings, unintended repetitions and misleading emphasis. Start with
blockers in `repair`. Inspect revisions before continuing. After two revisions
per slide, log remaining concerns for [final review](compose-deliver.md).

Use `--renderer local` with LibreOffice when Google is unavailable. [Drive
preview URLs](google-slides.md#preview-pool) can be replaced. Cached renders
prove neither live state nor acceptance. Recheck receipts and critique the
exact final build.
