# Versioned releases

GitHub Releases lists what is published; `package.json` gives the version on `main`.
Notes for tagged versions are in [releases/](releases/), for example
[1.10.0](releases/v1.10.0.md), [1.9.1](releases/v1.9.1.md), [1.9.0](releases/v1.9.0.md), [1.7.1](releases/v1.7.1.md), [1.7.0](releases/v1.7.0.md), [1.6.4](releases/v1.6.4.md), [1.6.3](releases/v1.6.3.md), [1.6.2](releases/v1.6.2.md), [1.6.1](releases/v1.6.1.md), [1.6.0](releases/v1.6.0.md) and [0.19.0](releases/v0.19.0.md).

GitHub Releases and immutable `v<package-version>` tags identify supported runtime
code. The release ZIP contains the exact tagged source and installer; its SHA-256
file detects download corruption. Dependencies are resolved from the lockfile,
not bundled account state. The ZIP includes no node_modules, cookies or task data.

Every `start` and `resume` checks public `main` for compatible guidance. The helper
reports a newer runtime version when the guidance manifest announces one.
Only the trusted installer updates executable code. Offline bundles check the
installed bundle instead.

Resume keeps the task ID. When guidance changes, the helper saves a new snapshot
and switches to it atomically. Recheck any reviews affected by new instructions.
If Git or the network is unavailable, resume reports `offline` and verifies the
last saved snapshot before using it. An explicit `cached` skips the check.
Malformed or incompatible instructions still fail validation. Older tasks
remain readable, including records from before 0.19.0 that named a runtime folder.
The former `pin` action and `--revision` option are retired.

All actions return the installed `runtime` address (`<shared>/current`), version
and executable digest. A change from the original runtime version adds
`startedRuntimeVersion` and a one-line `notice`. The digest identifies the
installed code even if two builds share a version number.

Records the runtime writes into a project do not depend on which version is
installed either. Builds, previews, critiques, reviews, design sessions and the
asset manifest bind content: the scene, images, approvals and the rendered deck.
The neutral design defaults ship inside the runtime, so an unbranded contract
carries its whole design under its revision and is not checked against the
installation; a brand's own sources are checked as before. Native render bundles
are a cache keyed by the runtime code among other things: after an update the
next preview or review draws again instead of reusing pixels the previous code
drew, and what was already previewed, critiqued or reviewed stays valid. A
record in a format this version no longer reads says which command to run
again, for example "preview the whole deck again".

A runtime older than current guidance needs is not refused outright.
`guidance/compatibility.json` lists, for each earlier minimum, the last `main`
commit whose guidance needed only that minimum. Each refresh takes the newest
entry the installed runtime satisfies, uses that commit's guidance, and reports
that older guidance is in use, naming the installed version and the version
current guidance needs. The commit must be an ancestor of the fetched `main` and
its own manifest must accept the runtime. With no entry that fits, or an index
that is missing or invalid, the task is refused as before. Runtimes up to 0.12.0 predate this and
are still refused.

Guidance is fetched into `.harness-slides/guidance/repository.git` inside the
project, but that repository is not a cache: a project can arrive with one someone
else made, and git honours its config, hooks, alternates, replacement refs and
grafts. Each online start or resume deletes it and fetches into a fresh one, with git's
system and global config ignored, so only the trusted URL decides what is read.

