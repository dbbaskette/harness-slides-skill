# Harness Slides maintainer map

**Harness Slides works independently.** The agent reads the source and
writes the story. The Slides CLI validates inputs, builds editable slides
and records review evidence. A local Markdown file can become an unbranded
PowerPoint deck using Harness Slides and its local prerequisites alone.

```text
Standalone use       Claude Code / Codex / Cursor → Harness Slides skill → Slides CLI
Downstream use       Presentation Studio / Training Studio → Slides CLI
Local editor         Slides CLI → built-in studio command
```

The arrows show who calls whom. Presentation Studio and Training Studio
depend on Harness Slides. Neither is required to install, run, test or
release Harness Slides. Each application owns its own intake, approvals and
choice of runtime version. The built-in slide editor lives in this repository.

[Find the owner](#find-the-owner) · [Trace a Markdown deck](#trace-a-markdown-deck) ·
[Follow startup](#follow-startup) · [Look up code and tests](#look-up-code-and-tests) ·
[Check saved state](#check-saved-state) · [Plan an update](#plan-an-update)

This map covers the 1.10.0 source tree and flags [version differences](#version-differences)
that matter when diagnosing an installation. Check the [package](../package.json)
and the runtime reported for the task before comparing behavior.

## Find the owner

| What needs to change? | Start here | Check the handoff |
| --- | --- | --- |
| Claude Code, Codex or Cursor chooses the wrong skill | [Installed skill description](../bootstrap/SKILL.md) and [macOS bundle description](../tools/bundle-macos/SKILL.md.template) | Compare the user's exact prompt and invoked skill with the [chat examples](../README.md#3-ask-for-a-deck) and [bundle cheat sheet](../tools/bundle-macos/cheat-sheet/cheat-sheet.html). |
| The right skill asks for a deck when given Markdown | [Task routing](../SKILL.md), [intake](../references/intake.md) and [drafting](../references/draft.md) | A new deck starts from a goal and source material. An edit, rebrand or review of an existing deck needs that deck. |
| A named brand, template, icon or look is wrong | [Brand handoff](../references/brand-addons.md) and [Harness Brand's slide guide](https://github.com/dbbaskette/harness-brand-skill/blob/main/references/harness-slides.md) | Check the selected pack and exported contract first. If the contract is right, trace how Slides reads it and draws the object. |
| A command rejects good input, or a caller breaks after an update | [CLI dispatch](../scripts/harness-slides.mjs) and [integration contract](specs/2026-10-14-design-integration-contract.md) | Check the command's flags, JSON result, refusal format and advertised capability against the caller. |
| A slide looks wrong, a save disappears or review goes stale | [Code and tests](#look-up-code-and-tests) | Compare the source, compiled files, saved version and native render in order. Stop at the first divergence. |

### Skill responsibilities

- **Harness Slides** is the authoring skill. In Claude Code use `/harness-slides`,
  in Codex use `$harness-slides`, and in Cursor name the skill. For a new
  branded deck, name the brand in that request.
- **Optional [Harness Brand](https://github.com/dbbaskette/harness-brand-skill)** owns
  brand packs, template and icon authority, look choices and brand audit.
  Its `scripts/guidance.mjs` starts or resumes Slides guidance for a brand.
  `scripts/contract.mjs` exports `brand-contract.json` for the slides medium
  and `scripts/look.mjs` handles samples and selection. The brand shortcuts
  (for example `/true-source-brand`) serve the existing-document rebrand
  workflow in `scripts/rebrand.mjs`. Keep private pack assets outside this repo.
- **Optional [Harness Research](https://github.com/dbbaskette/harness-research-skill)**
  can supply findings and sources when research is in scope. A supplied brief
  alone is enough to draft. Preserve evidence IDs in `sources`, audience-facing
  citations in `source` and internal references in `provenance`.

## Trace a Markdown deck

Use this example to check the standalone skill in a fresh chat with a local
file. It exercises intake without needing Google access or a brand pack.

```text
/harness-slides Create a new editable PowerPoint deck from blueprint.md.
Keep my slide order, titles and speaker notes. Use only this file.
Show me the story draft before building.
```

| Step | Who does the work | What to inspect |
| --- | --- | --- |
| 1. Read the source | The agent reads the Markdown and consults `outline contract`. For a slide-by-slide plan, retain the requested structure. For loose notes, propose one. | The agent writes `outline.json`, with one entry per planned slide and any visual instructions carried into the build brief. The CLI expects structured JSON at this point. Passing Markdown directly to `outline draft --file` skips the agent's work. |
| 2. Review the story | `outline draft` runs the outline checks and writes `draft.html`. | Compare claims, order, caveats, notes and sources with the Markdown. Record the actual decision in `approval`. Downloaded feedback contains comments only. |
| 3. Choose the look | The agent follows the [walkthrough](../references/design-walkthrough.md) and [look comparison](../references/look-compare.md). For a brand, use its contract and approved direction. | Check `delivery` (live or reading), `direction`, `house` and `layouts`. With neutral defaults, omit `--brand`. |
| 4. Start the project | `outline start` writes the outline copy, `project.json`, `presentation-brief.md`, `parts.json`, lead files and section briefs. | The agent still writes the content sections. Check each `section-N.json` named by the manifest. The [lead](../references/parallel-lead.md) and [worker](../references/parallel-build.md) guides describe optional parallel work. |
| 5. Build editable slides | `compose merge` follows manifest order. `compose compile` checks the merged `composition.json`. Supply a new `--output` to write the build and `--project` to register it with the outline project. | Compare `scene.json` for text and geometry, `structure.json` for groups, connectors and layouts, and `compose-report.json` for inputs and measurements. |
| 6. Inspect and deliver | `compose preview` renders the build. Inspect the whole deck and every slide. Fill the answer template from `critic.json` and run `compose critique`. | Check the images, `preview.json` and recorded `critique.json`. Follow [composition delivery](../references/compose-deliver.md) for the exact PPTX and extra design checks. For Google, import the reviewed file and inspect the conversion. |

When updating Markdown support, keep the descriptions in all three
[entry points](#follow-startup) aligned. The installed descriptions help
the agent select the skill. The root instructions select the new-deck
workflow, and [drafting](../references/draft.md) defines what to preserve.

**If the agent asks for a PPTX at step 1**, capture the invocation, skill,
runtime version, guidance revision and first command it tried. A request for
`pptx inspect`, `drive export` or a brand-only rebrand suggests the existing-deck
route. A failure after `outline check` calls for examining the generated JSON.
Try the same request with a named brand, then an actual edit on a disposable
PPTX. These three cases distinguish source handling, brand routing and editing.
CLI fixture tests alone cannot show which skill a chat agent selected.

## Follow startup

```text
Agent discovers installed SKILL.md
  ├─ Standard installation     bootstrap/SKILL.md
  └─ Self-contained Mac zip   tools/bundle-macos/SKILL.md.template
                 │
                 ▼
scripts/sync-guidance.mjs start or resume   ← branded entry via Harness Brand
  ├─ guidance   → root SKILL.md → selected references/ → agent decisions
  ├─ runtime    → scripts/harness-slides.mjs → scripts/lib/ → native helpers
  └─ task       → saved in the content project for later resume
```

1. [The shell installer](../scripts/Install-Harness-Slides.sh) invokes
   [install.mjs](../scripts/install.mjs). It puts the bootstrap at the installed
   skill root and links agent skill directories through the shared `current`
   pointer. The repository's [root SKILL.md](../SKILL.md) is the workflow
   router read **after** startup. Editing one file changes only its own role.
2. [sync-guidance.mjs](../scripts/sync-guidance.mjs) checks compatible
   instructions from `main` or the offline bundle. It verifies snapshots in
   `.harness-slides/guidance/` under the content project. Resume with the task
   ID. Inspect the returned revision, freshness and notice when a fix is missing.
3. Run helpers from the returned runtime. [runtime-address.mjs](../scripts/lib/runtime-address.mjs)
   resolves its stable path. [runtime-version.mjs](../scripts/lib/runtime-version.mjs)
   reports the executing version and capabilities. A guidance refresh can
   change instructions. Updating the executable or installed bootstrap requires
   the installer. Updating an offline installation requires a new bundle.

## Look up code and tests

Start at [scripts/harness-slides.mjs](../scripts/harness-slides.mjs) for
help text, argument parsing, required options, allowed flags and dispatch.
Use `node scripts/harness-slides.mjs --help COMMAND` for the exact interface.
Module names below are relative to [scripts/lib](../scripts/lib/) unless linked
elsewhere. Test names refer to [tests/](../tests/) with `.test.mjs` appended.

### Story, design and assets

| Command or decision | Guidance and implementation | Focused tests |
| --- | --- | --- |
| `usage stage/record/report` | [Usage](../references/usage.md) → [usage.mjs](../scripts/lib/usage.mjs) counts current-session events between stage boundaries and deduplicates worker imports. [Images](../scripts/lib/images.mjs) records Gemini counters on new requests. | `usage`, `images-api` |
| `outline contract/check/draft/start` | [Draft](../references/draft.md) → [outline.mjs](../scripts/lib/outline.mjs) owns the schema, checks, HTML and project setup. [draft-feedback.mjs](../scripts/lib/draft-feedback.mjs) owns the draft's comment UI. | `outline`, `outline-brief`, `workflow-integrity` |
| `design propose/respond/status/check/present` | [Design](../references/design.md), [proposal](../references/proposal.md) and [records](../references/design-records.md) → [design-session.mjs](../scripts/lib/design-session.mjs) tracks questions, replies and revisions. [slide-decisions.mjs](../scripts/lib/slide-decisions.mjs) validates slide intent. | `design-session`, `visual-contract`, `creative-workspace` |
| Brand roles and templates | [Brand add-ons](../references/brand-addons.md) → [brand-contract.mjs](../scripts/lib/brand-contract.mjs) checks source hashes and loads [neutral defaults](../guidance/unbranded-design.json). [template-routing.mjs](../scripts/lib/template-routing.mjs) handles `template choose`. `template inspect` reads the native file. | `engine`, `pptx-native`, `visual-contract` |
| `assets`, `icons copy` | [Icon selection](../references/icon-opportunities.md) → [assets.mjs](../scripts/lib/assets.mjs) records IDs, hashes, provenance and restrictions in `.harness-slides/assets.json`. [icon-index.mjs](../scripts/lib/icon-index.mjs) resolves library entries. Native copying uses `pptx_tools.py`. | `assets`, `native-icons` |
| `images`, `setup images` | [Image policy](../references/images.md) → [images.mjs](../scripts/lib/images.mjs) selects [gemini-api.mjs](../scripts/lib/gemini-api.mjs) or the optional [web worker](../scripts/images/worker.py). Check provider permission and costs before any live generation. | `images`, `images-api`, [worker fixtures](../tests/images-worker.py) |

### Construction and native output

| Command or decision | Guidance and implementation | Focused tests |
| --- | --- | --- |
| `compose contract/layouts/merge/compile` | [Compositions](../references/compositions.md) and [gallery](../references/gallery.md) → [compose-file.mjs](../scripts/lib/compose-file.mjs) handles files, assets, approval and registration. [compose.mjs](../scripts/lib/compose.mjs) lays out nodes. [compose-audit.mjs](../scripts/lib/compose-audit.mjs) compares content with the outline. `compose layouts` queries the native template. | `compose`, `compose-file`, `visual-vocabulary`, `code-spans` |
| `compose render` and native previews | [pptx-native.mjs](../scripts/lib/pptx-native.mjs) converts the compiled scene and structure into an emission plan. [pptx-native.py](../scripts/lib/pptx-native.py) writes native PowerPoint parts. Neutral decks start with an empty PptxGenJS package. [pptx_finish.py](../scripts/lib/pptx_finish.py) handles titles, metadata and notes masters. [pptx_mark.py](../scripts/lib/pptx_mark.py) supplies the mark on new builds. | `pptx-native`, `native-output`, `native-charts`, `native-icons`, `harness-mark` |
| `deck`, `scene`, `layouts` | [Other authoring methods](../references/authoring.md) → [typed components](../references/content-components.md) use [deck-plan.mjs](../scripts/lib/deck-plan.mjs). [scene.mjs](../scripts/lib/scene.mjs) validates objects, geometry and evidence. [layouts.mjs](../scripts/lib/layouts.mjs) searches recipes. | `deck-plan`, `slide-compositions`, `engine` |
| `pptx render` and `pptx compose` | [Scene authoring](../references/authoring-pptx.md) and [template reuse](../references/templates.md) → [pptx-render.mjs](../scripts/lib/pptx-render.mjs) uses PptxGenJS for scenes and pptx-automizer for copying native slides. See [paragraphs](../scripts/lib/pptx-paragraphs.py), [normalization](../scripts/lib/pptx-normalize.py) and [template restoration](../scripts/lib/pptx-restore-template.py). | `engine`, `native-ui`, `harness-mark` |
| `pptx inspect/patch/compare/align/changes` | [Editing](../references/editing.md) → [presentation-tools.mjs](../scripts/lib/presentation-tools.mjs) dispatches to [pptx-edit.py](../scripts/lib/pptx-edit.py) or [pptx-align.py](../scripts/lib/pptx-align.py). [pptx_tools.py](../scripts/lib/pptx_tools.py) loads [package inspection](../scripts/lib/pptx-package.py). For rebuilding a source page visually, follow [recreation](../references/recreate.md). | `engine`, `pptx-patch`, `pptx-align`, `workflow-integrity` |

**Two similarly named commands take different inputs.** `compose render` reads
a compiled directory. `pptx compose` reads a native slide-copy plan with
`root`, `sources` and slide numbers. Compare the example
[composition](../examples/composition.json), [typed plan](../examples/deck-plan.json)
and [scene](../examples/scene.json) before changing a schema.

### Saved work, review and delivery

| Command or decision | Guidance and implementation | Focused tests |
| --- | --- | --- |
| `workspace` | [Workspace guide](../references/workspace.md) → [composition-project.mjs](../scripts/lib/composition-project.mjs) manages composition versions. [workspace.mjs](../scripts/lib/workspace.mjs) manages scene versions. The CLI selects the project kind for status, history, restore and build. | `workspace`, `project-flow`, `locks`, `project-move`, `creative-workspace`, `workflow-integrity` |
| `studio` | [studio.mjs](../scripts/lib/studio.mjs) serves [studio.html](../scripts/lib/studio.html) and [studio-preview.html](../scripts/lib/studio-preview.html). [studio-edits.mjs](../scripts/lib/studio-edits.mjs) applies edit batches. [chart-preview.mjs](../scripts/lib/chart-preview.mjs) draws browser charts. [studio-render.mjs](../scripts/lib/studio-render.mjs) compares a saved build with the draft. | `studio-ui`, `native-ui`, `workflow-integrity` |
| `compose preview/sheet/critique` | [Delivery steps](../references/compose-deliver.md) → [compose-preview.mjs](../scripts/lib/compose-preview.mjs) prepares previews and checks answers. [contact-sheet.mjs](../scripts/lib/contact-sheet.mjs) assembles images. [render-bundle.mjs](../scripts/lib/render-bundle.mjs) verifies cached artifacts and fingerprints. | `compose-preview`, `contact-sheet`, `compose-review`, `workflow-integrity` |
| `workspace quality/critique/repair` and slide fit | [Quality](../references/quality.md) → [text-metrics.mjs](../scripts/lib/text-metrics.mjs) measures fonts. [slide-quality.mjs](../scripts/lib/slide-quality.mjs) screens slides. [native-quality.mjs](../scripts/lib/native-quality.mjs) checks native evidence. | `slide-quality`, `native-creative-review`, `slide-compositions` |
| `review`, `delivery inspect` | [Review only](../references/review-only.md), [build review](../references/review.md), [native critique](../references/native-critique.md) and [inspection reuse](../references/review-reuse.md) → [slide-review.mjs](../scripts/lib/slide-review.mjs) binds packets, marks and assessments to a revision. [delivery.mjs](../scripts/lib/delivery.mjs) screens links, notes and companion files for the target format. | `slide-review`, `inspection-reuse`, `compose-review`, `slide-compositions` |
| `drive check/export/import/pool` | [Google Slides](../references/google-slides.md) → [google-drive-deck.mjs](../scripts/google-drive-deck.mjs) handles authorization and file conversion. [preview-pool.mjs](../scripts/lib/preview-pool.mjs) manages reusable preview files and receipts. [google-slides.mjs](../scripts/lib/google-slides.mjs) contains the older direct Slides API path exposed under `--help legacy`. | `google-drive`, `google-quality`, `preview-pool`, `token-cache` |

For a Google edit, export the original, work on a copy, review the PPTX and
import a new Google deck. A pool URL can be reused by the next preview.
Share the final import URL and check the imported charts and wrapping.

### Runtime and packaging

| Area | Code to inspect | Focused tests |
| --- | --- | --- |
| CLI errors and common helpers | [refusals.mjs](../scripts/lib/refusals.mjs) builds structured problems. [common.mjs](../scripts/lib/common.mjs) owns shared file, hash and subprocess helpers. [doctor.mjs](../scripts/lib/doctor.mjs) probes prerequisites. `drive check` separately checks Google access. | `cli-errors`, `cli-flow`, `tools`, `runtime-helpers`, `canonical-digests`, `visual-contract` |
| Startup and upgrades | [Installer](../scripts/install.mjs), [guidance sync](../scripts/sync-guidance.mjs), [manifest](../guidance/manifest.json), [compatibility index](../guidance/compatibility.json) and [runtime capabilities](../scripts/lib/runtime-version.mjs) | `install-log`, `runtime-version`, `runtime-update`, `guidance`, `guidance-bundled` |
| Self-contained Mac zip | [Bundle guide](../tools/bundle-macos/README.md) → [build](../tools/bundle-macos/build.mjs), [tool versions](../tools/bundle-macos/versions.env), [wrappers](../tools/bundle-macos/wrappers/), [Brand rewrite](../tools/bundle-macos/rewrite-harness-brand.mjs), [install](../tools/bundle-macos/install.sh) and [uninstall](../tools/bundle-macos/uninstall.sh). The [release helper](../tools/bundle-macos/release.mjs) and [install check](../tools/bundle-macos/check-install.mjs) cover the packaged build. | `bundle-install`, `bundle-release`, `bundle-rewrite`, `guidance-bundled` |
| Documentation and measurement | [Link checker](../tools/check-doc-links.mjs), [context measurement](../tools/context-usage.mjs), [context report](context-usage.md) and [render benchmark](../tools/benchmark-render.mjs) | `context-usage`, `docs:check`, `context:check` |

## Check saved state

| When investigating… | Inspect… | What must stay true |
| --- | --- | --- |
| A resumed task | Task ID, guidance revision, runtime version and executable digest | Resolve the runtime again on resume. A saved task can span an upgrade. |
| A revision in the editor | Composition `project.json` or scene `workspace.json` and `versions/` | Restore adds a version. Use the current digest when saving. A composition edit recompiles its source, while a scene edit can change geometry directly. |
| Missing images or brand drift | Asset manifest, compiled asset hashes, `brand-contract.json` and template or library paths | Move the entire project together. External brand authorities must remain available and match the contract. |
| A design change that blocks a build | `.harness-slides/design/session.json` in the design project, plus `design status` and `design check` | Check slide IDs, order, titles and intent against the approved revision. Record the answer through `design respond`. |
| A review that no longer applies | Design revision, build digests, render fingerprints, `preview.json`, `critique.json` and `review.json` where applicable | Reused pixels do not grant approval. For opt-in inspection reuse see the [capability record](../references/inspection-reuse-capability.json). Recheck changed inputs and final deck consistency. |

An outline approval, a design session and a native review serve different
purposes. Ordinary compositions record the approved story and look in the
brief. Compositions carrying approved `intent` use `--design-project` for the
design checks. A section may use `--section` for a contiguous subset. The final
build must match the complete approved sequence. A browser preview or successful
compile alone cannot establish visual acceptance.

## Plan an update

1. **Reproduce at the right entry point.** Record the input, invoked skill,
   install type, version, expected artifact and first incorrect result.
   For changes to routing, exercise both new and existing decks.
2. **Update the responsible module.** For wording, update the router or
   relevant reference. For discovery, compare both installed descriptions.
   For a new CLI field, trace help, flags, validation, serialization, saved
   records and renderers. Document new features in the integration contract
   and capability list so callers can detect support. Keep older saved work
   readable or explain how to regenerate it.
3. **Verify the affected path.** Use the focused tests above and the
   [development checks](development.md#setup-and-checks). For guidance or
   measured contract changes, refresh with `npm run context:update` and inspect
   the report diff. For documentation, run `npm run docs:check` and check
   heading anchors and external references separately.
4. **Match verification to the change.** [Core tests](../scripts/ci/test.mjs)
   use fixtures. Native checks enable browser and rendering coverage. See
   [CI](../.github/workflows/verify.yml), the [macOS guest](../scripts/ci/guest-test.sh),
   [acceptance scripts](../scripts/acceptance/) and [verification history](verification.md).
   A fixture pass cannot establish live Google fidelity or a model's skill choice.
5. **Check distribution.** Follow the [release procedure](releases.md).
   Coordinate package, lockfile and manifest versions. When raising
   `minimumRuntime`, record the last compatible commit for the previous
   minimum. Check the Mac bundle separately. Update this map when moving
   a command, artifact or test.

### Version differences

The [1.9.0 release notes](releases/v1.9.0.md)
identify 1.8.0 as an unpublished development version. These differences
explain why two installations can take different paths for the same prompt.

| Area | 1.8.0 source at `4941acc` | 1.9.0 source at `28ab7a2` |
| --- | --- | --- |
| Guidance | Minimum runtime 0.17.0 | Minimum 1.9.0. The compatibility index points older eligible runtimes back to `4941acc`. |
| Named brand | General new-deck guidance plus the optional brand adapter | Explicitly starts through Harness Brand's `guidance start --skill slides --project DIR --brand ID`. Brand-only changes to an existing deck use rebranding. |
| Native output and review | Unbound delivery uses `compose render` on the reviewed build. | Unbound delivery uses the exact preview PPTX. See `references/review-only.md` for standalone reviews and `scripts/lib/pptx_finish.py` for shared new-deck finishing. |
| Project and bundle checks | See `workflow-integrity` and `bundle-rewrite`. | Also check `locks`, `project-flow`, `native-output`, `outline-brief`, `bundle-install` and `bundle-release`. |
