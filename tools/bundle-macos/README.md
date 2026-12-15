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
node tools/bundle-macos/build.mjs --harness-brand CLONE --brand-data DIR   # a local clone of Harness Brand; another brands folder
node tools/bundle-macos/build.mjs --update-poppler   # re-pin Poppler's bottles (see Updating pins)
```

Harness Brand is the commit pinned in `versions.env` (`HARNESS_BRAND_VERSION`, `HARNESS_BRAND_COMMIT`),
never the one installed on this Mac: the build fetches that commit from GitHub, or takes it from the
clone given with `--harness-brand` (committed files only). `--brand-data` defaults to the brands
folder Harness Brand reports (`harness-brand data`). The build stops with a message when either
cannot be found.

A version number is never two different zips: when `dist/` already holds a zip of this version built
from another commit, or with other brands, the build stops and leaves it alone. Raise the version, or
move that zip away if nobody has it. The build also refuses uncommitted changes in this folder.

Beside the zip and its `.sha256` the build writes `Harness Slides <version> - install instructions.txt`
from `instructions.txt.template`, with the checksum filled in. Put the download link in it before you
send it; an earlier copy you edited is renamed, not replaced.

The zip is built from the committed `HEAD` (uncommitted changes are left out, with a
warning). It needs network access to nodejs.org, github.com (and its release-asset
CDN), dl.google.com, registry.npmjs.org, pypi.org and files.pythonhosted.org. Downloads are
cached in `dist/.cache/` and verified on every build (the wheels are downloaded each build and
pinned by sha256 in `bundle.json`). Build time is a few minutes; the zip is about 155 MB.

The build:

1. Downloads the pins in `versions.env` and checks each sha256. Node and Python are
   also checked against the publisher's checksum file (`SHASUMS256.txt`, `SHA256SUMS`).
   Google publishes no checksum file for the gcloud tarball: its pin was computed on
   first download (trust on first use). Any mismatch stops the build. The Node binary is
   stripped of local symbols (`strip -x`) and re-signed ad hoc. gcloud is cut down to what
   Harness Slides and Harness Brand run (`auth login --enable-gdrive-access`,
   `auth print-access-token`, `auth list`, `config`, `version`, `info`): gsutil, bq, the other
   command groups and API clients, the declarative schemas, the libraries only those use,
   completion data and release notes are removed (`pruneGcloud` in `build.mjs`).
2. Copies the runtime payload (the folders `scripts/install.mjs` copies, without
   `examples/`, which nothing at run time reads) from `HEAD`, replaces its `SKILL.md` with
   `SKILL.md.template`, and runs `npm ci --omit=dev --ignore-scripts` with the downloaded Node,
   then removes the packages' source maps, type declarations, readmes and changelogs (unless the
   package's code names the file), test and docs folders, and the type-only `@types` and
   `undici-types`.
3. Copies the guidance of the same commit (`SKILL.md`, `references/`, `guidance/`) into
   `runtime/bundled-guidance/` with `guidance-source.json` naming the commit. The installed
   skill starts work with `sync-guidance.mjs start --from-dir <bundle>/runtime/bundled-guidance`,
   and a runtime carrying that folder uses it for any `start` given no folder or revision, so
   Harness Brand's `guidance start` (which passes only a project) is offline too. No Git.
4. Takes `pdftoppm`, `pdfinfo` and `pdftotext` with every non-system library they load from Homebrew's
   bottles for macOS 15 (`arm64_sequoia`), pinned with their sha256 in `poppler-bottles.json`
   and downloaded from ghcr.io, not from the build Mac's Homebrew, whose builds target the build
   Mac's own macOS. Resolves the bottles' `@@HOMEBREW_PREFIX@@` load paths, rewrites the install
   names to `@loader_path`, removes the rpaths, re-signs each file ad hoc (`codesign -f -s -`)
   and adds a fontconfig file pointing at macOS's fonts.
5. Adds the `wrappers/` (`bin/node`, `python3`, `gcloud`, `pdftoppm`, `pdfinfo`, `pdftotext`,
   `harness-slides`; `env.sh` also sets `HARNESS_SLIDES_ROOT` to the bundle's runtime).
6. Copies what Harness Brand's own installer ships, at the pinned commit, into `harness-brand/`, and the brands into
   `brands/`: each brand's `pack/`, `rebrand/`, `apply-brand/` and `sources/` (pack check verifies the sealed
   sources), plus each icon library's `library.zip` (its `sources/` and `contact-sheet.svg` are for rebuilding it),
   `README.md` and `VERSION`; not the brands repository's `.git`, `docs/` or `scripts/`. `brand-shortcuts.txt` lists
   the shortcut skills from each brand's `rebrand/entry.json`. `pip download`s the rebranding packages (with the
   bundled Python, for its version and macOS arm64) into `wheels/`: exactly the files whose sha256 is in
   `wheels.txt`, which must hold every pin of Harness Brand's `rebrand/requirements.txt`. `bundle.json` records the
   Harness Brand version and commit, the brands' `VERSION` and Git commit, and each wheel's sha256. Then trims the
   Python: one interpreter, `bin/python3` (no `python`/`python3.x` copies), no `libpython` (the interpreter is
   static), Tcl/Tk, tkinter, IDLE, turtledemo, pydoc topics, headers or base `pip` (`ensurepip` stays, so venvs
   work).
7. License texts and `THIRD_PARTY_NOTICES.md`, `install.sh` and `README.txt`.
8. Replaces every symbolic link with a copy of its file (drops npm's `.bin` link and any link
   to a folder inside test fixtures), since shared and network folders cannot copy links. Checks that
   every binary and library in the payload supports macOS 15 (`MIN_MACOS`; `install.sh` refuses
   older versions). Self-checks with nothing from this Mac on PATH: each tool runs, gcloud's
   `auth list`, `auth login --help`, `auth print-access-token --help`, `config list` and `info`
   run, and a bogus sign-in code (`auth login`) and dummy refresh token
   (`auth activate-refresh-token`) are refused without any Python import error,
   the example composition compiles and renders with the trimmed `node_modules`, `vendor/python/bin` holds only `python3`, each runtime npm dependency imports, no Poppler
   file refers to Homebrew, offline guidance starts succeed both ways, the bundled Harness Brand runs and finds
   every brand usable, the rebranding requirements install offline from `wheels/`, and the rebranding Python, started
   directly as a brand shortcut does, finds `gcloud`, `pdftoppm` and `pdftotext` (Harness Brand 1.6.1 or later). Then
   removes the `__pycache__` folders the checks wrote, adds the per-component digests to
   `bundle.json` (`components`, used by upgrades), runs the staged `install.sh` and `uninstall.sh`
   in a temporary home (`check-install.mjs`: everything linked, nothing left behind) and zips with `ditto`.

## Updating pins

Edit `versions.env`: change the version, URL and sha256 together.

- Node: take the `darwin-arm64.tar.gz` line from `https://nodejs.org/dist/vX.Y.Z/SHASUMS256.txt`.
- Python: take the `cpython-3.X.*-aarch64-apple-darwin-install_only.tar.gz` line from the
  release's `SHA256SUMS` at github.com/astral-sh/python-build-standalone. The wheel tag
  (`cp3X`) follows `PYTHON_VERSION`. Pick the newest 3.X for which every pinned package in
  Harness Brand's `rebrand/requirements.txt` and `scripts/images/requirements.txt` has a
  macOS arm64 wheel (colleagues have no compiler): `pip download --only-binary=:all:
  --platform macosx_11_0_arm64 --python-version 3.X --implementation cp --abi cp3X -r FILE`.
