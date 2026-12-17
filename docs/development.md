# Development

Normal use happens through the agent. This guide covers working on the skill
and its helper runtime from a source checkout.

Use the [maintainer map](maintainer-map.md) to trace a request from skill
selection through native output and find the code and tests for each step.

## Setup and checks

```sh
npm ci --ignore-scripts
npm run test:setup
npm test
npm run docs:check
npm run context:check
```

`test:setup` installs pinned Pillow in `.harness-slides/test-python`, leaving
system Python unchanged. The test runner uses that environment automatically.
Core tests cover editable output, preservation, Google fixtures, installation,
project history, and studio APIs. Optional native checks are reported as skipped
unless enabled.

For browser, native-rendering and exact-font checks, install Chromium,
LibreOffice, Poppler and Arial fonts, then run:

```sh
npx playwright install chromium
npm run test:native
```

GitHub Actions runs separate core and native jobs. `npm run ci:local` uses the
external macos-test-suite Tart setup with a disposable clone. See
[verification](verification.md) for the tested environments and limitations.
No live Google or model account is needed for these tests; fixtures do not
establish live provider behavior or visual acceptance.

## Helper commands

```sh
node scripts/harness-slides.mjs --help
node scripts/harness-slides.mjs doctor --format pptx
node scripts/harness-slides.mjs doctor --format google-slides
```

The CLI supports authoring, workspace controls, native edits, previews, assets,
and review. Agents prepare the JSON inputs. Commands run from the installed
runtime returned for the task; guidance snapshots contain instructions only.

- [Workspace and composition projects](../references/workspace.md)
- [Composition authoring](../references/compositions.md)
- [Other authoring methods](../references/authoring.md)
- [Native PowerPoint editing](../references/editing.md)
- [Runtime capabilities and integration contract](specs/2026-10-14-design-integration-contract.md)
- [Architecture and provenance](archive/implementation-plan.md); older plans, research and reviews are in the [archive](archive/README.md)

## Speed and token measurements

Studio loads slide markup on demand. Search covers the whole deck, including
slides whose thumbnails have yet to load. The CLI loads modules by command
and reads version history concurrently. In a local test with 50 saved versions,
median workspace status time was 4.0 ms in 1.7.1, against 25.5 ms in 1.7.0
(11 runs after warmup, macOS, Node.js 22.23.1).

The [context report](context-usage.md) counts **instructions only**: guidance,
contracts and one sample `start` result. A real deck uses several times more,
because compile, preview and critique output, your content, images and the
conversation all add to it.

## Documentation and releases

Keep the README focused on getting started. Put detailed workflow instructions
in `references/` and maintainer records in `docs/`. After changing guidance, run
`npm run context:update` to refresh [context measurements](context-usage.md),
then check local links with `npm run docs:check`.

[Release procedures](releases.md) explain runtime versions, compatible guidance,
checksums, updates, and rollback. GitHub Releases lists the published versions.
