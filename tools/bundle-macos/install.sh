#!/bin/bash
# Harness Slides for macOS (Apple Silicon): installs the bundle in this folder into
#   ~/Library/Application Support/Harness Slides Bundle
# and links it into Claude Code as ~/.claude/skills/harness-slides. Re-run to upgrade in place.
#
#   ./install.sh               install or upgrade, then sign in to Google (opens the browser)
#   ./install.sh --skip-login  install or upgrade without the Google sign-in
#   ./install.sh --force       replace another harness-slides skill link without asking
#   ./install.sh --libreoffice / --no-libreoffice
#                              download and install LibreOffice (optional, for local previews) without asking / skip it
#   ./uninstall.sh             (same as ./install.sh --uninstall) remove what the install set up and put back what
#                              it replaced: skill links, Harness Brand, its brands-folder setting
#   ./uninstall.sh --restore-previous
#                              also put back a harness-slides folder an earlier --force moved aside
#   ./uninstall.sh --remove-libreoffice
#                              also remove LibreOffice if this install added it (otherwise it asks; no terminal: kept)
#
# It also installs Harness Brand with its own installer, the brand shortcut skills and the bundled brands folder,
# asking first when another Harness Brand or brands folder is set up (--force: without asking).
# It changes nothing else: no shell startup files, no system settings, no other skill installs.
set -euo pipefail

skip_login=0 force=0 uninstall=0 restore_previous=0 libreoffice=ask remove_libreoffice=0
for arg in "$@"; do
  case "$arg" in
    --skip-login) skip_login=1 ;;
    --force) force=1 ;;
    --uninstall) uninstall=1 ;;
    --restore-previous) restore_previous=1 ;;
    --libreoffice) libreoffice=yes ;;
    --no-libreoffice) libreoffice=no ;;
    --remove-libreoffice) remove_libreoffice=1 ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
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
# The bundled tools are built for macOS 15 or later (MIN_MACOS in build.mjs). Uninstalling works on any version.
macos="$(sw_vers -productVersion 2>/dev/null || echo 0)"
if [ "$uninstall" != 1 ] && [ "${macos%%.*}" -lt 15 ] 2>/dev/null; then
  die "This bundle needs macOS 15 (Sequoia) or later; this Mac has macOS $macos. Update macOS in System Settings > General > Software Update, then run ./install.sh again."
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
# An upgrade that replaces only the changed components moves the replaced ones here until it has finished.
replaced_prefix="$parent/.Harness Slides Bundle.replaced."