- gcloud: download `google-cloud-cli-<version>-darwin-arm.tar.gz` and run `shasum -a 256` on it.
  `pruneGcloud` stops the build if a file it relies on has moved; check its lists against the release.
- Harness Brand: set `HARNESS_BRAND_COMMIT` to a commit on its `main` and `HARNESS_BRAND_VERSION` to that
  commit's version. When its `rebrand/requirements.txt` changed, change `wheels.txt` with it: run the
  `pip download` above and take each file's `shasum -a 256`.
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
  install.sh  uninstall.sh  README.txt  THIRD_PARTY_NOTICES.md
  payload/    -> copied to ~/Library/Application Support/Harness Slides Bundle/
    bin/      wrappers: put bin/ first on PATH, set CLOUDSDK_PYTHON, FONTCONFIG_FILE and HARNESS_SLIDES_ROOT, exec the tool
    runtime/  the skill (Claude Code links ~/.claude/skills/harness-slides here)
      bundled-guidance/  guidance pinned to this zip
    vendor/   node, python, gcloud, poppler
    harness-brand/  Harness Brand release, installed by its own installer
    brands/   the brand packs (Harness Brand's brands folder)
    wheels/   Python wheels for Harness Brand's rebranding runtime
    installer/rewrite-harness-brand.mjs  installer/components.mjs  brand-shortcuts.txt
    licenses/ bundle.json  THIRD_PARTY_NOTICES.md  Harness Slides Cheat Sheet.pdf
```

The runtime is unchanged: it finds `python3`, `pdftoppm`, `pdfinfo`, `pdftotext` and `gcloud` by name,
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
./install.sh --diagnose    # change nothing: write a report on this Mac and the install (see Logs below)
```

It runs on macOS 15 or later (uninstall on any version).

### An earlier Harness Slides

`install.sh` replaces a Harness Slides that the repository installer set up, of any version,
without asking: the shared runtime `~/Library/Application Support/Harness Slides` and each
`harness-slides` entry in `~/.claude/skills`, `~/.agents/skills`, `~/.cursor/skills` and
`$CODEX_HOME/skills` that links into it or is a copied skill folder (its `SKILL.md` says `name:
harness-slides`). It lists them before changing anything. Once the bundle is copied, the shared
runtime goes to the Trash (or to the kept folder below if the Trash cannot be written), the links
lead to the bundle, and a skill folder, which may hold someone's work, is moved aside whole and kept.
Uninstall removes those links. `~/.local/share/harness-slides` (previews, the Drive preview
pool) and `~/.harness-slides-images` are the runtime's own data and are kept. Any other
`~/.claude/skills/harness-slides` (a link elsewhere, a Git checkout) still gets the
`Replace it?` question. Uninstall cannot put the earlier install back; reinstall it with the
repository installer.

### What a person made is kept

Nothing a person added or changed is deleted. `install.sh` records the sha256 of each file it puts
in `brands/` (`brands.sha256` in the install record). When an upgrade replaces `brands/`, a brand folder
added by hand stays where it is, and files added to or changed in a brand the bundle carries are
copied to `~/Harness Slides kept files/<time>/brands/…`. Uninstall first moves there every such file,
anything else it does not know at the top of the bundle folder, and rebranding runs; if it cannot, it
removes nothing. Both list what they kept under `Kept for you`. An install by 1.8.0 or earlier has no
such record: its files are compared with the zip's.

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

A tool that fails its check, or a doctor run that fails, is reported and the install still reaches sign-in and the
instructions, under a heading that says not all of it works; a failed tool check makes it exit 1 at the end.

An upgrade over a bundle whose `bundle.json` lists component digests (1.7.0 and later) copies
only the components that changed. `bundle.json`'s `components` gives each component (every
entry of the payload except `bundle.json`, with `vendor/node`, `vendor/python`, `vendor/gcloud`
and `vendor/poppler` separate) a sha256 over its sorted paths, executable bits, sizes and
contents, plus its file count and size. The installed bundle's node compares the installed and
new digests. A component is reused when its digest is unchanged and the installed copy still
has the file count and size the installed `bundle.json` records (Python's `__pycache__` and
`.DS_Store` aside; `runtime/SKILL.md`, which the install fills in, counts by name only), and its
tool still runs. Before it copies, the install checks the free space: what it copies and 150 MB. The
others are copied beside the install, swapped in one by one (each old one listed in, then moved
to, `.Harness Slides Bundle.replaced.<pid>`), and `bundle.json` is written last. If a copy or
swap fails, every component moved so far is put back, so the earlier install is as it was; if a
part cannot be put back, it stays in the `replaced` folder and the install says to run it again.
If the run is stopped part way, the next run puts every earlier component back before it goes on
(the earlier `bundle.json` is still in place); one stopped after it marked the upgrade done keeps
the new components. A replaced `brands/` keeps any brand folder neither bundle carries (added by
hand), and a replaced `harness-brand/` keeps `rebrand/.state` and `rebrand/runs` (not
`rebrand/.venv`, which Harness Brand's setup rebuilds); the full copy below does the same. The
install prints `reused`/`replaced` (with why: new, changed, missing, changed on disk, does not run)/`removed`
per component, anything kept, and the totals copied and reused. A fresh install,
an earlier bundle without digests (1.6.x), or a comparison that cannot run copies the whole
bundle beside the old one and swaps them, as before; if that swap fails or the run is stopped,
the previous install is put back (now or on the next run). Leftovers of stopped runs are removed. `--uninstall` says where a folder moved aside by `--force` is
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
Harness Brand's and pip's output goes to the log; the screen shows its last lines only when it fails.
Running Harness Brand's `rebrand setup` by hand regenerates the shortcut skills without those
changes: re-run `install.sh` instead.

Before changing anything it asks (y/N; no terminal: stops; `--force`: goes ahead) when Harness Brand was installed
by something else, the brands-folder setting names another folder, or a shortcut name links elsewhere; also when the
installed Harness Brand is newer than the zip's, or was updated by its own installer since (then it counts as the
person's: copied, and put back on uninstall). It stops when `harness-brand` or a shortcut name is a real folder it
did not make. A brands-folder setting changed since the last install is asked about again.

### Upgrades and the cheat sheet

Running any version's `install.sh` over an installed bundle replaces it (the changed components
of the bundle, see above; Harness Brand from the zip, brands, wheels, skill links) without asking about what the bundle itself installed, keeps
the install record of what was there before the first install, skips LibreOffice and Google sign-in
when they are already in place, and prints `Upgraded Harness Slides bundle <old> → <new>` (`Reinstalled` or
`Went back from` when it is the same or an older version).

