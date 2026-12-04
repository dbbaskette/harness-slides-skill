# macOS bundle (maintainers)

Builds `dist/harness-slides-macos-arm64-<version>.zip`: Harness Slides with every tool it
needs, plus Harness Brand, the company brand packs and the Python wheels its rebranding uses,
for colleagues on Apple Silicon Macs running macOS 15 (Sequoia) or later who should not have to clone the repository or install
Homebrew, Node, Python, gcloud or Poppler. They unzip it, run `./install.sh`, and get Harness
Slides, Harness Brand and the brand shortcut skills in Claude Code with Google Cloud CLI signed in.

**The zip holds internal company brand assets: share it inside the company only.** The brand
packs are copied into the zip at build time from the maintainer's brands folder; they are never
written into this repository (only under the gitignored `dist/`).

This is separate from the repository installer (`scripts/Install-Harness-Slides.sh` →
`scripts/install.mjs`), which is unchanged and keeps working. The zip is not uploaded
or published anywhere by these tools; share it however you like.

## Build

On an Apple Silicon Mac, from the repository root (Homebrew is not needed):

```sh
node tools/bundle-macos/build.mjs            # writes dist/harness-slides-macos-arm64-<version>.zip and .sha256
node tools/bundle-macos/build.mjs --keep-work  # also keeps the staged folder in dist/.work-<pid>/
node tools/bundle-macos/build.mjs --harness-brand DIR --brand-data DIR   # other sources for the brands
node tools/bundle-macos/build.mjs --update-poppler   # re-pin Poppler's bottles (see Updating pins)
```

`--harness-brand` defaults to the installed `~/Library/Application Support/Harness Brand/current`;
`--brand-data` to the brands folder Harness Brand reports (`harness-brand data`). The build stops
with a message when either cannot be found.

The zip is built from the committed `HEAD` (uncommitted changes are left out, with a
warning). It needs network access to nodejs.org, github.com (and its release-asset
CDN), dl.google.com, registry.npmjs.org, pypi.org and files.pythonhosted.org. Downloads are
cached in `dist/.cache/` and verified on every build (the wheels are downloaded each build and
pinned by sha256 in `bundle.json`). Build time is a few minutes; the zip is about 245 MB.

The build:

1. Downloads the pins in `versions.env` and checks each sha256. Node and Python are
   also checked against the publisher's checksum file (`SHASUMS256.txt`, `SHA256SUMS`).
   Google publishes no checksum file for the gcloud tarball: its pin was computed on
   first download (trust on first use). Any mismatch stops the build.
2. Copies the runtime payload (the same folders as `scripts/install.mjs`) from `HEAD`,
   replaces its `SKILL.md` with `SKILL.md.template`, and runs
   `npm ci --omit=dev --ignore-scripts` with the downloaded Node.
3. Copies the guidance of the same commit (`SKILL.md`, `references/`, `guidance/`) into
   `runtime/bundled-guidance/` with `guidance-source.json` naming the commit. The installed
   skill starts work with `sync-guidance.mjs start --from-dir <bundle>/runtime/bundled-guidance`,
   and a runtime carrying that folder uses it for any `start` given no folder or revision, so
   Harness Brand's `guidance start` (which passes only a project) is offline too. No Git.
4. Takes `pdftoppm` and `pdfinfo` with every non-system library they load from Homebrew's
   bottles for macOS 15 (`arm64_sequoia`), pinned with their sha256 in `poppler-bottles.json`
   and downloaded from ghcr.io, not from the build Mac's Homebrew, whose builds target the build
   Mac's own macOS. Resolves the bottles' `@@HOMEBREW_PREFIX@@` load paths, rewrites the install
   names to `@loader_path`, removes the rpaths, re-signs each file ad hoc (`codesign -f -s -`)
   and adds a fontconfig file pointing at macOS's fonts.
