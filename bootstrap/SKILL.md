---
name: harness-slides
description: Create, redesign, edit or review editable Google Slides or PowerPoint decks from briefs, documents, PDFs, posters or existing decks. For a named company brand, start with harness-brand if installed.
---

# Harness Slides

Run the installed helper for new work. For a new deck in a named brand, use the
`harness-brand` skill's `guidance start` instead.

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
