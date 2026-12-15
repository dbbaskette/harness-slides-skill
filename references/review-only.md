# Review a deck without changing it

For "review my deck". Export a Google deck first ([Drive](google-slides.md)).

```sh
node scripts/harness-slides.mjs review --file deck.pptx --output NEW_REVIEW_DIR
```

This needs LibreOffice and Poppler. Without LibreOffice, `--renderer google` draws
it instead: that uploads the deck to the user's Google Drive, so ask first. Open
every image at readable size, then look at the deck as a whole. For each slide ask:

1. After three seconds, is the point clear, and is it the title's claim?
2. Does the eye land first on what carries the point?
3. Is there one clear emphasis, or none where the slide compares equals?
4. Does every element support the title?
5. Is each label inside or beside what it names?
6. Is the space balanced, with nothing stranded, crowded, clipped or overlapping?
7. Does it match its neighbours in style, and differ in layout unless compared?
8. Does every image and icon explain something?

Also check that claims have sources and that text is readable on its fill.
Report in chat, worst first: slide number, what you saw, why it matters and the
fix. Call a misleading or unreadable point critical, a clear weakness major and
the rest minor. Name slides that work. Say what you could not judge, such as
facts or live links. Offer the fixes as [scoped edits](editing.md) or a redesign.