# Harness Brand: where its own installer puts it, the file that records its brands folder, and the skills folders it
# links into. What the bundle set up, and what it replaced, is kept in an install record outside the bundle folder
# (carried across upgrades, and readable after the bundle folder is gone), so uninstall undoes exactly that.
hb_shared="$parent/Harness Brand"
hb_current="$hb_shared/current"
config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
hb_pointer="$config_home/harness-brand/data"
brands_dir="$dest/brands"
record_dir="$parent/.Harness Slides Bundle.record"
state_file="$record_dir/install-state"
# A copy of a Harness Brand that was installed before the bundle, put back on uninstall.
hb_saved="$record_dir/harness-brand-before"
codex_home="${CODEX_HOME:-$HOME/.codex}"
hb_skill_dirs=("$HOME/.claude/skills" "$codex_home/skills" "$HOME/.agents/skills")
if [ -n "${CLAUDE_CONFIG_DIR:-}" ] && [ "$CLAUDE_CONFIG_DIR/skills" != "$HOME/.claude/skills" ]; then hb_skill_dirs+=("$CLAUDE_CONFIG_DIR/skills"); fi
# Folders an install may create; the ones it did create are removed again on uninstall when they are empty (deepest first).
maybe_created=("$HOME/.claude/skills" "$HOME/.claude" "$codex_home/skills" "$codex_home" "$config_home/harness-brand" "$config_home")
hb_reinstall_hint="node \"$hb_current/scripts/install-mac.mjs\" --yes"
tab="$(printf '\t')"
# An earlier install kept its record inside the bundle folder.
if [ ! -f "$state_file" ] && [ -f "$dest/install-state" ]; then mkdir -p "$record_dir" && cp "$dest/install-state" "$state_file"; fi
state_get() { if [ -f "$state_file" ]; then sed -n "s/^$1=//p" "$state_file" | head -1; fi; }
# The skill links the bundle made or re-pointed, one "path<TAB>target it set<TAB>target before (empty: none)" per line.
state_links() { if [ -f "$state_file" ]; then sed -n 's/^link=//p' "$state_file"; fi; }
state_list() { if [ -f "$state_file" ]; then sed -n "s/^$1=//p" "$state_file"; fi; }
# Whether $1 is a link into the Harness Brand install (its current release, a version folder or a brand shortcut),
# named as written or through the folder's real path (Harness Brand writes some links with the real path).
links_into_hb() {
  local target real
  [ -L "$1" ] || return 1
  target="$(readlink "$1")"
  case "$target" in "$hb_shared"|"$hb_shared"/*) return 0 ;; esac
  real="$(cd "$hb_shared" 2>/dev/null && pwd -P || true)"
  if [ -n "$real" ]; then case "$target" in "$real"|"$real"/*) return 0 ;; esac; fi
  return 1
}
# Links in the skills folders as "path<TAB>target" lines: into Harness Brand only (hb_links_now), or all (skill_links_now).
hb_links_now() {
  local dir item
  for dir in "${hb_skill_dirs[@]}"; do
    [ -d "$dir" ] || continue
    for item in "$dir"/*; do
      if links_into_hb "$item"; then printf '%s\t%s\n' "$item" "$(readlink "$item")"; fi
    done
  done
}
skill_links_now() {
  local dir item
  for dir in "${hb_skill_dirs[@]}"; do
    [ -d "$dir" ] || continue
    for item in "$dir"/*; do
      if [ -L "$item" ]; then printf '%s\t%s\n' "$item" "$(readlink "$item")"; fi
    done
  done
}
# The field of the line for path $2 in the "path<TAB>…" lines $1: field $3 (2: target set, 3: target before).
field_for() { printf '%s\n' "$1" | awk -F'\t' -v p="$2" -v f="$3" '$1 == p { print $f; exit }'; }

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
  # A stopped component upgrade: unless it had finished (done), every earlier component it had moved aside goes back,
  # replacing any new one already moved in, so the install is the earlier one again (its bundle.json was not yet
  # changed). What cannot be put back is kept, with a warning to run install.sh again.
  local part restored failed keep=""
  for item in "$replaced_prefix"*; do
    [ -d "$item" ] || continue
    pid="${item##*.}"; if kill -0 "$pid" 2>/dev/null; then continue; fi
    [ ! -f "$item/done" ] && [ -f "$item/moved.txt" ] && [ -d "$dest" ] || continue
    restored=0 failed=0
    while IFS= read -r part; do
      [ -n "$part" ] && [ -e "$item/parts/$part" ] || continue
      if rm -rf "${dest:?}/${part:?}" && mkdir -p "$(dirname "$dest/$part")" && mv "$item/parts/$part" "$dest/$part"; then restored=$((restored + 1)); else failed=1; fi
    done < "$item/moved.txt"
    if [ "$failed" = 1 ]; then
      keep="$keep
$item"
      say "WARNING: an upgrade that was stopped left $dest incomplete, and not every earlier component could be put back (they are kept in $item). This install goes on and replaces what it needs; if it stops too, run ./install.sh again."
    elif [ "$restored" -gt 0 ]; then
      say "An upgrade that was stopped had replaced part of $dest: put back its $restored earlier component(s), so it is the earlier install again before this one goes on."
    fi
  done
  for item in "$previous_prefix"* "$staging_prefix"* "$replaced_prefix"*; do
    [ -e "$item" ] || continue
    pid="${item##*.}"; if kill -0 "$pid" 2>/dev/null; then continue; fi
    if printf '%s\n' "$keep" | grep -Fxq -- "$item"; then continue; fi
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

# An earlier Harness Slides that this bundle replaces: the repository installer's shared runtime, and harness-slides
# skill entries that link into it or are copied harness-slides skill folders, in any agent's skills folder. They hold
# only installed program files (previews, the Drive preview pool and image settings live elsewhere and are kept).
old_shared="$parent/Harness Slides"
old_skill_dirs="$HOME/.claude/skills
$HOME/.agents/skills
$HOME/.cursor/skills
$codex_home/skills"
is_old_slides() {
  local item="$1" target
  if [ -L "$item" ]; then
    target="$(readlink "$item")"
    case "$target" in "$old_shared"|"$old_shared"/*) return 0 ;; esac
    return 1
  fi
  [ -d "$item" ] && [ -f "$item/SKILL.md" ] && grep -q '^name: *harness-slides *$' "$item/SKILL.md"
}
# Newline-separated, so an empty list is safe under set -u in macOS's bash 3.2.
old_slides_items() {
  local dir
  while IFS= read -r dir; do
    [ -n "$dir" ] || continue
    if is_old_slides "$dir/harness-slides"; then printf '%s\n' "$dir/harness-slides"; fi
  done <<< "$old_skill_dirs"
  if [ -e "$old_shared" ] || [ -L "$old_shared" ]; then printf '%s\n' "$old_shared"; fi
}
# Moves one item to the Trash under a name that says where it came from; links are just removed (they hold nothing).
# If the Trash cannot be written, the item is deleted: it holds only installed program files.
trash_old() {
  local item="$1" name
  if [ -L "$item" ]; then rm -f "$item"; say "  removed the link $item"; return; fi
  name="${item#"$HOME"/}"; name="old Harness Slides - ${name//\//_} - $(date '+%Y-%m-%d %H.%M.%S')"
  if mkdir -p "$HOME/.Trash" 2>/dev/null && mv "$item" "$HOME/.Trash/$name" 2>/dev/null; then say "  moved $item to the Trash"
  else rm -rf "$item"; say "  deleted $item (the Trash could not be written)"; fi
}

# What uninstall did, for the summary at the end.
summary_removed="" summary_restored="" summary_left=""
removed() { say "Removed $1"; summary_removed="$summary_removed
  - $1"; }
restored() { say "Put back $1"; summary_restored="$summary_restored
  - $1"; }
left() { say "Left $1"; summary_left="$summary_left
  - $1"; }

# A skill link the bundle made (no target before: removed) or re-pointed (put back to its target before), each only
# while it still leads where the bundle set it.
undo_link() {
  local path="$1" set="$2" before="$3"
  if [ -L "$path" ] && [ "$(readlink "$path")" = "$set" ]; then
    if [ -z "$before" ]; then rm "$path"; removed "the skill link $path"
    else
      ln -sfn "$before" "$path"; restored "the skill link $path -> $before"
      [ -e "$path" ] || say "  WARNING: $before, where that link led before, no longer exists."
    fi
  elif [ -L "$path" ] || [ -e "$path" ]; then left "$path as it is: it was changed after this bundle set it"
  fi
}

# Undo what the bundle set up for Harness Brand: the brands-folder setting while it names the bundle's brands (the
# setting found at install is put back), every skill link the bundle made or re-pointed, and Harness Brand itself:
# removed when the bundle installed it, else put back as it was from the copy taken at install.
uninstall_brands() {
  local owned pointer_before path set before saved before_link set_link orig installed
  owned="$(state_get hb_installed_by_bundle)"
  pointer_before="$(state_get pointer_before)"
  if [ -f "$hb_pointer" ] && [ "$(head -1 "$hb_pointer")" = "$brands_dir" ]; then
    if [ -n "$pointer_before" ]; then
      printf '%s\n' "$pointer_before" > "$hb_pointer"; restored "Harness Brand's brands folder setting: $pointer_before"
    else
      rm "$hb_pointer"; removed "Harness Brand's brands folder setting $hb_pointer"
    fi
  elif [ -f "$hb_pointer" ]; then left "Harness Brand's brands folder setting as it is: it was changed after this bundle set it"
  fi
  while IFS="$tab" read -r path set before; do
    [ -n "$path" ] && undo_link "$path" "$set" "$before"
  done <<LINKS
$(state_links)
LINKS
  if [ "$owned" = 1 ]; then
    if [ -L "$hb_current" ]; then rm "$hb_current"; fi
    if [ -d "$hb_shared/versions" ]; then rm -rf "$hb_shared/versions"; fi
    if [ -d "$HOME/Library/Caches/harness-brand" ]; then rm -rf "$HOME/Library/Caches/harness-brand"; fi
    if rmdir "$hb_shared" 2>/dev/null; then removed "Harness Brand ($hb_shared)"
    elif [ -d "$hb_shared" ]; then removed "Harness Brand's installed code; kept $hb_shared, which holds your other files: $(ls -A "$hb_shared" | tr '\n' ' ')"
    fi
    return 0
  fi
  # Harness Brand was there before the bundle: its cache goes if the bundle's time made it; the release it had comes back
  # while current is still the bundle's.
  if [ "$(state_get hb_cache_created)" = 1 ] && [ -d "$HOME/Library/Caches/harness-brand" ]; then
    rm -rf "$HOME/Library/Caches/harness-brand"; removed "Harness Brand's cache, made while the bundle was installed"
  fi
  saved="$(state_get hb_saved_name)"; before_link="$(state_get hb_current_before)"; set_link="$(state_get hb_current_set)"
  if [ -n "$saved" ] && [ -d "$hb_saved/$saved" ] && [ -n "$before_link" ] && [ -n "$set_link" ]; then
    if [ -L "$hb_current" ] && [ "$(readlink "$hb_current")" = "$set_link" ]; then
      case "$before_link" in /*) orig="$before_link" ;; *) orig="$hb_shared/$before_link" ;; esac
      case "$set_link" in /*) installed="$set_link" ;; *) installed="$hb_shared/$set_link" ;; esac
      if [ -e "$orig" ]; then say "  ($orig is there already; it was kept as it is)"
      else mkdir -p "$(dirname "$orig")"; ditto "$hb_saved/$saved" "$orig"; fi
      ln -sfn "$before_link" "$hb_current"
      if [ "$installed" != "$orig" ]; then case "$installed" in "$hb_shared/versions/"*) rm -rf "$installed" ;; esac; fi
      restored "Harness Brand as it was before this bundle ($hb_current -> $before_link)"
    else
      left "Harness Brand as it is: it was updated after this bundle installed over it. Reinstall it with its own installer: $hb_reinstall_hint"
    fi
  else
    left "Harness Brand installed (there is no copy of the release it had before). Reinstall it with its own installer: $hb_reinstall_hint"
  fi
}
# No readable record: remove only skill links that lead into the bundle folder itself, and say what to check, since
# Harness Brand and its settings may not be this bundle's.
uninstall_without_state() {
  local dir item target real
  say "No readable record of what this bundle set up ($state_file is missing or unreadable)."
  say "Harness Brand and its brands-folder setting are left as they are; only skill links into this bundle are removed."
  real="$(cd "$dest" 2>/dev/null && pwd -P || true)"
  for dir in "${hb_skill_dirs[@]}"; do
    [ -d "$dir" ] || continue
    for item in "$dir"/*; do
      [ -L "$item" ] && [ "$item" != "$link" ] || continue
      target="$(readlink "$item")"
      case "$target" in
        "$dest"|"$dest"/*) rm "$item"; removed "the skill link $item" ;;
        *) if [ -n "$real" ]; then case "$target" in "$real"|"$real"/*) rm "$item"; removed "the skill link $item" ;; esac; fi ;;
      esac
    done
  done
  if [ -f "$hb_pointer" ] && [ "$(head -1 "$hb_pointer")" = "$brands_dir" ]; then
    left "$hb_pointer, which names this bundle's brands folder. Point Harness Brand at your brands folder (node \"$hb_current/scripts/harness-brand.mjs\" data --set FOLDER) or remove that file"
  fi
  if [ -e "$hb_current" ] || [ -L "$hb_current" ]; then
    left "Harness Brand at $hb_shared. If this bundle installed it, remove that folder and the harness-brand and *-brand links into it in ~/.claude/skills and ~/.codex/skills; otherwise reinstall it with its own installer, as it may use this bundle's Python: $hb_reinstall_hint"
  fi
}
# The Google Cloud CLI folder an install created, only while nobody has signed in with it.
gcloud_signed_in() {
  local dir="$1"
  [ -e "$dir/credentials.db" ] || [ -e "$dir/access_tokens.db" ] || [ -e "$dir/legacy_credentials" ] || [ -e "$dir/application_default_credentials.json" ]
}

if [ "$uninstall" = 1 ]; then
  step "Uninstalling Harness Slides bundle"
  if [ "$(state_get brands)" = 1 ]; then uninstall_brands
  elif [ -d "$dest" ]; then uninstall_without_state
  fi
  slides_before="$(state_get slides_link_before)"
  case "$(link_state)" in
    bundle)
      if [ -n "$slides_before" ]; then
        ln -sfn "$slides_before" "$link"; restored "the skill link $link -> $slides_before"
        [ -e "$link" ] || say "  WARNING: $slides_before, where that link led before, no longer exists."
      else rm "$link"; removed "the Claude Code skill link $link"; fi ;;
    other) left "$link alone: it is not this bundle's link" ;;
    none) say "No Claude Code skill link to remove." ;;
  esac
  if [ -d "$dest" ]; then
    [ -f "$dest/bundle.json" ] || die "$dest does not look like this bundle (no bundle.json); left it alone."
    rm -rf "$dest"; removed "$dest"
  else
    say "No bundle folder at $dest"
  fi
  for item in "$previous_prefix"* "$staging_prefix"*; do
    [ -e "$item" ] || continue
    rm -rf "$item"; removed "a leftover from a stopped install: $item"
  done
  # A harness-slides folder that an earlier install --force moved aside.
  aside="$(newest_aside)"
  if [ -n "$aside" ]; then
    say "A harness-slides skill folder that this bundle replaced was kept at: $aside"
    if [ -e "$link" ] || [ -L "$link" ]; then
      left "$aside: $link is in use, so it was not put back"
    else
      restore=0
      if [ "$restore_previous" = 1 ]; then restore=1
      elif [ -t 0 ]; then
        printf 'Put it back at %s? [y/N] ' "$link"; read -r answer || answer=
        case "$answer" in y|Y|yes|YES) restore=1 ;; esac
      fi
      if [ "$restore" = 1 ]; then
        mkdir -p "$skills"; mv "$aside" "$link"; restored "the harness-slides folder at $link"
      else
        left "$aside. To put it back: ./uninstall.sh --restore-previous  (or move it to $link yourself)"
      fi
    fi
  fi
  # LibreOffice, only when this install added it and it is still there; it asks first (no terminal: kept).
  lo_path="$(state_get lo_path)"
  if [ "$(state_get lo_added)" = 1 ] && [ -n "$lo_path" ] && [ -d "$lo_path" ]; then
    remove_lo=0
    if [ "$remove_libreoffice" = 1 ]; then remove_lo=1
    elif [ -t 0 ]; then
      printf 'Remove LibreOffice that the Harness Slides install added (%s)? [y/N] ' "$lo_path"; read -r answer || answer=
      case "$answer" in y|Y|yes|YES) remove_lo=1 ;; esac
    fi
    if [ "$remove_lo" = 1 ]; then rm -rf "$lo_path"; removed "LibreOffice ($lo_path), which the install added"
    else left "LibreOffice at $lo_path (the install added it; ./uninstall.sh --remove-libreoffice removes it)"; fi
  fi
  # Poppler's font cache, made by the bundle's fontconfig file.
  if [ -d "$HOME/Library/Caches/Harness Slides Bundle" ]; then rm -rf "$HOME/Library/Caches/Harness Slides Bundle"; removed "the bundle's font cache"; fi
  # The Google Cloud CLI folder an install created, if nobody signed in with it; otherwise the sign-in is kept.
  if [ "$(state_get gcloud_created)" = 1 ] && [ -d "$config_home/gcloud" ] && ! gcloud_signed_in "$config_home/gcloud"; then
    rm -rf "$config_home/gcloud"; removed "the Google Cloud CLI settings folder the install created (no sign-in in it)"
  else
    say "Google Cloud CLI sign-in ($config_home/gcloud) and your decks were left as they are."
  fi
  # Folders the install created, while they are empty.
  while IFS= read -r item; do
    [ -n "$item" ] && [ -d "$item" ] || continue
    if rmdir "$item" 2>/dev/null; then say "Removed the empty folder $item"; fi
  done <<DIRS
$(state_list created_dir)
DIRS
  if [ -d "$record_dir" ]; then rm -rf "$record_dir"; fi
  printf '\n==> Summary\n'
  [ -n "$summary_removed" ] && printf 'Removed:%s\n' "$summary_removed"
  [ -n "$summary_restored" ] && printf 'Put back:%s\n' "$summary_restored"
  [ -n "$summary_left" ] && printf 'Left:%s\n' "$summary_left"
  [ -n "$summary_removed$summary_restored$summary_left" ] || say "Nothing of this bundle was found to remove."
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
    if is_old_slides "$link"; then replace_link=1; else
    if [ -L "$link" ]; then what="a link to $(readlink "$link")"; else what="a folder or file that is not this bundle"; fi
    say ""
    say "Claude Code already has a harness-slides skill at $link: $what."
    say "Installing points that name at this bundle instead. The other install's files are not deleted."
    if [ "$force" = 1 ]; then replace_link=1
    elif [ -t 0 ]; then
      printf 'Replace it? [y/N] '; read -r answer || answer=
      case "$answer" in y|Y|yes|YES) replace_link=1 ;; *) die "Left the existing skill in place; nothing was installed. Re-run with --force to replace it." ;; esac
    else die "Left the existing skill in place; nothing was installed. Re-run in Terminal to answer, or with --force."
    fi
    fi ;;
esac
old_items="$(old_slides_items)"
if [ -n "$old_items" ]; then
  say ""
  say "Found an earlier Harness Slides install. This bundle replaces it, so these go to the Trash once the bundle is"
  say "copied (your decks, previews and Google sign-in are kept):"
  printf '%s\n' "$old_items" | sed 's/^/  - /'
fi
# Where the skill link led before the bundle, put back on uninstall (a reinstall keeps what the first install found).
slides_before=""
case "$(link_state)" in
  other) if [ -L "$link" ] && ! is_old_slides "$link"; then slides_before="$(readlink "$link")"; fi ;;
  bundle) slides_before="$(state_get slides_link_before)"
    # A link into the earlier install's runtime has nothing to lead back to once that runtime is in the Trash.
    case "$slides_before" in "$old_shared"|"$old_shared"/*) slides_before="" ;; esac ;;
esac

# Harness Brand: decide before changing anything. What an earlier install of this bundle recorded is carried forward, so
# a reinstall never records the bundle's own links or settings as what was there before.
with_brands=1
if [ ! -d "$payload/harness-brand" ] || [ ! -d "$payload/brands" ] || [ ! -f "$payload/brand-shortcuts.txt" ]; then
  die "This zip is incomplete: it has no Harness Brand or brands in payload/. Unzip it again; nothing was changed."
fi
shortcut_names="$(tr '\n' ' ' < "$payload/brand-shortcuts.txt")"
hb_present=0; if [ -e "$hb_current" ] || [ -L "$hb_current" ]; then hb_present=1; fi
hb_owned="$(state_get hb_installed_by_bundle)"
if [ -z "$hb_owned" ]; then if [ "$hb_present" = 1 ]; then hb_owned=0; else hb_owned=1; fi; fi
hb_saved_name="$(state_get hb_saved_name)"; hb_current_before="$(state_get hb_current_before)"; hb_current_set="$(state_get hb_current_set)"
# A Harness Brand that changed since this bundle installed over it (reinstalled by its own installer, say) is the one to
# keep a copy of and put back now; one still as the bundle left it keeps the copy taken first.
hb_took_over=0
if [ -n "$hb_saved_name" ] && [ -L "$hb_current" ] && [ "$(readlink "$hb_current")" = "$hb_current_set" ]; then hb_took_over=1
else hb_saved_name="" hb_current_before=""; fi
# The setting to put back on uninstall: what it is now, unless it already names this bundle's brands (then what the
# last install found). A setting changed since the last install is asked about again and becomes the one put back.
pointer_before=""
if [ -f "$hb_pointer" ] && [ "$(head -1 "$hb_pointer")" = "$brands_dir" ]; then pointer_before="$(state_get pointer_before)"; fi
hb_links="$(state_links)"
# Folders this install would create, added to those an earlier install created.
created_dirs="$(state_list created_dir)"
for item in "${maybe_created[@]}"; do
  if [ ! -e "$item" ] && ! printf '%s\n' "$created_dirs" | grep -Fxq -- "$item"; then created_dirs="$created_dirs
$item"; fi
done
created_dirs="$(printf '%s\n' "$created_dirs" | sed '/^$/d')"
gcloud_created="$(state_get gcloud_created)"
# Harness Brand's cache, when there was none before the first install: made while the bundle was installed, so removed
# with it even when Harness Brand stays.
hb_cache="$HOME/Library/Caches/harness-brand"
hb_cache_created="$(state_get hb_cache_created)"
if [ -z "$hb_cache_created" ]; then if [ -e "$hb_cache" ]; then hb_cache_created=0; else hb_cache_created=1; fi; fi
# LibreOffice this bundle's installs added (kept while the app is there, so uninstall can offer to remove it).
lo_added="$(state_get lo_added)"; lo_path="$(state_get lo_path)"
if [ "$lo_added" = 1 ] && [ ! -d "$lo_path" ]; then lo_added="" lo_path=""; fi
if [ -z "$gcloud_created" ]; then if [ -e "$config_home/gcloud" ]; then gcloud_created=0; else gcloud_created=1; fi; fi
conflicts="" replace_shortcuts=0
if [ "$hb_present" = 1 ] && [ "$hb_owned" != 1 ] && [ "$hb_took_over" != 1 ]; then
  hb_version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$hb_current/package.json" 2>/dev/null | head -1 || true)"
  conflicts="$conflicts
  - Harness Brand ${hb_version:-(unknown version)} is already installed at $hb_shared. It is replaced by the bundled
    Harness Brand (with its own installer), which uses this bundle's node and Python. A copy of the installed one is
    kept, and ./uninstall.sh puts it back as it was."
fi
if [ -f "$hb_pointer" ]; then
  current_data="$(head -1 "$hb_pointer")"
  if [ "$current_data" != "$brands_dir" ]; then
    pointer_before="$current_data"
    conflicts="$conflicts
  - Harness Brand uses the brands folder $current_data. It is set to this bundle's brands instead
    ($hb_pointer); ./uninstall.sh sets it back."
  fi
fi
for dir in "${hb_skill_dirs[@]}"; do
  for name in harness-brand $shortcut_names; do
    item="$dir/$name"
    if links_into_hb "$item"; then continue
    elif [ -L "$item" ]; then
      [ "$name" != harness-brand ] || die "$item links to $(readlink "$item"), not Harness Brand. Move it aside and run again; nothing was installed."
      conflicts="$conflicts
  - $item links to $(readlink "$item"). It is pointed at the bundled brand shortcut instead; ./uninstall.sh puts it back."
      replace_shortcuts=1
    elif [ -e "$item" ]; then
      if [ "$name" = harness-brand ] && grep -q '"name": *"harness-brand"' "$item/package.json" 2>/dev/null; then
        conflicts="$conflicts
  - $item is an earlier copy of Harness Brand. Harness Brand's installer replaces it with a link."
      else
        die "$item is a folder or file that is not a Harness Brand link. Move it aside and run again; nothing was installed."
      fi
    fi
  done
done
if [ -n "$conflicts" ]; then
  say ""
  say "This bundle installs Harness Brand and the company brands. On this Mac:$conflicts"
  if [ "$force" = 1 ]; then :
  elif [ -t 0 ]; then
    printf 'Go ahead? [y/N] '; read -r answer || answer=
    case "$answer" in y|Y|yes|YES) ;; *) die "Nothing was installed. Re-run with --force to go ahead without asking." ;; esac
  else die "Nothing was installed. Re-run in Terminal to answer, or with --force."
  fi
fi
if [ -n "${HARNESS_BRAND_DATA:-}" ]; then
  say "Note: HARNESS_BRAND_DATA is set in this shell ($HARNESS_BRAND_DATA) and overrides the bundled brands for Harness Brand. Unset it to use them."
fi

# The install record: written once the bundle is in place, and again as each step changes something.
write_state() {
  mkdir -p "$record_dir"
  {
    printf '# Written by the Harness Slides bundle install.sh: what it set up and replaced, for ./uninstall.sh.\n'
    printf 'brands=1\nhb_installed_by_bundle=%s\npointer_set=1\npointer_before=%s\n' "$hb_owned" "$pointer_before"
    printf 'slides_link_before=%s\ngcloud_created=%s\nlo_added=%s\nlo_path=%s\nhb_cache_created=%s\n' "$slides_before" "$gcloud_created" "$lo_added" "$lo_path" "$hb_cache_created"
    printf 'hb_saved_name=%s\nhb_current_before=%s\nhb_current_set=%s\n' "$hb_saved_name" "$hb_current_before" "$hb_current_set"
    if [ -n "$created_dirs" ]; then printf '%s\n' "$created_dirs" | sed 's/^/created_dir=/'; fi
    if [ -n "$hb_links" ]; then printf '%s\n' "$hb_links" | sed 's/^/link=/'; fi
  } > "$state_file.tmp"
  mv "$state_file.tmp" "$state_file"
}

# An install already here is replaced whatever its version: the bundle owns it, so nothing about it is asked. Its install
# record (what was there before the first install) stays as it is.
old_version=""
if [ -f "$dest/bundle.json" ]; then old_version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$dest/bundle.json" | head -1 || true)"; fi
step "Copying the bundle to $dest"
mkdir -p "$parent"
clean_stale
staging="$staging_prefix$$"
old="$previous_prefix$$"
replaced="$replaced_prefix$$"
rm -rf "$staging" "$old" "$replaced"
copy_failed="Could not copy the bundle from $here. Nothing was installed or changed. If this folder is on a shared or network drive (a virtual machine's shared folder, a file server, a cloud-synced folder), copy the zip to this Mac's own disk, for example Downloads, unzip it there and run ./install.sh again."
mb() { awk -v b="$1" 'BEGIN { printf "%.1f MB", b / 1048576 }'; }
# What a replaced component holds that is not the bundle's: copied from the installed $dest into the new copy in
# $staging before the swap, for each of the two components that is being replaced (staged). brands/ is Harness Brand's
# brands folder: a brand folder that neither this bundle nor the installed one carries (one added by hand) is kept.
# harness-brand/: rebranding state and runs (rebrand/.state, rebrand/runs, and .state or runs at its top) are kept;
# rebrand/.venv is not (Harness Brand's setup makes it again for the new requirements). $1: a node that runs here.
carry_over() {
  local node="$1" dir name ours
  if [ -d "$staging/brands" ] && [ -d "$dest/brands" ]; then
    ours="$("$node" -e 'try { const read = f => (JSON.parse(require("fs").readFileSync(f, "utf8")).brands || {}).ids || []; console.log([...read(process.argv[1]), ...read(process.argv[2])].join("\n")); } catch {}' "$dest/bundle.json" "$payload/bundle.json" 2>/dev/null || true)"
    for dir in "$dest/brands"/*/; do
      [ -d "$dir" ] || continue
      name="$(basename "$dir")"
      [ -e "$staging/brands/$name" ] && continue
      if printf '%s\n' "$ours" | grep -Fxq -- "$name"; then continue; fi
      ditto "$dest/brands/$name" "$staging/brands/$name" || { say "  FAILED: could not keep brands/$name."; return 1; }
      say "  kept      brands/$name (a brand folder this bundle does not carry)"
    done
  fi
  if [ -d "$staging/harness-brand" ] && [ -d "$dest/harness-brand" ]; then
    for name in rebrand/.state rebrand/runs .state runs; do
      [ -e "$dest/harness-brand/$name" ] && [ ! -e "$staging/harness-brand/$name" ] || continue
      mkdir -p "$(dirname "$staging/harness-brand/$name")" && ditto "$dest/harness-brand/$name" "$staging/harness-brand/$name" || { say "  FAILED: could not keep harness-brand/$name."; return 1; }
      say "  kept      harness-brand/$name (rebranding state)"
    done
  fi
  return 0
}