`cheat-sheet/cheat-sheet.html` (self-contained HTML and CSS, system fonts) is printed by the build with headless
Chrome (`HARNESS_CHROME` overrides `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`; the build stops
without it) to `Harness Slides Cheat Sheet.pdf`, at most two US-Letter pages, in the installed bundle folder. The
install's closing text gives its installed path.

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
no longer exists. With a Harness Brand it installed it removes every link that leads into it. One that was
updated since stays, with its links. It puts back the earlier Harness Brand release and `current` link (or removes
Harness Brand when the bundle installed it), the brands-folder setting, a Google Cloud CLI settings
folder the install created if nobody signed in with it, Harness Brand's cache when there was none
before the first install, and empty folders it created; a real
`harness-slides` folder moved aside comes back with `--restore-previous`. It ends with a summary of
what it removed and what it put back. Without a readable record it removes only skill links into the
bundle folder and says what to check.

### Logs and --diagnose

Every run (install, upgrade, uninstall) writes `~/Library/Logs/Harness Slides/install-<YYYYmmdd-HHMMSS>.log`
(folder 700, file 600; the newest 10 are kept, and the newest 10 `diagnose-*.log`). If the folder cannot be written the
run says so and goes on without a log. The terminal shows what it showed before, plus one `Log: ~/…` line at the end
(when a warning was printed, a line naming the log instead).

