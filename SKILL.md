---
name: harness-slides
description: Create, redesign, edit and visually review editable Google Slides or PowerPoint decks from briefs, source documents or existing presentations, with optional brand add-ons.
---

# Harness Slides

The AI owns story and design unless supplied. A user can provide a brief, source
documents or an existing deck; never require them to type commands or design an
outline or JSON. Default to Google Slides, built as an editable PPTX and
imported through Google Drive; honor explicit PowerPoint requests. Branding is
optional and comes from a brand skill or template, not this engine: apply its
selected contract and assets and do not mix identities. Without one, the
draft/build path uses neutral profiles and layouts.

For new creative work, follow [design](references/design.md) (generated art is
one option, not a quota) and the [walkthrough](references/design-walkthrough.md): actual user approval of
concrete slide proposals before building, and native output shown for revisions
after, unless the user explicitly asked for autonomy or waived that checkpoint.

## Agent entrypoint

At start or resume, tell the user “Using Harness Slides v<runtimeVersion>” (the
runtime's version, not the guidance revision). Resolve references in this
guidance snapshot, but run every command, including `version` for an offline
check, from the **runtime** this session's start or resume returned, never the
snapshot or a path kept from an earlier session. Write artifacts in the user's project; keep the installed skill unchanged.

Accept the plain-language request; the AI prepares scenes and
patches. A bare invocation should offer create, edit, preview, resume/restore or
review/export and ask for the relevant brief, deck or workspace. Ask only for
missing material decisions. Resolve local prerequisites within scope; provider
access and external changes retain their normal authorization requirements.

For an existing deck, resolve editing freedom and target slides using
[intake](references/intake.md). Honor choices already supplied. Preserve the
source; work on a copy.

## Load only this task's path

| Task | Read |
| --- | --- |
| New deck or full rework | [Draft](references/draft.md) it and get the story approved; it says how the look is settled, following the [walkthrough](references/design-walkthrough.md), whose checkpoints a studio runner never skips. Then build with [design](references/design.md) and [compositions](references/compositions.md) |
| Redesign that keeps the content | [Design](references/design.md), [walkthrough](references/design-walkthrough.md) and [proposal](references/proposal.md), then [compositions](references/compositions.md) |
| Recreate a poster, PDF or another tool's deck in a brand, keeping its look | [Intake](references/intake.md)'s Recreate freedom, then [recreating a source](references/recreate.md) and [compositions](references/compositions.md) |
| More than about ten content slides, in a harness that runs subagents | Also [parallel build](references/parallel-lead.md), once the walkthrough is approved |
| A deck that compositions cannot express | [Other methods](references/authoring.md); load only the one chosen |
| Polish, content-preserving patch or selected-slide edit | [PPTX editing](references/editing.md); for a Google deck, export it first |
| Google Drive sign-in, export, import or previews | [Google Slides](references/google-slides.md) |
| Writing a brand add-on or choosing among templates | [Brand add-ons](references/brand-addons.md); [template reuse](references/templates.md) only for inspection/composition. A deck that only uses an exported brand contract needs neither |
| Final rendering and verification | A composed deck: [deliver](references/compose-deliver.md). Otherwise [review](references/review.md); its first table says which checks apply |
| Scene or composition project studio, resume and version controls | [Workspace](references/workspace.md) |
| Custom image generation or setup, supplied images or generated art a deck uses | [Images](references/images.md) |
| Assess, add or replace meaningful icons | [Icon opportunities](references/icon-opportunities.md) |

`node scripts/harness-slides.mjs --help` lists the commands; `--help COMMAND`
prints one command's options. Use compact inspections and selected records. Read a method's contract only when
using that method. Load one brand and one delivery format. Assets and script
implementations need not enter context to execute helpers.

## Delivery contract

- Reach Google only through Drive, as [Google Slides](references/google-slides.md)
  says; if Drive fails, have the user sign in again and try no other route.
- Retain editable text, shapes, tables, diagram relationships and chart data.
  Do not rasterize a slide or silently discard unsupported objects.
- Preserve content, structure, notes, links and protected artwork within the
  agreed editing scope. Use revision/hash preconditions; stop on stale state.
- Render and inspect each built or changed slide while its design context is
  fresh. Fix defects, then inspect every slide in the final deck and its rhythm.
  Record actual findings against the exact rendered revision.
- HTML is a composition preview, not proof of native layout fidelity. Structural
  checks do not prove visual quality. Unrendered output is an unreviewed draft.
- Report what was verified and any remaining limitations.
