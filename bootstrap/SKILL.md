---
name: harness-slides
description: Create, redesign, edit and visually review editable Google Slides or PowerPoint decks from briefs, source documents or existing presentations, with optional brand add-ons.
---

# Harness Slides

Run the installed helper for new work.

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

For icon assessment or additions also use the installed runtime's
`references/icon-opportunities.md` and the selected brand's approved catalog.
