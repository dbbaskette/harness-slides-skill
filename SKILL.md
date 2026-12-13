---
name: harness-slides
description: Create, redesign, edit and visually review editable Google Slides or PowerPoint decks from briefs, source documents or existing presentations, with optional brand add-ons.
---

# Harness Slides

At start or resume announce “Using Harness Slides v<runtimeVersion>”. Read
references here. Run helpers only from this session's returned **runtime**,
including `node scripts/harness-slides.mjs version` for offline checks.
Keep work in the user's project and leave the installation unchanged.

Own story, design, commands and JSON unless supplied. On bare invocation offer
create, edit, preview, resume/restore or review/export. Ask only for missing
material decisions. Resolve local prerequisites within scope. Respect provider
and external permissions. Default to Google Slides via editable PPTX import.
Honor PowerPoint requests. Use one selected brand contract or template, or
neutral defaults.

## Load only the current step

Use compact inspections, selected records and `--help COMMAND`. For existing
decks, confirm scope and slides via [intake](references/intake.md). Work on a copy.

| Task | Guidance |
| --- | --- |
| New or full rework | [Draft](references/draft.md) and [walkthrough](references/design-walkthrough.md) for story and look |
| Content-preserving redesign | [Design](references/design.md), [proposal](references/proposal.md) and walkthrough |
| Recreate source appearance | [Recreate](references/recreate.md) then compositions |
| Creative build | [Design](references/design.md) and [compositions](references/compositions.md). For 10+ content slides consider [parallel build](references/parallel-lead.md) after approval |
| Beyond compositions | [Authoring](references/authoring.md) and only the chosen method |
| Polish, brand only or scoped patch | [Editing](references/editing.md). Export Google decks first |
| Google access, export, import or preview | [Drive only](references/google-slides.md). On access failure request sign-in again and stop |
| Write a brand adapter or inspect templates | [Brand add-ons](references/brand-addons.md) or [templates](references/templates.md). Skip both for an exported contract |
| Assets | [Images](references/images.md) or [icons](references/icon-opportunities.md) as needed |
| Studio, versions or resume | [Workspace](references/workspace.md) |
| Final checks | [Composition delivery](references/compose-deliver.md) or [other review](references/review.md) |

## Delivery

- For creative work get actual approval of concrete proposals before building.
  Show native renders for revisions afterward. Honor explicit autonomy or
  checkpoint waivers. Studio runners retain their checkpoints.
- Preserve content, structure, notes, links and protected artwork within scope.
  Keep text, shapes, tables, diagram relationships and chart data editable.
  Never flatten slides or silently drop objects. Check revisions and hashes.
  Stop on stale state.
- Render and inspect each changed slide promptly, fix defects, then inspect all
  final slides and deck rhythm. Bind findings to the exact rendered revision.
  HTML and structural checks alone leave an unreviewed draft. Report checks
  and remaining limitations.