# Which components to copy. An earlier bundle whose bundle.json lists component digests (1.7.0 and later) keeps each
# component whose digest is unchanged and still in place; the others are copied. The installed bundle's node compares
# them (it already runs here; the new one is still quarantined). No earlier bundle, an earlier one without digests, or
# a comparison that does not work: the whole bundle is copied, as before.
plan=""
if [ -f "$dest/bundle.json" ] && [ -x "$dest/vendor/node/bin/node" ]; then
  plan="$("$dest/vendor/node/bin/node" -e '
const fs = require("fs"), path = require("path"), [installed, incoming, dest] = process.argv.slice(1);
const was = JSON.parse(fs.readFileSync(installed, "utf8")).components, now = JSON.parse(fs.readFileSync(incoming, "utf8")).components;
const ok = c => c && typeof c === "object" && !Array.isArray(c) && Object.entries(c).every(([p, v]) => /^(vendor\/)?[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(p) && !p.includes("..") && v && /^[0-9a-f]{64}$/.test(v.sha256) && Number.isInteger(v.bytes) && Number.isInteger(v.files));
if (!ok(was) || !ok(now)) process.exit(0);
// Whether the installed copy still has the files and bytes the installed bundle.json records: bytecode Python wrote
// and .DS_Store are not counted, and a file install.sh rewrote (runtime/SKILL.md) counts but its size does not.
const intact = (p, v) => {
  const rewritten = v.rewritten || {}, root = path.join(dest, p);
  let files = 0, bytes = 0;
  const walk = (abs, rel) => {
    const st = fs.lstatSync(abs);
    if (st.isDirectory()) { for (const name of fs.readdirSync(abs)) if (name !== "__pycache__" && name !== ".DS_Store") walk(path.join(abs, name), rel ? rel + "/" + name : name); return; }
    files++; if (!(rel in rewritten)) bytes += st.size;
  };
  try { walk(root, ""); } catch { return false; }
  return files === v.files && bytes === v.bytes - Object.values(rewritten).reduce((a, b) => a + b, 0);
};
const lines = Object.entries(now).map(([p, v]) => {
  const why = !was[p] ? "new" : was[p].sha256 !== v.sha256 ? "changed" : !fs.existsSync(path.join(dest, p)) ? "missing" : !intact(p, was[p]) ? "changed on disk" : "";
  return `${why ? "copy" : "reuse"}\t${v.bytes}\t${p}\t${why}`;
});
for (const p of Object.keys(was)) if (!(p in now)) lines.push(`remove\t${was[p].bytes}\t${p}\t`);
console.log(lines.join("\n"));
' "$dest/bundle.json" "$payload/bundle.json" "$dest" 2>/dev/null || true)"
fi

if [ -n "$plan" ]; then
  # Only the changed components: each is copied beside the install, then the old one is moved aside and the new one
  # moved in; bundle.json is written last. If anything fails, every component moved so far goes back, so the earlier
  # install is as it was. The ones moved aside are deleted once the upgrade has finished.
  moved="" placed="" copied_bytes=0 reused_bytes=0 copied_n=0 reused_n=0
  # Puts back every earlier component moved aside and removes what was moved in; true when nothing is left to undo.
  # A part that cannot be put back stays listed (and in $replaced), for another try and for clean_stale.
  undo_parts() {
    local part left_moved="" left_placed=""
    rm -f "$replaced/done"
    while IFS= read -r part; do
      [ -n "$part" ] || continue
      if printf '%s\n' "$moved" | grep -Fxq -- "$part"; then continue; fi
      rm -rf "${dest:?}/${part:?}" || left_placed="$left_placed
$part"
    done <<< "$placed"
    while IFS= read -r part; do
      [ -n "$part" ] && [ -e "$replaced/parts/$part" ] || continue
      if rm -rf "${dest:?}/${part:?}" && mv "$replaced/parts/$part" "$dest/$part"; then :; else left_moved="$left_moved
$part"; fi
    done <<< "$moved"
    moved="$left_moved" placed="$left_placed"
    [ -z "$moved$placed" ]
  }
  undo_failed="not every earlier component could be put back into $dest; they are kept in $replaced. Run ./install.sh again: it puts them back or finishes the upgrade."
  on_exit() {
    rm -rf "${staging:?}"
    if [ -n "$moved$placed" ] && ! undo_parts; then say "WARNING: $undo_failed"; return; fi
    rm -rf "${replaced:?}"
  }
  trap on_exit EXIT
  mkdir -p "$staging" "$replaced/parts" || die "$copy_failed"
  : > "$replaced/moved.txt"
  while IFS="$tab" read -r action bytes part why; do
    case "$action" in
      reuse) say "  reused    $part ($(mb "$bytes"))"; reused_bytes=$((reused_bytes + bytes)); reused_n=$((reused_n + 1)) ;;
      copy)
        mkdir -p "$(dirname "$staging/$part")" && ditto "$payload/$part" "$staging/$part" || die "$copy_failed"
        say "  replaced  $part ($(mb "$bytes"), $why)"; copied_bytes=$((copied_bytes + bytes)); copied_n=$((copied_n + 1)) ;;
      remove) say "  removed   $part (not in this bundle)" ;;
    esac
  done <<< "$plan"
  xattr -dr com.apple.quarantine "$staging" 2>/dev/null || true
  say "Removed the macOS download quarantine flag from the copied components only."
  if [ -f "$staging/runtime/SKILL.md" ]; then
    "$dest/vendor/node/bin/node" -e '
