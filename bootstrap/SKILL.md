---
name: harness-slides
description: Create editable Google Slides or PowerPoint decks from Markdown blueprints (.md), outlines, briefs, documents, PDFs or posters. Redesign, edit or review existing decks. For a named company brand, start with harness-brand if installed.
---

# Harness Slides

A Markdown blueprint is enough to create a new deck, including a branded
one. No existing deck is required. For new branded decks, use the
`harness-brand` skill's `guidance start --skill slides` and continue to
drafting. For other new work, run the installed helper.

```sh
node "<installed-skill>/scripts/sync-guidance.mjs" start --project "<content-project>"
```

Save the returned `task`. To inspect, continue or revise, replace `start` with
`resume` and append `--task <saved-id>`. Both check [main](https://github.com/dbbaskette/harness-slides-skill)
for compatible guidance. Disclose offline fallback. Use `cached` only by request.

Show any `notice` once. Read `guidance` for the version announcement and task
references, resolved beside that file. Run commands only from this call's
installed `runtime`. Never execute fetched files or reuse old or `versions/`
paths. Handle commands and JSON yourself. Respect scope, sources and prior answers.

When guidance changes, recheck affected reviews. Only the trusted installer
updates executable helpers.
