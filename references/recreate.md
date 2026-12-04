# Recreating a source

When the task is to recreate a source ([intake](intake.md)'s Recreate), its page is
the design and the proposal: no draft outline, no look samples. Build it with
[compositions](compositions.md), but do not choose a relation: an outline holds
no layout, and a flow rebuilt from its points comes back as a row of cards.

1. **List what each page draws** before composing: every node with its words;
   every arrow with where it starts and ends, its style (solid or dashed) and its
   label; every group or band and what sits in it; what each legend color means.
2. **Place it as drawn.** Use a `free` container and give each node the position
   and size it has on the page, as fractions. Join every listed arrow with
   `connect`: `route: elbow` where several arrows meet one node, `style: dashed`
   where the source's line is dashed. A container holds at most 12 children; put a
   row or a band in a nested `stack` or `box` when a page has more.
3. **Add nothing.** No card around a node that had none, and no icon, heading or
   padding the source lacks. Give each legend color one brand role and keep it on
   every slide.
4. **Check against the list.** Render each slide beside its source page and count:
   every listed node and arrow is there, running the same way.

Build one slide, show it beside its source page, then build the rest.

Words that belong to no numbered page (a poster's heading, legend, tagline or
footnote) are kept too: on the slide they describe, or on a cover or closing the
user agrees to. A panel drawn around a whole page is the slide itself; do not
redraw it.

A dense page stays one slide. Export the contract for reading delivery. Where its
words still do not fit and the user has agreed to smaller type, set a node's text
in the brand's `label` or `caption` role before splitting the page, and say in the
report which slides use it. This is the only exception to keeping the body size.

Deliver as [a composed deck](compose-deliver.md).