- **Header**, before anything changes: options, this folder (path, its bundle's version and commit, the volume's free
  space and type from `df`/`mount`, whether it is cloud-synced, the `com.apple.quarantine` flag on `install.sh` and
  the payload's node), macOS version and build, chip and the Rosetta flag, bash, the login shell and whether stdin and
  stdout are terminals, free space on the home volume, the `HARNESS_*`, `CLOUDSDK_CONFIG`, `CODEX_HOME`,
  `CLAUDE_CONFIG_DIR` and `XDG_CONFIG_HOME` variables (values of names that look secret are not logged), the installed
  bundle and its install record, leftovers of stopped runs, the repository-installed Harness Slides, Harness Brand
  (its `current` link, version, venv) and its brands-folder setting, every entry of `~/.claude/skills`,
  `~/.agents/skills`, `~/.cursor/skills` and `$CODEX_HOME/skills` (links with their targets), the Command Line Tools
  (`pkgutil`, `xcode-select -p`: neither opens the install dialog), Homebrew's path, whether the Google Cloud CLI
  settings folder and credential files exist, and LibreOffice's version.
- **Output**: all the run prints, stdout and stderr, each line timestamped (` !` marks stderr, ` #` a line written to the
  log only, such as the full output of each tool check, the doctor report and each answer to a prompt). `/usr/bin/perl`
  reads the script's stdout and stderr from two named pipes and copies each byte to the terminal as it arrives, so
  prompts without a newline show at once; stdin stays the terminal, so `read` and `[ -t 0 ]` behave as before, and the
  exit status is the script's own. `gcloud auth login` runs on the terminal directly (after the output before it is
  shown) and is not logged, as it prints the account. Without perl the log holds the header and notes only.