const fs = require("fs"), [file, bundle] = process.argv.slice(1);
fs.writeFileSync(file, fs.readFileSync(file, "utf8").split("@BUNDLE@").join(bundle));
' "$staging/runtime/SKILL.md" "$dest" || die "Could not prepare the new runtime. Nothing was installed or changed."
  fi
  carry_over "$dest/vendor/node/bin/node" || die "Nothing was installed or changed."
  swap_failed() {
    if undo_parts; then die "Could not move $1 into place. The previous install is back as it was at $dest; nothing else changed."
    else die "Could not move $1 into place, and $undo_failed"; fi
  }
  while IFS="$tab" read -r action bytes part why; do
    case "$action" in copy|remove) ;; *) continue ;; esac
    if [ -e "$dest/$part" ]; then
      # Listed before it moves, so a run stopped in between still knows where to look.
      printf '%s\n' "$part" >> "$replaced/moved.txt" || swap_failed "$part"
      moved="$moved
$part"
      mkdir -p "$(dirname "$replaced/parts/$part")" && mv "$dest/$part" "$replaced/parts/$part" || swap_failed "$part"
    fi
    if [ "$action" = copy ]; then
      placed="$placed
$part"
      mkdir -p "$(dirname "$dest/$part")" && mv "$staging/$part" "$dest/$part" || swap_failed "$part"
    fi
  done <<< "$plan"
  # Marked done before bundle.json changes: a run stopped after this point leaves the new components, which a later
  # install compares against the older bundle.json and copies again.
  : > "$replaced/done" || swap_failed bundle.json
  { cp "$payload/bundle.json" "$dest/.bundle.json.new" && mv "$dest/.bundle.json.new" "$dest/bundle.json"; } || { rm -f "$dest/.bundle.json.new"; swap_failed bundle.json; }
  moved="" placed=""
  trap - EXIT
  rm -rf "${staging:?}" "${replaced:?}"
  say "Copied $copied_n changed components ($(mb "$copied_bytes")); reused $reused_n unchanged ($(mb "$reused_bytes"))."
