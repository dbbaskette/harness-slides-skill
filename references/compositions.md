# Compose slides

For new slides with a brand template or neutral defaults. You describe each slide's structure; the
compiler places it, fits the text and builds editable native objects. Get the
[draft](draft.md) approved first, or [the per-slide proposal](proposal.md)
where there is no draft, and decide what each slide must make the audience
understand before choosing its structure. The `direction`
and each slide's `brief` are the only record of those [design](design.md)
decisions that a composition needs. To recreate a source's look instead, also
read [recreating a source](recreate.md).

Keep a `presentation-brief.md` beside the composition: the request, audience,
delivery, the direction, and the user's actual approval of the per-slide design
in their own words.

```sh
node scripts/harness-slides.mjs compose contract --brand brand-contract.json
```

The contract defines every field, node and edge; this page says how to choose
among them. With `--brand` it ends with that brand's sizes: the content area, how many
lines a title holds, gaps, padding and the height of a line in each text role.
Plan fit from those numbers before compiling.

## Decide the deck's direction once

Before the first slide, write a `direction` for the whole deck:

| Field | Decide |
| --- | --- |
| `focal` | The one color that means "look here" |
| `neutral` | The panel color everything else starts as |
| `meanings` | What each other color stands for, such as one product or one state |
| `motif` | One recurring device and the job it does, if the deck has one |

Every slide then follows it. A color in `meanings` keeps that meaning on every
slide; never borrow it for decoration. Give a deck of more than about ten slides
two or three meanings, such as each product compared or a state; until it has
them, cards may take the brand's supporting colors and `preview` reports
`no-meanings`. Nothing uses the focal color except the one node a slide names as
its point: not another box, not text, not an arrow. Arrows are drawn in an ink
color. There is no limit on how many fill colors a slide uses; each one has to
be in the direction, with a meaning. Text and icons may use the brand's ink and
on-color roles freely.

## Give every content slide a brief

```json
"brief": {"relation": "order", "focal": "step_three", "rhythm": "dense"}
```

1. **The title is the claim**, a sentence the slide then supports, short enough
   for the brand's title lines; most allow one. **Count the real units** from
   the content, never from a layout.
2. **Name the relation between them.** It decides the form:

| Relation | The parts are | Draw it as |
| --- | --- | --- |
| `order` | steps in sequence | nodes joined by edges, chevrons, or steps stacked in a column |
| `dependency` | things that rely on or feed each other | nodes joined by edges, or labelled cards in reading order |
| `hierarchy` | levels, parents and children | edges, nested boxes or stacked layers |
| `membership` | a group and its members | a box holding two or more members |
| `contrast` | things compared | side by side |
| `parallel` | peers of equal standing | a grid, or a row or column of like nodes |
| `overlap` | things that share a part | intersecting shapes |
| `quantity` | a number that matters | the `metric` text role, with its context |
| `none` | words best read directly | text, a quote or an image |

3. **Name the focal node**, the box or text that carries the claim; the
   compiler colors it. A slide that compares equals may have none.
4. **Tag the rhythm:** `anchor` for structure, `dense` for information, `breathing`
   for a pause. Content slides default to dense; cover, section and closing slides
   are anchors. Four dense slides in a row is a finding.

`compile` refuses a relation that is not drawn, a second node in the focal color,
and a fill outside the direction. Choose `none` when the words really are
enough; do not draw a diagram to satisfy the rule. Otherwise show a sequence, a
dependency or a hand-off with nodes and edges, not a sentence that describes it,
and ownership with regions.

## Design each slide from its content