5. Adds the `wrappers/` (`bin/node`, `python3`, `gcloud`, `pdftoppm`, `pdfinfo`,
   `harness-slides`; `env.sh` also sets `HARNESS_SLIDES_ROOT` to the bundle's runtime).
6. Copies Harness Brand into `harness-brand/` without its installed `rebrand/.venv`,
   `rebrand/.state` and `brand-skills/` (not relocatable; the installer makes them again), and
   the brands into `brands/`: each brand's `pack/`, `rebrand/`, `apply-brand/` and `sources/`
   (pack check verifies the sealed sources), plus `icon-libraries/`, `README.md` and `VERSION`;
   not the brands repository's `.git`, `docs/` or `scripts/`. `brand-shortcuts.txt` lists the
   shortcut skills from each brand's `rebrand/entry.json`. `pip download`s the rebranding
   requirements (bundled Python 3.12, macOS arm64, binary only) into `wheels/`. `bundle.json`
   records the Harness Brand version, the brands' `VERSION` and Git commit, and each wheel's sha256.
7. License texts and `THIRD_PARTY_NOTICES.md`, `install.sh` and `README.txt`.
8. Replaces every symbolic link with a copy of its file (drops npm's `.bin` link and gcloud's
   test-certificate links), since shared and network folders cannot copy links. Checks that
   every binary and library in the payload supports macOS 15 (`MIN_MACOS`; `install.sh` refuses
   older versions). Self-checks with nothing from this Mac on PATH: each tool runs, no Poppler
   file refers to Homebrew, offline guidance starts succeed both ways, the bundled Harness Brand runs and finds
   every brand usable, and the rebranding requirements install offline from `wheels/`. Then zips
   with `ditto`.

## Updating pins

Edit `versions.env`: change the version, URL and sha256 together.

- Node: take the `darwin-arm64.tar.gz` line from `https://nodejs.org/dist/vX.Y.Z/SHASUMS256.txt`.
- Python: take the `cpython-3.12.*-aarch64-apple-darwin-install_only.tar.gz` line from the
  release's `SHA256SUMS` at github.com/astral-sh/python-build-standalone.
- gcloud: download `google-cloud-cli-<version>-darwin-arm.tar.gz` and run `shasum -a 256` on it.
- LibreOffice: pick the version under `https://download.documentfoundation.org/libreoffice/stable/`, take the
  `mac/aarch64/LibreOffice_<v>_MacOS_aarch64.dmg` URL and the sha256 from `<URL>.sha256`, and set its size in MB.
- Poppler: run the build with `--update-poppler`. It pins Homebrew's current `arm64_sequoia`
  bottle of Poppler and of each library it loads in `poppler-bottles.json` (version, URL,
  sha256, license, source). Check the diff, commit the file and build again: a normal build
  uses only the pinned bottles. `bundle.json` records the bottles (`popplerBottles`) and the
  sha256 of every shipped Poppler binary and library (`popplerFiles`).

`bundle.json`'s `builtAt` is the source commit's time (or `SOURCE_DATE_EPOCH`), so rebuilding a
commit records the same manifest; the zip itself is not byte-reproducible.

## What the zip contains

```text
harness-slides-macos-arm64-<version>/
  install.sh  uninstall.sh  README.txt  THIRD_PARTY_NOTICES.md  Harness Slides Cheat Sheet.pdf
  payload/    -> copied to ~/Library/Application Support/Harness Slides Bundle/
    bin/      wrappers: put bin/ first on PATH, set CLOUDSDK_PYTHON, FONTCONFIG_FILE and HARNESS_SLIDES_ROOT, exec the tool
    runtime/  the skill (Claude Code links ~/.claude/skills/harness-slides here)
      bundled-guidance/  guidance pinned to this zip
    vendor/   node, python, gcloud, poppler
    harness-brand/  Harness Brand release, installed by its own installer
    brands/   the brand packs (Harness Brand's brands folder)
    wheels/   Python wheels for Harness Brand's rebranding runtime
    installer/rewrite-harness-brand.mjs  brand-shortcuts.txt
    licenses/ bundle.json  THIRD_PARTY_NOTICES.md  Harness Slides Cheat Sheet.pdf
```

The runtime is unchanged: it finds `python3`, `pdftoppm`, `pdfinfo` and `gcloud` by name,
and the bundled `bin/node` puts the bundle's `bin/` first on PATH for everything it starts.
The installed `SKILL.md` names the installed folder (filled in by `install.sh`) and tells
the agent to run every command with `<bundle>/bin/node`.

Not bundled: LibreOffice (optional, for local previews and brand restyling's visual page
review). Google renders work without it after sign-in. `install.sh` offers to download it (see
below); the wrappers use `/Applications/LibreOffice.app`, then `~/Applications/LibreOffice.app`,
when `soffice` is not on PATH (setting `HARNESS_SOFFICE` and adding its folder to the end of PATH).

## install.sh

```sh
./install.sh               # install or upgrade in place, then Google sign-in
./install.sh --skip-login  # no Google sign-in
./install.sh --force       # replace another ~/.claude/skills/harness-slides without asking
./uninstall.sh             # = ./install.sh --uninstall: remove what the install set up, put back what it replaced
./uninstall.sh --restore-previous  # also put back a folder an earlier --force moved aside
./install.sh --libreoffice # download and install LibreOffice without asking (--no-libreoffice: skip it)
./uninstall.sh --remove-libreoffice  # also remove a LibreOffice the install added, without asking
```

It runs on macOS 15 or later (uninstall on any version).

### An earlier Harness Slides

`install.sh` replaces a Harness Slides that the repository installer set up, of any version,
without asking: the shared runtime `~/Library/Application Support/Harness Slides` and each
`harness-slides` entry in `~/.claude/skills`, `~/.agents/skills`, `~/.cursor/skills` and
`$CODEX_HOME/skills` that links into it or is a copied skill folder (its `SKILL.md` says `name:
harness-slides`). It lists them before changing anything, and once the bundle is copied it moves
the folders to the Trash (deleting them if the Trash cannot be written: they hold only installed
program files) and removes the links. `~/.local/share/harness-slides` (previews, the Drive preview
pool) and `~/.harness-slides-images` are the runtime's own data and are kept. Any other
`~/.claude/skills/harness-slides` (a link elsewhere, a development checkout) still gets the
`Replace it?` question. Uninstall cannot put the earlier install back; reinstall it with the
repository installer.

### LibreOffice

After Harness Brand and before Google sign-in, when no `soffice` is found (PATH,
`/Applications`, `~/Applications`), `install.sh` asks `Install LibreOffice <version> (~300 MB
download) for local previews? [Y/n]` (no terminal: skipped, with how to add it later). It downloads
the pinned `.dmg` (`LIBREOFFICE_*` in `versions.env`, copied into `bundle.json`; the build does not
download it) with `/usr/bin/curl`, checks the sha256 with `/usr/bin/shasum`, mounts it read-only with
`hdiutil` (detached by a trap), checks `codesign --verify --deep --strict` and `spctl --assess --type
execute`, and `ditto`s the app to `/Applications`, or `~/Applications` when `/Applications` is not
writable. No sudo; the quarantine flag is left alone. Any failure prints one warning and the install
carries on with its exit status unchanged. The install record notes a LibreOffice it added;
`./uninstall.sh` asks before removing it (no terminal: kept). The pin's sha256 is the one The
Document Foundation publishes next to the file (`<URL>.sha256`, `<URL>.mirrorlist`). For tests,
`HARNESS_BUNDLE_APPS_DIR` makes a folder the only place it looks in and installs to (the wrappers look
there first too).

It refuses anything but macOS on Apple Silicon, copies with `ditto`, removes the
`com.apple.quarantine` flag from its own installed folder only, links the skill into
Claude Code (asking before it replaces another `harness-slides` there, never deleting
that install's files; a real folder is moved to `~/.claude/harness-slides.before-bundle.<time>`), checks each tool runs, runs
`doctor`, and signs in to Google: skipped when `gcloud auth print-access-token` and
`drive check` already pass, otherwise `gcloud auth login --enable-gdrive-access --force`
opens the browser. It ends with example prompts. It changes no shell startup files or
system settings.

A tool that fails its check, or a doctor run that fails, is reported and the install still
reaches sign-in and the instructions; a failed tool check makes it exit 1 at the end. An
upgrade copies the new bundle beside the old one and swaps them; if the swap fails or the
run is stopped, the previous install is put back (now or on the next run), and leftovers
of stopped runs are removed. `--uninstall` says where a folder moved aside by `--force` is
and offers to put it back (a y/N question in Terminal; `--restore-previous` without asking).

### Harness Brand

After Harness Slides is linked and checked, `install.sh` verifies `wheels/` against
`bundle.json` and runs Harness Brand's own installer with the bundled node
(`install-mac.mjs --yes --data <bundle>/brands`), with `BRAND_PYTHON` the bundled Python and
`PIP_NO_INDEX=1`/`PIP_FIND_LINKS=<bundle>/wheels`, so `rebrand setup` builds its venv offline
(a `git` stand-in on PATH keeps the CLT install dialog from opening for its revision lookup).
Harness Brand lands at its standard place (`~/Library/Application Support/Harness Brand`),
links `harness-brand` and the shortcuts (`broadcom-brand`, `tanzu-brand`,
`true-source-brand`) into `~/.claude/skills` and `~/.codex/skills`, and records the brands
folder in `~/.config/harness-brand/data`. Then `installer/rewrite-harness-brand.mjs` points
the commands its skill files tell the agent to run at the bundle (`"<bundle>/bin/node"
scripts/harness-brand.mjs`, `"<bundle>/bin/python3" scripts/brand.py`) and adds a note to run
`node`, `python3` and `gcloud` from `<bundle>/bin/`; it stops the install with an error when an
expected command is missing, so a Harness Brand release that words them differently is caught.
Running Harness Brand's `rebrand setup` by hand regenerates the shortcut skills without those
changes: re-run `install.sh` instead.

Before changing anything it asks (y/N; no terminal: stops; `--force`: goes ahead) when Harness
Brand was installed by something else, the brands-folder setting names another folder, or a
shortcut name links elsewhere. It stops when `harness-brand` or a shortcut name is a real folder
it did not make. A brands-folder setting changed since the last install is asked about again.

### Upgrades and the cheat sheet

Running any version's `install.sh` over an installed bundle replaces it (bundle, Harness Brand from
the zip, brands, wheels, skill links) without asking about what the bundle itself installed, keeps
the install record of what was there before the first install, skips LibreOffice and Google sign-in
when they are already in place, and prints `Upgraded Harness Slides bundle <old> → <new>`.

`cheat-sheet/cheat-sheet.html` (self-contained HTML and CSS, system fonts) is printed by the build
with headless Chrome (`HARNESS_CHROME` overrides
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`; the build stops without it) to
`Harness Slides Cheat Sheet.pdf`, at most two US-Letter pages, at the top of the zip and in the
installed bundle folder. The install's closing text gives its installed path.

### What uninstall puts back

The install keeps a record outside the bundle folder
(`~/Library/Application Support/.Harness Slides Bundle.record/`), so `./uninstall.sh` (shipped next
to `install.sh` in the zip; it runs `install.sh --uninstall` and passes options on) also works after
the bundle folder is gone. The record holds: where `~/.claude/skills/harness-slides` led before
(when it was a link to another install); every skill link the Harness Brand install made or
re-pointed in `~/.claude/skills`, `~/.codex/skills` and `~/.agents/skills`, with its earlier target;
the brands-folder setting found; whether the bundle installed Harness Brand, or a copy of the
Harness Brand release that was there before (taken once, before its installer runs); and the folders
the install created. A reinstall keeps what the first install recorded.

`./uninstall.sh` puts each link back to its earlier target (or removes one the bundle made), but only
while it still leads where the bundle set it, and says so otherwise; it warns when an earlier target
no longer exists. It puts back the earlier Harness Brand release and `current` link (or removes
Harness Brand when the bundle installed it), the brands-folder setting, a Google Cloud CLI settings
folder the install created if nobody signed in with it, Harness Brand's cache when there was none
before the first install, and empty folders it created; a real
`harness-slides` folder moved aside comes back with `--restore-previous`. It ends with a summary of
what it removed and what it put back. Without a readable record it removes only skill links into the
bundle folder and says what to check.

### Testing on a Mac that already has the developer installs

On a Mac with the repository installs of Harness Slides and Harness Brand (skill links to
`~/Library/Application Support/Harness Slides/current` and `…/Harness Brand/current`, and a
`~/.config/harness-brand/data` setting), `./install.sh` asks before replacing them (or use `--force`),
and `./uninstall.sh` afterwards puts the previous links, the previous Harness Brand release with its
files, and the brands-folder setting back. For a true first-install test, use a second macOS user
account, which has none of them.

The `bin/` wrappers follow links to themselves, so linking e.g. `~/bin/gcloud` to
`<bundle>/bin/gcloud` works.

## Test a build

```sh
tmp="$(mktemp -d)"; mkdir "$tmp/home"
ditto -x -k dist/harness-slides-macos-arm64-*.zip "$tmp"
cd "$tmp"/harness-slides-macos-arm64-*/
env -i HOME="$tmp/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin bash install.sh --skip-login
b="$tmp/home/Library/Application Support/Harness Slides Bundle"
env -i HOME="$tmp/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin "$b/bin/harness-slides" doctor
cd "$tmp/home/Library/Application Support/Harness Brand/current"
env -i HOME="$tmp/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin "$b/bin/node" scripts/harness-brand.mjs doctor
cd "$tmp"/harness-slides-macos-arm64-*/
env -i HOME="$tmp/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin ./uninstall.sh
```