else
  if [ -f "$dest/bundle.json" ]; then say "  The installed bundle has no component digests: copying the whole bundle."; fi
  # On any exit before the swap is complete: drop the new copy, and put the previous install back if it was moved.
  on_exit() { rm -rf "$staging"; if [ -d "$old" ] && [ ! -e "$dest" ]; then mv "$old" "$dest" && say "Put the previous install back at $dest."; fi; }
  trap on_exit EXIT
  if ! ditto "$payload" "$staging"; then
    die "$copy_failed"
  fi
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
    carry_over "$staging/vendor/node/bin/node" || die "Nothing was installed or changed."
    mv "$dest" "$old"
  fi
  if ! mv "$staging" "$dest"; then
    if [ -d "$old" ] && [ ! -e "$dest" ]; then mv "$old" "$dest"; fi
    die "Could not move the new bundle into place. The previous install, if any, is back at $dest; nothing else changed."
  fi
  trap - EXIT
  rm -rf "$old"
  say "Copied the whole bundle ($(du -sh "$dest" | cut -f1))."
fi
write_state
say "Installed $(sed -n 's/.*"commit": *"\([^"]\{12\}\).*/\1/p' "$dest/bundle.json" | head -1) to $dest"
if [ -n "$old_version" ]; then say "Upgraded Harness Slides bundle $old_version → $version"; fi

if [ -n "$old_items" ]; then
  step "Removing the earlier Harness Slides install"
  while IFS= read -r item; do if [ -n "$item" ]; then trash_old "$item"; fi; done <<< "$old_items"
fi

step "Linking into Claude Code"
mkdir -p "$skills"
if [ "$replace_link" = 1 ] && [ -e "$link" ] && [ ! -L "$link" ]; then
  aside="$aside_prefix$(date +%Y%m%d%H%M%S)"
  mv "$link" "$aside"; say "Moved the existing $link aside to $aside (nothing deleted; ./uninstall.sh --restore-previous puts it back)."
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

# Harness Brand's own installer, run with the bundled node, the bundled brands folder and the bundled Python, its
# rebranding runtime installed from the bundled wheels only (no network). Then the commands its skill files tell the
# agent to run are pointed at the bundled tools.
brand_failed=""
# The links to record: each link into Harness Brand that this install made (none there before) or re-pointed (with the
# target it had), plus those recorded by earlier installs, which keep the target recorded first. A link that already led
# where it leads now, or that someone made later, is not this bundle's doing and is never recorded.
before=""
record_links() {
  local now line path set prior kept="" was
  now="$(hb_links_now)"
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    path="${line%%"$tab"*}"; set="${line#*"$tab"}"
    prior="$(printf '%s\n' "$hb_links" | cut -f1 | grep -Fx -- "$path" || true)"
    if [ -n "$prior" ]; then was="$(field_for "$hb_links" "$path" 3)"
    else
      was="$(field_for "$before" "$path" 2)"
      [ "$was" != "$set" ] || continue
    fi
    kept="$kept$path$tab$set$tab$was
"
  done <<EOF
$now
EOF
  # Recorded links that no longer lead into Harness Brand stay recorded; uninstall checks each before it acts.
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    path="${line%%"$tab"*}"
    printf '%s' "$kept" | cut -f1 | grep -Fxq -- "$path" || kept="$kept$line
"
  done <<EOF
$hb_links
EOF
  hb_links="$(printf '%s' "$kept" | sed '/^$/d')"
  write_state
}
shim="" lo_tmp="" lo_mnt=""
# The git stand-in, a mounted LibreOffice image and its download are removed however the script ends.
cleanup() {
  if [ -n "$shim" ]; then rm -rf "$shim"; fi
  if [ -n "$lo_mnt" ] && [ -d "$lo_mnt" ]; then /usr/bin/hdiutil detach -quiet "$lo_mnt" >/dev/null 2>&1 || /usr/bin/hdiutil detach -quiet -force "$lo_mnt" >/dev/null 2>&1 || true; fi
  lo_mnt=""
  if [ -n "$lo_tmp" ]; then rm -rf "$lo_tmp"; fi
  lo_tmp=""
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT TERM
install_brands() {
  local flag="" shortcuts name claude_skills wheels_url line real
  if ! "$bin/node" -e '
const fs = require("fs"), path = require("path"), crypto = require("crypto"), [dest] = process.argv.slice(1);
const listed = JSON.parse(fs.readFileSync(path.join(dest, "bundle.json"), "utf8")).wheels || {};
const dir = path.join(dest, "wheels"), names = Object.keys(listed).sort();
if (!names.length || JSON.stringify(fs.readdirSync(dir).sort()) !== JSON.stringify(names)) throw new Error("wheels/ does not match bundle.json");
for (const name of names) if (crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex") !== listed[name]) throw new Error(name + " does not match its sha256 in bundle.json");
' "$dest"; then say "  FAILED: the bundled Python wheels do not match bundle.json."; return 1; fi
  say "  ok  wheels match bundle.json"
  # Harness Brand's rebranding setup asks git for the brands folder's revision; the bundled folder is no Git checkout,
  # and on a Mac without the Command Line Tools /usr/bin/git would open an install dialog. A stand-in answers "no".
  for line in "$dest"/.git-stand-in.*; do
    [ -e "$line" ] || continue
    if ! kill -0 "${line##*.}" 2>/dev/null; then rm -rf "$line"; fi
  done
  shim="$dest/.git-stand-in.$$"
  if ! { rm -rf "$shim" && mkdir "$shim" && printf '#!/bin/sh\nexit 1\n' > "$shim/git" && chmod 755 "$shim/git"; }; then
    say "  FAILED: could not prepare $shim."; return 1
  fi
  before="$(skill_links_now)"
  # A Harness Brand that was installed before the bundle is copied first (once: a reinstall keeps the first copy), so
  # uninstall can put it back as it was.
  if [ "$hb_owned" != 1 ] && [ -z "$hb_saved_name" ] && [ -L "$hb_current" ]; then
    real="$(cd "$hb_current" 2>/dev/null && pwd -P || true)"
    if [ -z "$real" ] || ! { rm -rf "$hb_saved" && mkdir -p "$hb_saved" && ditto "$real" "$hb_saved/$(basename "$real")"; }; then
      say "  FAILED: could not keep a copy of the installed Harness Brand; it was left as it is."; return 1
    fi
    hb_saved_name="$(basename "$real")"; hb_current_before="$(readlink "$hb_current")"
    write_state
    say "  ok  kept a copy of the installed Harness Brand ($hb_current_before) for ./uninstall.sh"
  fi
  if [ "$replace_shortcuts" = 1 ]; then flag=--replace-brand-shortcuts; fi
  # pip splits PIP_FIND_LINKS at spaces, and the bundle lives under "Application Support": give it a file: URL.
  wheels_url="$("$bin/node" -e 'console.log(require("url").pathToFileURL(process.argv[1]).href)' "$dest/wheels")"
  [ -n "$wheels_url" ] || { say "  FAILED: could not name the wheels folder for pip."; return 1; }
  if ! env -u HARNESS_BRAND_DATA PATH="$shim:$bin:$PATH" BRAND_PYTHON="$dest/vendor/python/bin/python3" \
      PIP_NO_INDEX=1 PIP_FIND_LINKS="$wheels_url" PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_CONFIG_FILE=/dev/null \
      "$bin/node" "$dest/harness-brand/scripts/install-mac.mjs" --yes --data "$brands_dir" $flag 2>&1 | sed 's/^/  /'; then
    rm -rf "$shim"; hb_current_set="$(readlink "$hb_current" 2>/dev/null || true)"; record_links; say "  FAILED: Harness Brand's installer did not finish (see above)."; return 1
  fi
  rm -rf "$shim"
  hb_current_set="$(readlink "$hb_current" 2>/dev/null || true)"
  record_links
  shortcuts="$(tr '\n' ',' < "$dest/brand-shortcuts.txt")"
  if ! "$bin/node" "$dest/installer/rewrite-harness-brand.mjs" --bundle "$dest" --harness-brand "$hb_current" --shortcuts "$shortcuts" 2>&1 | sed 's/^/  /'; then
    say "  FAILED: Harness Brand's commands could not be pointed at the bundled tools."; return 1
  fi
  claude_skills="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"
  for name in harness-brand $shortcut_names; do
    if links_into_hb "$claude_skills/$name" && [ -e "$claude_skills/$name/SKILL.md" ]; then say "  ok  $claude_skills/$name"
    else say "  FAILED: $claude_skills/$name is not linked to Harness Brand."; return 1; fi
  done
  if ! "$bin/node" "$hb_current/scripts/harness-brand.mjs" brands 2>&1 | sed 's/^/  /'; then say "  FAILED: Harness Brand does not list the brands."; return 1; fi
}
if [ "$with_brands" = 1 ]; then
  step "Installing Harness Brand and the company brands"
  if ! install_brands; then brand_failed=1; fi
fi

# LibreOffice: optional, never in the zip. Downloaded from The Document Foundation, checked against the pinned sha256,
# its code signature and Gatekeeper (it is notarized; its quarantine flag is left alone), and copied to /Applications,
# or ~/Applications when /Applications is not writable. No sudo. Any failure is one warning; the install carries on and
# its exit status does not change. HARNESS_BUNDLE_APPS_DIR (for tests) is then the only place looked in and installed to.
lo_later="Add it later with ./install.sh --libreoffice (re-run), or brew install --cask libreoffice."
lo_warn() { say "  WARNING: LibreOffice was not installed: $1. Google rendering works after you sign in. $lo_later"; cleanup; }
lo_find() {
  local app
  if [ -n "${HARNESS_BUNDLE_APPS_DIR:-}" ]; then
    app="$HARNESS_BUNDLE_APPS_DIR/LibreOffice.app/Contents/MacOS/soffice"; [ -x "$app" ] && printf '%s' "$app"; return 0
  fi
  if command -v soffice >/dev/null 2>&1; then command -v soffice; return 0; fi
  for app in /Applications/LibreOffice.app "$HOME/Applications/LibreOffice.app"; do
    if [ -x "$app/Contents/MacOS/soffice" ]; then printf '%s' "$app/Contents/MacOS/soffice"; return 0; fi
  done
  return 0
}
install_libreoffice() {
  local found pin version url sha size apps dmg actual answer err problem attempt
  found="$(lo_find)"
  if [ -n "$found" ]; then say "  LibreOffice is already installed ($found); skipped."; return 0; fi
  if ! pin="$("$bin/node" -e 'const l = require(process.argv[1]).libreoffice; if (!l) process.exit(1); console.log([l.version, l.url, l.sha256, l.sizeMB].join("\t"))' "$dest/bundle.json" 2>/dev/null)"; then
    lo_warn "this bundle names no LibreOffice download"; return 0
  fi
  IFS="$tab" read -r version url sha size <<PIN
$pin
PIN
  case "$libreoffice" in
    no) say "  Skipped (--no-libreoffice). $lo_later"; return 0 ;;
    yes) ;;
    *)
      if [ ! -t 0 ]; then say "  Skipped: no terminal to ask in. $lo_later"; return 0; fi
      printf 'Install LibreOffice %s (~%s MB download) for local previews? [Y/n] ' "$version" "$size"; read -r answer || answer=n
      case "$answer" in ""|y|Y|yes|YES) ;; *) say "  Skipped. $lo_later"; return 0 ;; esac ;;
  esac
  if [ -n "${HARNESS_BUNDLE_APPS_DIR:-}" ]; then apps="$HARNESS_BUNDLE_APPS_DIR"
  elif [ -w /Applications ]; then apps=/Applications
  else apps="$HOME/Applications"; fi
  if ! mkdir -p "$apps" 2>/dev/null || [ ! -w "$apps" ]; then lo_warn "$apps is not writable"; return 0; fi
  if [ -e "$apps/LibreOffice.app" ]; then lo_warn "$apps/LibreOffice.app already exists"; return 0; fi
  lo_tmp="$dest/.libreoffice-download.$$"
  rm -rf "$lo_tmp"
  if ! mkdir -p "$lo_tmp/mnt"; then lo_warn "could not make a download folder in $dest"; return 0; fi
  dmg="$lo_tmp/LibreOffice.dmg"
  say "  Downloading LibreOffice $version (~$size MB) from The Document Foundation"
  # A failed download, or one that does not match the pin (a mirror can serve a cut-off file), is tried once more.
  problem=""
  for attempt in 1 2; do
    rm -f "$dmg"
    if ! err="$(/usr/bin/curl -fL --retry 3 --connect-timeout 30 --silent --show-error -o "$dmg" "$url" 2>&1)"; then
      problem="the download failed ($(printf '%s' "$err" | tail -1 | sed 's/^curl: //'))"
    else
      actual="$(/usr/bin/shasum -a 256 "$dmg" | cut -d' ' -f1)"
      if [ "$actual" = "$sha" ]; then problem=""; break; fi
      problem="the download does not match its pinned sha256 (got $actual)"
    fi
    if [ "$attempt" = 1 ]; then say "  $problem; trying once more"; fi
  done
  if [ -n "$problem" ]; then lo_warn "$problem"; return 0; fi
  say "  ok  sha256 matches the pin"
  if ! /usr/bin/hdiutil attach -nobrowse -readonly -noautoopen -quiet -mountpoint "$lo_tmp/mnt" "$dmg" >/dev/null 2>&1; then lo_warn "the disk image did not open"; return 0; fi
  lo_mnt="$lo_tmp/mnt"
  if [ ! -d "$lo_mnt/LibreOffice.app" ]; then lo_warn "the disk image holds no LibreOffice.app"; return 0; fi
  if ! /usr/bin/codesign --verify --deep --strict "$lo_mnt/LibreOffice.app" >/dev/null 2>&1; then lo_warn "its code signature does not verify"; return 0; fi
  say "  ok  code signature verifies"
  if ! /usr/sbin/spctl --assess --type execute "$lo_mnt/LibreOffice.app" >/dev/null 2>&1; then lo_warn "Gatekeeper does not accept it"; return 0; fi
  say "  ok  Gatekeeper accepts it"
  if ! /usr/bin/ditto "$lo_mnt/LibreOffice.app" "$apps/LibreOffice.app"; then rm -rf "$apps/LibreOffice.app"; lo_warn "it could not be copied to $apps (disk full?)"; return 0; fi
  cleanup
  lo_added=1 lo_path="$apps/LibreOffice.app"
  write_state
  say "  Installed LibreOffice $version at $lo_path"
}
step "LibreOffice (optional, for local previews)"
install_libreoffice || true

