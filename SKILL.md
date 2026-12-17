---
name: harness-slides
description: Create editable Google Slides or PowerPoint decks from Markdown blueprints (.md), outlines, briefs, documents, PDFs or posters. Redesign, edit or review existing decks. For a named company brand, start with harness-brand if installed.
---

# Harness Slides

At start or resume announce “Using Harness Slides v<runtimeVersion>”. Read
references here. Run helpers only from this session's returned **runtime**
(`node scripts/harness-slides.mjs version` checks it offline).
Keep work in the user's project and leave the installation unchanged.

Own story, design, commands and JSON unless supplied. On bare invocation offer
create, edit, preview, resume/restore or review/export. Ask only for missing
material decisions. Resolve local prerequisites within scope. Respect provider
and external permissions. Default to Google Slides via editable PPTX import.
Honor PowerPoint requests. Use one selected brand contract or template, or
neutral defaults.

Start [usage tracking](references/usage.md) on the content project before
analysis. Mark stage changes, and report measured tokens and gaps at delivery.

## Load only the current step

A request to turn Markdown (`.md`) into slides starts a **new deck**, even
when the user names a brand. Read the blueprint and [draft](references/draft.md)
from it. Do not ask for an existing PowerPoint or Google Slides deck.

For every new deck or redesign, run the [creative pass](references/design.md)
before building. Preserve the message and explicit art direction. Design the
visuals independently of Markdown formatting. Search and preview the approved
[icon library](references/icon-opportunities.md) for meaningful concepts,
use matching icons and review the whole deck for repetitive layouts.

For changes to an existing deck, confirm scope and slides via
[intake](references/intake.md) and work on a copy. Use compact inspections,
selected records and `--help COMMAND`.

| Task | Guidance |
| --- | --- |
| New deck in a named brand | Unless the start returned `brand`, start over with the `harness-brand` skill: `guidance start --skill slides --project DIR --brand ID` |
| New or full rework | [Draft](references/draft.md) and [walkthrough](references/design-walkthrough.md) for story and look |
| Content-preserving redesign | [Design](references/design.md), [proposal](references/proposal.md) and walkthrough |
| Recreate source appearance | [Recreate](references/recreate.md) then compositions |
| Creative build | [Design](references/design.md) and [compositions](references/compositions.md). For 10+ content slides consider [parallel build](references/parallel-lead.md) after approval |
| Beyond compositions | [Authoring](references/authoring.md) and only the chosen method |
| Polish or scoped patch | [Editing](references/editing.md). Export Google decks first |
| Rebrand an existing deck | `harness-brand` rebranding. Import a local .pptx to Google first, with permission |
| Review only | [Review a deck](references/review-only.md) |
| Google access, export, import or preview | [Drive only](references/google-slides.md). On access failure request sign-in again and stop |
| Write a brand adapter or inspect templates | [Brand add-ons](references/brand-addons.md) or [templates](references/templates.md) |
| Assets | [Images](references/images.md) or [icons](references/icon-opportunities.md) as needed |
| Studio, versions or resume | [Workspace](references/workspace.md) |
| Final checks of a build | [Composition delivery](references/compose-deliver.md) or [other review](references/review.md) |

## Delivery

- For creative work get actual approval of concrete proposals before building.
  Show native renders for revisions afterward. Honor explicit autonomy or
  checkpoint waivers. Retain any checkpoints required by the caller.
- Preserve content, structure, notes, links and protected artwork within scope.
  Keep text, shapes, tables, diagram relationships and chart data editable.
  Never flatten slides or silently drop objects. Stop on stale state.
- Render and inspect each changed slide promptly, fix defects, then inspect all
  final slides and deck rhythm. HTML and structural checks alone leave an
  unreviewed draft. Report checks and remaining limitations.