Users see “Using Harness Slides v<runtimeVersion>”. `--version` is an offline human-readable
check; `version` returns `package`, `runtimeVersion`, the stable `runtime`
address and `capabilities` as JSON, and `doctor` reports the same address and
version. Run them from the returned runtime. `capabilities` names the
features a caller can rely on, as listed in the
[integration contract](specs/2026-10-14-design-integration-contract.md#detecting-support);
a release that adds a feature adds its name there and in
`scripts/lib/runtime-version.mjs`. This does not authenticate Google or
query releases. The existing `workspace restore --version v000001` remains a
workspace history selector.

## Cut a release

1. Update package/lockfile versions and minimum guidance runtime where required.
   Describe changes and update installation examples to the selected release.
2. If this release raises `minimumRuntime`, add the old minimum to
   `guidance/compatibility.json` with the full SHA of the last `main` commit
   that needed only it: the tip of `main` just before this release merges
   (`git rev-parse origin/main`). Leave the new minimum out. Its last commit is
   not known until the minimum is raised again, so it gets its entry in that
   release. `npm test` checks that each named commit is in history and declared
   that minimum.
3. Verify affected scenarios and the full relevant native gate with the project's
   existing Tart wrapper. Brand's combined macOS gate can own shared verification
   when it runs this exact runtime's complete browser/render suite, installer and
   installed example build/review. Keep required remote gates. Retain tested commit/tree,
   logs, installed-runtime report and cleanup result. Reuse unaffected live-deck
   acceptance; version reporting does not require generating another deck.
4. Integrate the verified source by PR. Confirm the merged tree equals the tested
   tree and that the tag is unused. Never move or overwrite a published tag/asset.
5. Package the exact merge commit with Git's archive command, not a mutable work
   directory. For v0.9.0, replacing COMMIT with its verified merge SHA:

   ```sh
   git archive --format=zip --prefix=harness-slides-v0.9.0/ --output /private/tmp/harness-slides-v0.9.0.zip COMMIT
   shasum -a 256 /private/tmp/harness-slides-v0.9.0.zip
   ```

6. Extract into disposable state. Verify package version, compare file hashes
   against the tagged tree (`docs/archive` is left out of the ZIP on purpose), run the archive's installer with disposable home and
   shared paths, and check `--version` and `version` from that installed runtime.
   Install an earlier release into the same disposable paths first, so the check
   covers the update: one folder left under `versions/` and the skill links on
   `current`.
7. Create the release at the explicit verified commit with its ZIP/checksum and
   concise changes, validation and known limitations. Inspect the published tag,
   target commit and asset metadata; download the asset and verify its checksum.

### The macOS zip

The zip for colleagues (`tools/bundle-macos/`) holds private brand assets: it is
never a GitHub release asset, and it is shared inside the company only. Build it
after step 4, from the merged commit, with a version nobody has a zip of:

1. Set `HARNESS_BRAND_VERSION` and `HARNESS_BRAND_COMMIT` in
   `tools/bundle-macos/versions.env` to the Harness Brand release to ship, and
   `wheels.txt` when its requirements changed. These belong in the release's PR.
2. On an Apple Silicon Mac, in a clean checkout of the merged commit:

   ```sh
   node tools/bundle-macos/build.mjs
   ```

   It stops when the pins do not match, when `dist/` already holds a different zip
   of this version, or when the zip's own installer and uninstaller do not work in a
   temporary home.
3. Check the zip and note its commit, and Harness Brand's:

   ```sh
   cd dist && shasum -a 256 -c harness-slides-macos-arm64-VERSION.zip.sha256
   unzip -p harness-slides-macos-arm64-VERSION.zip '*/payload/bundle.json' | grep -E '"(version|commit)"'
   ```

4. Unzip it and install over the version colleagues have now, in a second macOS
   user account; sign in to Google there and make one deck.
5. Upload the zip, put its link in `dist/Harness Slides VERSION - install
   instructions.txt` (the checksum is already there), and send that file. Download
   the zip once from the link and compare its checksum.

A zip that was handed out is never rebuilt under the same version: fix, raise the
version and build again.

### Installing a release

Install/update from the selected release using its trusted shell installer. It
verifies and stages the new version, points `<shared>/current` at it in one
rename, and only then removes every other folder directly inside its own
`versions/` folder; a folder it cannot remove is reported in `keptVersions` and
the install still succeeds. Nothing is removed when the pointer did not move, a
link inside `versions/` is neither followed nor removed, and nothing else under
the shared folder is touched. Skill links (`~/.claude/skills/harness-slides`,
`~/.agents/skills/harness-slides`, `~/.cursor/skills/harness-slides`) point at
`<shared>/current`; one that pointed into this installation's `versions/` is
moved to it, and a link or folder that leads anywhere else is left as it is and
listed in `skipped`. The result's `runtime` is the stable address and
`versionId` names the folder behind it. Engine packages are installed again for
each new version. A command already running from the previous version when it
is removed may fail and can be run again. To return to a prior version,
reinstall that release; guidance compatibility still applies, to saved tasks
too. Do not alter authenticated image sessions as a release/update side effect.
Publication is authorized by the user's release request; there is no new
account setup or service lifecycle action.