login_hint="\"$bin/gcloud\" auth login --enable-gdrive-access --force"
# Branding prompts, from what is installed: the brand names Harness Brand lists, the shortcut skills it made, and the
# document templates a shortcut offers (only when its SKILL.md names them).
print_branding() {
  local names shortcut_list templates="" name
  names="$("$bin/node" "$hb_current/scripts/harness-brand.mjs" brands 2>/dev/null | sed 's/^[^:]*: //; s/ (.*//' | paste -sd, - | sed 's/,/, /g' || true)"
  shortcut_list="$(for name in $shortcut_names; do [ "$name" = true-source-brand ] || printf '/%s and ' "$name"; done | sed 's/ and $//')"
  if grep -q 'solution-brief' "$hb_current/brand-skills/tanzu-brand/SKILL.md" 2>/dev/null; then
    templates="$(sed -n 's/.*Templates: //p;/^`white-paper/p' "$hb_current/brand-skills/tanzu-brand/SKILL.md" | tr '\n' ' ' | sed 's/; ask which.*//; s/`//g; s/  */ /g')"
  fi
  cat <<EOF

Branding (Harness Brand): name the brand in the request. Installed brands:
  ${names:-see /harness-brand}
  /harness-slides Create a TrueSource-branded Google Slides deck from notes.md and save it to my Google Drive
      new branded deck: draft the story, pick a look from rendered samples, then build
  /true-source-brand <Google Slides or Docs URL>
      restyle an existing deck or Doc as a new branded copy, keeping the content
      ($shortcut_list work the same way)
EOF
  if [ -n "$templates" ]; then cat <<EOF
  /tanzu-brand Put brief.docx into the solution-brief template
      a Google Doc or .docx into a brand document template ($templates)
EOF
  fi
  cat <<EOF
  /harness-brand Audit deck.pptx against the TrueSource brand
      check a finished PowerPoint deck against the brand
  /harness-brand      what Harness Brand can do
EOF
}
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
  3. Keep the cheat sheet handy:  open "$dest/Harness Slides Cheat Sheet.pdf"

