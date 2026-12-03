#!/bin/bash
# Harness Slides for macOS (Apple Silicon): installs the bundle in this folder into
#   ~/Library/Application Support/Harness Slides Bundle
# and links it into Claude Code as ~/.claude/skills/harness-slides. Re-run to upgrade in place.
#
#   ./install.sh               install or upgrade, then sign in to Google (opens the browser)
#   ./install.sh --skip-login  install or upgrade without the Google sign-in
#   ./install.sh --force       replace another harness-slides skill link without asking
#   ./install.sh --uninstall   remove the bundle folder, and the skill link if it points to the bundle
#   ./install.sh --uninstall --restore-previous
#                              also put back a harness-slides folder an earlier --force moved aside
#
# It changes nothing else: no shell startup files, no system settings, no other skill installs.
set -euo pipefail

skip_login=0 force=0 uninstall=0 restore_previous=0
for arg in "$@"; do
  case "$arg" in
    --skip-login) skip_login=1 ;;
    --force) force=1 ;;
    --uninstall) uninstall=1 ;;
    --restore-previous) restore_previous=1 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || die "This bundle is for macOS only."
arch="$(uname -m)"
if [ "$arch" != arm64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" != 1 ]; then
  die "This bundle is for Apple Silicon (arm64) Macs only; this Mac reports $arch."
fi
[ -n "${HOME:-}" ] && [ -d "$HOME" ] || die "HOME is not set to a folder."

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
parent="$HOME/Library/Application Support"
dest="$parent/Harness Slides Bundle"
skills="$HOME/.claude/skills"
link="$skills/harness-slides"
runtime="$dest/runtime"
# Where install --force moves a real harness-slides folder it displaces: outside the skills folder, so Claude Code
# does not load it as a second skill. The timestamp makes the newest sort last.
aside_prefix="$HOME/.claude/harness-slides.before-bundle."
staging_prefix="$parent/.Harness Slides Bundle.installing."
previous_prefix="$parent/.Harness Slides Bundle.previous."

# Folders left by an install that was stopped part-way. One whose installer is still running is left alone. If the
# bundle folder itself is missing, the newest previous copy is put back first, so a stopped upgrade loses nothing.
clean_stale() {
  local item pid newest=""
  for item in "$previous_prefix"*; do
    [ -d "$item" ] && [ -f "$item/bundle.json" ] || continue
    pid="${item##*.}"; if kill -0 "$pid" 2>/dev/null; then continue; fi
    newest="$item"
  done
  if [ -n "$newest" ] && [ ! -e "$dest" ]; then mv "$newest" "$dest"; say "Restored the previous bundle left by a stopped install."; fi
  for item in "$previous_prefix"* "$staging_prefix"*; do
    [ -e "$item" ] || continue
    pid="${item##*.}"; if kill -0 "$pid" 2>/dev/null; then continue; fi
    rm -rf "$item"; say "Removed a leftover from a stopped install: $item"
  done
}

newest_aside() { local item found=""; for item in "$aside_prefix"*; do [ -e "$item" ] && found="$item"; done; printf '%s' "$found"; }

# Where the existing skill link leads: none, bundle, or other.
link_state() {
  if [ -L "$link" ]; then
    if [ "$(readlink "$link")" = "$runtime" ]; then echo bundle; else echo other; fi
  elif [ -e "$link" ]; then echo other
  else echo none; fi
}

if [ "$uninstall" = 1 ]; then
  step "Uninstalling Harness Slides bundle"
  case "$(link_state)" in
    bundle) rm "$link"; say "Removed the Claude Code skill link $link" ;;
    other) say "Left $link alone: it is not this bundle's link." ;;
    none) say "No Claude Code skill link to remove." ;;
  esac
  if [ -d "$dest" ]; then
    [ -f "$dest/bundle.json" ] || die "$dest does not look like this bundle (no bundle.json); left it alone."
    rm -rf "$dest"; say "Removed $dest"
  else
    say "No bundle folder at $dest"
  fi
  for item in "$previous_prefix"* "$staging_prefix"*; do
    [ -e "$item" ] || continue
    rm -rf "$item"; say "Removed a leftover from a stopped install: $item"
  done
  # A harness-slides folder that an earlier install --force moved aside.
  aside="$(newest_aside)"
  if [ -n "$aside" ]; then
    say "A harness-slides skill folder that this bundle replaced was kept at: $aside"
    if [ -e "$link" ] || [ -L "$link" ]; then
      say "It was not put back, because $link is in use."
    else
      restore=0
      if [ "$restore_previous" = 1 ]; then restore=1
      elif [ -t 0 ]; then
        printf 'Put it back at %s? [y/N] ' "$link"; read -r answer || answer=
        case "$answer" in y|Y|yes|YES) restore=1 ;; esac
      fi
      if [ "$restore" = 1 ]; then
        mkdir -p "$skills"; mv "$aside" "$link"; say "Restored it to $link"
      else
        say "Left it there. To put it back: ./install.sh --uninstall --restore-previous  (or move it to $link yourself)"
      fi
    fi
  fi
  # Poppler's font cache, made by the bundle's fontconfig file.
  if [ -d "$HOME/Library/Caches/Harness Slides Bundle" ]; then rm -rf "$HOME/Library/Caches/Harness Slides Bundle"; say "Removed the bundle's font cache."; fi
  say "Google Cloud CLI sign-in (~/.config/gcloud) and your decks were left as they are."
  exit 0