- **Privacy**: as each line is written the home folder (as given and its real path) becomes `~`, and `ya29.` and `1//`
  tokens, `refresh_token`/`access_token`/`client_secret`/`password` values and email addresses are removed. Nothing
  reads gcloud's credential files or prints a token; brand assets are not listed, only brand ids.
- **Failure summary**: a question answered no, or something to settle first (too little space, another folder in the
  way), is said plainly with `Log:` only. On any other non-zero exit (`die`, a command that fails under `set -e`,
  recorded by an `ERR` trap with `errtrace`, an upgrade rolled back, Ctrl-C) the run prints `Harness Slides install
  failed` with the step (the last `==>` heading, or a log-only step such as `Checking this folder and what is
  installed`), the error (the `die` message, or the failing command, its exit status and line), the last 15 lines of
  that step's output, and `Full log:` with the path, which it copies to the clipboard with `pbcopy`
  (`HARNESS_BUNDLE_NO_CLIPBOARD`, for tests, skips that). The EXIT trap is `log_finish`; the steps' own cleanup and
  rollback handlers are set as `exit_hook`, which it runs first.

`./install.sh --diagnose` (from the unzipped folder, installed or not) changes nothing but the Logs folder. It
writes the header facts to `diagnose-<time>.log` and adds the installed bundle's `bundle.json` (versions, each
component and whether it is on disk), each bundled tool's version check, `harness-slides version` and a compact
`doctor`, Harness Brand's `doctor` and `brands` (ids and usable only), Poppler's `fonts.conf`, `gcloud version`,
whether anyone is signed in to gcloud (the accounts in its settings folder are counted read-only; no credential is
read, copied or logged), and imports with the bundled node (the runtime's packages), Python and Harness Brand's
venv. The tools run in a temporary folder, removed however the run ends (without one the tools are not checked),
with no Python bytecode written and gcloud's file logging, metadata-server and update checks off. It prints a short
summary, the problems found, the latest install log and the report's path (copied to the clipboard).
`tests/install-log.test.mjs` runs `--diagnose` and a failing install with HOME a temporary folder.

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

The build runs the installer itself. To run it again on an unzipped folder, in a temporary home:

```sh
node tools/bundle-macos/check-install.mjs ~/Downloads/harness-slides-macos-arm64-<version>
```

`tests/bundle-install.test.mjs` covers install, upgrade, uninstall and interrupted runs against a stand-in
bundle (no downloads); CI runs it on an Apple Silicon Mac. By hand:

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
