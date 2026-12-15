# Scoped editing and preservation

Inspect the source once, retain a working copy and record the selected scope.
Ask about editing freedom only if it is not already supplied. Never reconstruct
the whole deck for a small text/style change. Read [design](design.md) for redesign
work. This patcher changes text, alt text and titles, so it cannot apply a brand.

```sh
node scripts/harness-slides.mjs pptx inspect --file original.pptx --slide 3
node scripts/harness-slides.mjs pptx inspect --file original.pptx --slide 3 --object ID --json
```

Inspection reports stable slide IDs, object IDs, text, geometry and content
hashes. Build a patch with `sourceSha256` and operations containing `slide`,
`object`, `expectedHash` and `text`, `runs:[{index,text}]`, `alt` or `title`.
`text` needs an object with one native run. For rich text edit `runs`, so styles and
links remain. If the listing shows no `runs`, add `--json`. `index` starts at 0.
Always give `--json` a slide or object, since a whole deck is very long.

```sh
node scripts/harness-slides.mjs pptx patch --file original.pptx --plan patch.json --output revised.pptx
node scripts/harness-slides.mjs pptx compare --file original.pptx --after revised.pptx --allow changes.json
```

The patcher keeps unselected package parts byte-identical. `changes.json` lists
the authorized differences as `{slide,object,fields:[text|alt|title|structure]}`
and excuses nothing else. Failed preservation prevents delivery. Render any
successful patch to check wrapping. Never add the "HS" Harness Slides mark to a
deck the user brought.

Use the available native authoring tool for style/geometry changes beyond the
patcher's scope; retain an explicit change set and inspect before/after. The
comparison may flag harmless editor reserialization; review that evidence rather
than automatically expanding the allow-list.

## Polish: settle the near-misses, then say what changed

On every content slide look for peers that are almost aligned, almost the same
size or unevenly spaced: cards in a row with different tops or heights, text in
peer cards anchored differently, a content block that stops short of the margin
its title uses. Where `--help` lists `pptx align`, run the audit first:

```sh
node scripts/harness-slides.mjs pptx align --file original.pptx
node scripts/harness-slides.mjs pptx align --file original.pptx --output settled.pptx
```

Without `--output` it only reports. With it, only positions and sizes change:
rows share a top edge, columns a left edge, same-size panels one size and
near-equal gaps become equal. Tables, charts and attached connectors follow the
shapes they belong to. `review` entries are what geometry cannot decide (mixed text
anchors, unequal card widths, a move that would cover another shape): judge and fix
those by hand. Then render and look at every changed slide.

Every edit to an existing deck ends with a slide-by-slide summary the person can
check against the deck, shown in the reply and saved beside the work:

```sh
node scripts/harness-slides.mjs pptx changes --file original.pptx --after revised.pptx --output changes.md
```

It covers objects, tables, chart data, links, pictures, speaker notes, hidden slides
and layouts, not document properties. Add what you saw and left alone, and why (a text edit, a colour decision, the same
in the source). On older runtimes write the same summary by hand.

For template inspection or composition, load [template reuse](templates.md).

## Slide roles and icons

Preserve the role of each existing slide. The first slide in an excerpt can be
content; neither its position nor a short title makes it a cover. Repair its
heading within scope. Add a separate cover only when authorized, retaining the
existing content slide. Do not trade content for title-slide chrome.

When the request includes icon assessment/additions, use the scoped
[icon opportunities](icon-opportunities.md) pass before patching. Preserve native
labels, ordering, and business imagery; review the approved glyphs in context.
