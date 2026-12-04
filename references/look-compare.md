# Compare looks on one slide

An optional step from [the draft](draft.md), when a treatment, emphasis or
color-role choice remains open and no brand add-on supplies directions.

1. Pick one content slide that will show the look well: one with a relation to
   draw and a point to mark.
2. Build that slide two or three ways, each as its own one-slide
   [composition](compositions.md) with its own `direction`: one safe, one
   bolder, one unexpected. Keep the title, points and caveat as approved and
   vary the look: the focal color and the neutral, solid, outline or bar
   cards, the icon style, how much the one large element dominates, and
   whether a slide carries its section as a subtitle. Where the harness runs
   subagents, give each look to a worker.
3. Preview each, then put the renders on one sheet and show it with a line on
   what differs. Ask which they want, and wait.
4. Their pick becomes the outline's `direction` and `house` style. Add what
   they said to the outline's `approval`.

```sh
node scripts/harness-slides.mjs compose sheet --image A/slide-01.png --image B/slide-01.png --image C/slide-01.png --output looks.png
```

Keep the returned preview ID for each look. Google previews preserve prior files;
a later call validates the ownership/version receipt and returns a fresh ID.