There are no slide types to pick from; build the structure the content needs.
A `stack` reads in order or side by side, a `grid` holds peers of equal weight,
`free` places by position (a map, an overlap, [a source's diagram](recreate.md))
and a `ring` puts three to eight things in order around an optional `hub`. Use a
`metric` for the one number a slide is about, a `table` to compare a few exact
values, with cells of a few words and never sentences, and a `chart` when the
shape of the numbers is the point. A `spacer` is deliberate empty space and room
for an arrow label.

Supporting cards are `tint` or `bar`, filled in the color of what they stand
for; keep `solid` for the point of the slide and `outline` for a boundary, such
as a zone or a level, or for something empty or secondary. Let the one solid
shape be the thing to look at. A slide of thin outlined boxes reads as a
wireframe, and a big outlined box with two lines in it reads as empty. Lead a
card with its icon, or a badge where the brand has no icons. Under a direction a
`fill` is still one of its meanings.

A card's content starts at the top. Centre it only when every card in a row
holds the same amount of text, or their icons and headings stop lining up. For
bars drawn to scale use empty boxes and put the labels beside them.

The [gallery](gallery.md) has one finished example for each relation. Let the
content choose the structure. Repeat a layout when two slides hold the
same kind of content or are meant to be compared, not because the last slide
used it.

## Labels on nodes, sentences whole

A diagram node carries a short label: "Base backup", "Zone A", "Primary". An
approved point's sentence stays whole, in one text or card, or in the notes
beside the labelled diagram. Never spread one sentence across several nodes.
An outline point may list `parts`, short labels approved for separate nodes.
Without them, use labelled cards, which also draw a `dependency`.

When the build knows the outline, `compile` refuses a reading deck whose
point is split across nodes and a live deck's preview reports it: pass
`--outline outline.json`, or `--project ROOT` for a project made by `outline start`.

Read [code in slide text](code-spans.md) before writing a code span.

Show a state, not a drawing of one: `muted` for something present but
secondary (a default, an optional part, background), `struck` for something
absent or ruled out when the absence is the point (no replicas, a rejected
option), `failed` for something that broke (a lost zone, a failed check). Leave
a thing out when its absence says nothing. A brand that forbids tints gets only
its own colors. Never type `- - >` or box-drawing characters, and never draw
lines across words to cross them out. When `compile` refuses a word wider than
its line, which a renderer would break mid-word, widen the node or shorten the
word.

Give every content slide `notes`: what the presenter says, and the source
behind the claim. A deck presented live without them gets a `no-notes` finding.

## Slide furniture

`subtitle` (the section, or the question the slide answers), `caveat`, `source`
and `provenance` are set on the slide, so they sit in the same place on every
slide. Each takes its height from the canvas, so use the ones a slide needs.
Decide once which of them every slide in the deck carries, and keep to it.

## Brand roles and the type range

Colours and type sizes are the brand contract's role names. The contract text
lists them; raw colours and font sizes are refused.

Text with no `textRole` takes the body size the brand sets for how this deck is
delivered: larger for a live talk, smaller for reading. Keep it. Text is never
shrunk to fit, and you do not step down to a smaller role to make content fit;
cut words, split the slide or restructure. The exception is a recreation whose
user has agreed to smaller type (see [recreating a source](recreate.md)). A live
deck whose slides are set in the reading size is a defect, and `preview`
reports it.

A slide set in one size has no first thing to look at. The smaller roles are
for what they name; use the range:

- `metric` for the one number a slide is about, with its context beside it in
  the body size.
- `quote` for a statement that is the point of the slide.
- `label` for the heading of a card or a group, the body size for what is
  read, `caption` for a caveat or a source.

One large element and a few supporting ones reads better than six items of
equal weight. A role's own color gives way to plain ink when the deck's
direction has given that color a job, and takes the focal color when the node
is the slide's point.

## Icons and pictures

Search the brand's icon library for icon IDs. Name a recorded image or icon by
its asset ID: `{type:image,id,asset:ID}`, `picture:{asset:ID}` or
`{type:icon,id,asset:ID}`. Record an approved icon with `assets icon ICON_ID
--id ASSET_ID --brand brand-contract.json`; `assets status` lists the IDs.
Compile with `--asset-project DIR` when the assets are not in the design project.
Before building a design-bound deck, run `assets check --project DIR
--design-project DIR` and resolve what it reports.

On a filled card give an icon the `plain` or `outline` style in a color that
reads on the fill. Follow the brand's own icon rules where it has them. An icon
needs its label beside it, stands for one thing throughout the deck, and is not
repeated across the cards of one slide; `preview` reports each of these.

## Cover, section and closing slides

A deck is more than content slides. Open with the template's cover, break long
decks into sections and close with its closing slide, choosing from:

```sh
node scripts/harness-slides.mjs compose layouts --brand brand-contract.json
```

Content slides stay on the default layout. A layout listed with `pictures: 1`
has a slot for a photo: fill it with `picture`, or it renders as an empty panel.
Without a picture choose a layout with `pictures: 0`.

## Build, look, fix

```sh
node scripts/harness-slides.mjs compose compile --file composition.json --brand brand-contract.json
node scripts/harness-slides.mjs compose compile --file composition.json --brand brand-contract.json --output NEW_DIR
node scripts/harness-slides.mjs compose preview --file NEW_DIR --output NEW_PREVIEW_DIR --slide SLIDE_ID
```

Without `--output`, `compile` only checks and writes nothing. One run lists every
problem it can find on every slide: broken rules, parts that do not fit, unknown
icons and layouts. A fit failure names the node and says how many lines the
text runs to and how many fit; for a column it lists what each part needs. Fix
each one by editing the node it names; do not rewrite the file. When it fits,
the result shows how much of each slide's height the content needs. Then add
`--output`.

`preview` returns native images with findings, and `repair` groups each slide's
warnings and errors, blocking slides first, for the next round of fixes. A
reused verified render copies no critique or user approval, and a cached local
render does not verify a live deck's current state. Drive previews reuse a pool
of Drive files, so a returned `url` lasts only until a later preview takes that
file; [the preview pool](google-slides.md#preview-pool) covers receipts, pool
size and keeping a preview. Use `--renderer local` when LibreOffice is installed
and Google is unavailable.

Slides whose `intent` was approved through `design propose` compile and preview
with `--design-project`, as [checkpoint records](design-records.md) says.

Work three slides at a time: write three, check them with one `compile`,
render them with one `preview`, open the three images, revise, and move on.
A batch costs one round trip where three single slides cost three, and the
whole build renders in a few seconds either way. Look at each slide; if it
needs revising, revise it and look at the revision before the next batch. Two revisions is the limit for a slide:
after that, write down what still bothers you and move on. The final review
picks up the worst of them. Findings point at things to look at: an approved sentence split across nodes
(`split-point`, blocking in a reading deck), a source line that reads as
internal provenance, characters standing in for a drawing (`ascii-art`),
wording that describes a relationship
with nothing drawn, a layout repeated from the previous slide, an arrow that
could not be attached, an icon that blends into the card behind it, a weight
the content overrode, a deck with
no direction, a slide with no brief, a title that reads as a label. They are not approval, and no finding does not mean the
slide is good. A card that is mostly empty, a diagram crowded into a corner or
an arrow crossing a label are yours to see.

When every slide is built, [deliver](compose-deliver.md): the final review for a
composed deck.