fi

payload="$here/payload"
[ -f "$payload/bundle.json" ] || die "No payload next to install.sh; run it from the unzipped harness-slides-macos-arm64 folder."
version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$payload/bundle.json" | head -1)"
say "Harness Slides $version for macOS (Apple Silicon)"

# Decide about the skill link before changing anything.
replace_link=0
case "$(link_state)" in
  other)
    if [ -L "$link" ]; then what="a link to $(readlink "$link")"; else what="a folder or file that is not this bundle"; fi
    say ""
    say "Claude Code already has a harness-slides skill at $link: $what."
    say "Installing points that name at this bundle instead. The other install's files are not deleted."
    if [ "$force" = 1 ]; then replace_link=1
    elif [ -t 0 ]; then
      printf 'Replace it? [y/N] '; read -r answer || answer=
      case "$answer" in y|Y|yes|YES) replace_link=1 ;; *) die "Left the existing skill in place; nothing was installed. Re-run with --force to replace it." ;; esac
    else die "Left the existing skill in place; nothing was installed. Re-run in Terminal to answer, or with --force."
    fi ;;
esac

step "Copying the bundle to $dest"
mkdir -p "$parent"
clean_stale
staging="$staging_prefix$$"
old="$previous_prefix$$"
rm -rf "$staging" "$old"
# On any exit before the swap is complete: drop the new copy, and put the previous install back if it was moved.
on_exit() { rm -rf "$staging"; if [ -d "$old" ] && [ ! -e "$dest" ]; then mv "$old" "$dest" && say "Put the previous install back at $dest."; fi; }
trap on_exit EXIT
ditto "$payload" "$staging"
# Files from a downloaded zip carry macOS's quarantine flag, which stops the bundled tools from running.
# It is removed from this bundle's own installed folder only.
xattr -dr com.apple.quarantine "$staging" 2>/dev/null || true
say "Removed the macOS download quarantine flag from the installed bundle folder only."
# The skill entry names the installed folder, so Claude Code runs the bundled tools by full path.
"$staging/vendor/node/bin/node" -e '
const fs = require("fs"), [file, bundle] = process.argv.slice(1);
fs.writeFileSync(file, fs.readFileSync(file, "utf8").split("@BUNDLE@").join(bundle));
' "$staging/runtime/SKILL.md" "$dest"
if [ -e "$dest" ]; then
  [ -f "$dest/bundle.json" ] || die "$dest exists but is not this bundle; move it aside and run again."
  mv "$dest" "$old"
fi
if ! mv "$staging" "$dest"; then
  if [ -d "$old" ] && [ ! -e "$dest" ]; then mv "$old" "$dest"; fi
  die "Could not move the new bundle into place. The previous install, if any, is back at $dest; nothing else changed."
