# macOS bundle (maintainers)

Builds `dist/harness-slides-macos-arm64-<version>.zip`: Harness Slides with every tool it
needs, for colleagues on Apple Silicon Macs who should not have to clone the repository
or install Homebrew, Node, Python, gcloud or Poppler. They unzip it, run `./install.sh`,
and get the skill in Claude Code with Google Cloud CLI signed in.

This is separate from the repository installer (`scripts/Install-Harness-Slides.sh` →
`scripts/install.mjs`), which is unchanged and keeps working. The zip is not uploaded
or published anywhere by these tools; share it however you like.

## Build

On an Apple Silicon Mac with Homebrew's `poppler` installed (`brew install poppler`),
from the repository root:

```sh
node tools/bundle-macos/build.mjs            # writes dist/harness-slides-macos-arm64-<version>.zip and .sha256
node tools/bundle-macos/build.mjs --keep-work  # also keeps the staged folder in dist/.work-<pid>/
```

The zip is built from the committed `HEAD` (uncommitted changes are left out, with a
warning). It needs network access to nodejs.org, github.com (and its release-asset
CDN), dl.google.com and registry.npmjs.org. Downloads are cached in `dist/.cache/`
and verified on every build. Build time is a few minutes; the zip is about 165 MB.

The build:

1. Downloads the pins in `versions.env` and checks each sha256. Node and Python are
   also checked against the publisher's checksum file (`SHASUMS256.txt`, `SHA256SUMS`).
   Google publishes no checksum file for the gcloud tarball: its pin was computed on
   first download (trust on first use). Any mismatch stops the build.
2. Copies the runtime payload (the same folders as `scripts/install.mjs`) from `HEAD`,
   replaces its `SKILL.md` with `SKILL.md.template`, and runs
   `npm ci --omit=dev --ignore-scripts` with the downloaded Node.
3. Copies the guidance of the same commit (`SKILL.md`, `references/`, `guidance/`) into
   `guidance/` with `guidance-source.json` naming the commit. The installed skill starts
   work with `sync-guidance.mjs start --from-dir <bundle>/guidance`: offline, no Git.
4. Copies `pdftoppm` and `pdfinfo` from Homebrew with every non-system library they load,
   rewrites the install names to `@loader_path`, removes Homebrew rpaths, re-signs each
   file ad hoc (`codesign -f -s -`) and adds a fontconfig file pointing at macOS's fonts.
5. Adds the `wrappers/` (`bin/node`, `python3`, `gcloud`, `pdftoppm`, `pdfinfo`,
   `harness-slides`), license texts and `THIRD_PARTY_NOTICES.md`, `install.sh` and
   `README.txt`.
6. Self-checks with nothing from this Mac on PATH: each tool runs, no Poppler file
   refers to Homebrew, and an offline guidance start succeeds. Then zips with `ditto`.

## Updating pins

Edit `versions.env`: change the version, URL and sha256 together.

- Node: take the `darwin-arm64.tar.gz` line from `https://nodejs.org/dist/vX.Y.Z/SHASUMS256.txt`.
- Python: take the `cpython-3.12.*-aarch64-apple-darwin-install_only.tar.gz` line from the
  release's `SHA256SUMS` at github.com/astral-sh/python-build-standalone.
- gcloud: download `google-cloud-cli-<version>-darwin-arm.tar.gz` and run `shasum -a 256` on it.
- Poppler: `brew upgrade poppler` on the build Mac, then set `POPPLER_VERSION` to the new
  `Cellar/poppler/<version>` (the build stops while they differ). `bundle.json` records the
  version and the sha256 of every shipped Poppler binary and library (`popplerFiles`).

`bundle.json`'s `builtAt` is the source commit's time (or `SOURCE_DATE_EPOCH`), so rebuilding a
commit records the same manifest; the zip itself is not byte-reproducible.

## What the zip contains

```text
harness-slides-macos-arm64-<version>/
  install.sh  README.txt  THIRD_PARTY_NOTICES.md
  payload/    -> copied to ~/Library/Application Support/Harness Slides Bundle/
    bin/      wrappers: put bin/ first on PATH, set CLOUDSDK_PYTHON and FONTCONFIG_FILE, exec the tool
    runtime/  the skill (Claude Code links ~/.claude/skills/harness-slides here)
    guidance/ guidance pinned to this zip
    vendor/   node, python, gcloud, poppler
    licenses/ bundle.json  THIRD_PARTY_NOTICES.md
```

The runtime is unchanged: it finds `python3`, `pdftoppm`, `pdfinfo` and `gcloud` by name,
and the bundled `bin/node` puts the bundle's `bin/` first on PATH for everything it starts.
The installed `SKILL.md` names the installed folder (filled in by `install.sh`) and tells
the agent to run every command with `<bundle>/bin/node`.

Not bundled: LibreOffice (optional, for local previews: `brew install --cask libreoffice`;
the wrappers use `/Applications/LibreOffice.app` when `soffice` is not on PATH) and
Harness Brand.

## install.sh

```sh
./install.sh               # install or upgrade in place, then Google sign-in
./install.sh --skip-login  # no Google sign-in
./install.sh --force       # replace another ~/.claude/skills/harness-slides without asking
./install.sh --uninstall   # remove the bundle folder; the skill link only if it points to the bundle
./install.sh --uninstall --restore-previous  # also put back a folder an earlier --force moved aside
```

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
env -i HOME="$tmp/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin bash install.sh --uninstall
```