Example prompts (copy into Claude Code)
  /harness-slides Create an editable PowerPoint deck from brief.md for a 20-minute customer briefing
  /harness-slides Create a Google Slides deck from notes.md and sources/ for our quarterly review
  /harness-slides Polish and redesign quarterly-review.pptx, working on a copy and keeping the content
  /harness-slides Revise slide 4 of my deck: make the architecture diagram clearer
  /harness-slides Resume my last Harness Slides project in this folder
  /harness-slides Open the preview studio for this deck so I can adjust the text
EOF
if [ "$with_brands" = 1 ] && [ -z "$brand_failed" ]; then print_branding; fi
cat <<EOF

Where decks are saved
  PowerPoint files and the working project are saved in the folder you started Claude Code in.
  Google Slides decks are created in your Google Drive; Claude gives you the link.

Google sign-in (again, or as another account)
  $login_hint

Upgrade: unzip a newer bundle and run its ./install.sh.
Remove: ./uninstall.sh in this folder. It removes what the install set up and puts back what it
replaced (skill links, Harness Brand, its brands-folder setting); it asks before removing a
LibreOffice the install added (--remove-libreoffice: without asking).
EOF
if [ "$with_brands" = 1 ]; then
  cat <<EOF

LibreOffice is optional: local previews and brand restyling's visual page review on this Mac.
Google renders work without it once you are signed in. Add it later with ./install.sh --libreoffice
or brew install --cask libreoffice.

This install holds internal company brand assets: do not share the zip outside the company.
EOF
fi
if [ -n "$brand_failed" ]; then
  printf '\nERROR: Harness Brand was not fully installed (see "Installing Harness Brand" above). Harness Slides works\nwithout it; re-run ./install.sh, and if it persists, send the output above to whoever gave you this zip.\n' >&2
  exit 1
fi
if [ -n "$failed" ]; then
  printf '\nERROR: these bundled tools did not run:%s. Harness Slides may not work until this is fixed;\nre-run ./install.sh, and if it persists, send the output above to whoever gave you this zip.\n' "$failed" >&2
  exit 1
fi