fi
trap - EXIT
rm -rf "$old"
say "Installed $(sed -n 's/.*"commit": *"\([^"]\{12\}\).*/\1/p' "$dest/bundle.json" | head -1) to $dest"

step "Linking into Claude Code"
mkdir -p "$skills"
if [ "$replace_link" = 1 ] && [ ! -L "$link" ]; then
  aside="$aside_prefix$(date +%Y%m%d%H%M%S)"
  mv "$link" "$aside"; say "Moved the existing $link aside to $aside (nothing deleted; ./install.sh --uninstall --restore-previous puts it back)."
fi
ln -sfn "$runtime" "$link"
say "$link -> $runtime"

step "Checking the bundled tools"
bin="$dest/bin"
failed=""
# A tool that does not run is reported and remembered; the install carries on to sign-in and the instructions,
# and exits non-zero at the end.
check() {
  local name="$1" out; shift
  if out="$("$@" 2>&1)"; then say "  ok  $name: $(printf '%s' "$out" | tr -s ' \n' '  ' | cut -c1-80)"
  else say "  FAILED  $name:"; printf '%s\n' "$out" | tail -5 | sed 's/^/      /'; failed="$failed $name"; fi
}
check node "$bin/node" --version
check python3 "$bin/python3" --version
check gcloud "$bin/gcloud" --version
check pdftoppm "$bin/pdftoppm" -v
check pdfinfo "$bin/pdfinfo" -v
check harness-slides "$bin/harness-slides" version

step "Harness Slides doctor"
# Informational only: a doctor that fails or prints something unexpected is a warning, never the end of the install.
if report="$("$bin/harness-slides" doctor 2>/dev/null)" && summary="$(printf '%s' "$report" | "$bin/node" -e '
let text = ""; process.stdin.on("data", d => text += d).on("end", () => {
  const r = JSON.parse(text);
  if (!r || typeof r.tools !== "object" || typeof r.routes !== "object") throw new Error("unexpected doctor report");
  for (const [name, tool] of Object.entries(r.tools)) if (name !== "pillow") console.log(`  ${tool.available ? "found  " : "missing"} ${name}${tool.available ? "" : name === "soffice" ? " (optional: brew install --cask libreoffice, for local previews)" : ""}`);
  for (const [name, route] of Object.entries(r.routes)) if (name !== "imageWorkerTests") console.log(`  ${route.ready ? "ready  " : "not ready"} ${name}${route.ready ? "" : " (missing " + (route.missing || []).join(", ") + ")"}`);
});' 2>/dev/null)"; then
  say "$summary"
else
  say "  WARNING: the doctor check did not complete${failed:+ (tools that failed above:$failed)}."
  say "  Run it yourself for details: \"$bin/harness-slides\" doctor"
fi

login_hint="\"$bin/gcloud\" auth login --enable-gdrive-access --force"
drive_ok() { "$bin/harness-slides" drive check >/dev/null 2>&1; }
if [ "$skip_login" = 1 ]; then
  step "Google sign-in skipped (--skip-login)"
  say "To use Google Slides later, run:"
  say "  $login_hint"
else
  step "Google sign-in"
  if "$bin/gcloud" auth print-access-token >/dev/null 2>&1 && drive_ok; then
    say "Already signed in to Google with Drive access."
  else
    say "Opening your browser to sign in to Google with Drive access (Google Cloud CLI)."
    if "$bin/gcloud" auth login --enable-gdrive-access --force && drive_ok; then
      say "Signed in; Google Drive access checked."
    else
      say "Google sign-in did not finish. PowerPoint decks still work. To sign in later, run:"
      say "  $login_hint"
    fi
  fi
fi

cat <<EOF

==> Harness Slides $version is installed for Claude Code

Next steps
  1. Start a NEW Claude Code session (skills load when a session starts), in the folder
     where you want your decks, e.g.:  mkdir -p ~/Decks && cd ~/Decks && claude
  2. Ask for a deck. Harness Slides walks you through the story and the look before building.

Example prompts (copy into Claude Code)
  /harness-slides Create an editable PowerPoint deck from brief.md for a 20-minute customer briefing
  /harness-slides Create a Google Slides deck from notes.md and sources/ for our quarterly review
  /harness-slides Polish and redesign quarterly-review.pptx, working on a copy and keeping the content
  /harness-slides Revise slide 4 of my deck: make the architecture diagram clearer
  /harness-slides Resume my last Harness Slides project in this folder
  /harness-slides Open the preview studio for this deck so I can adjust the text

Where decks are saved
  PowerPoint files and the working project are saved in the folder you started Claude Code in.
  Google Slides decks are created in your Google Drive; Claude gives you the link.

Google sign-in (again, or as another account)
  $login_hint

Upgrade: unzip a newer bundle and run its ./install.sh.  Remove: ./install.sh --uninstall
EOF
if [ -n "$failed" ]; then
  printf '\nERROR: these bundled tools did not run:%s. Harness Slides may not work until this is fixed;\nre-run ./install.sh, and if it persists, send the output above to whoever gave you this zip.\n' "$failed" >&2
  exit 1
fi
