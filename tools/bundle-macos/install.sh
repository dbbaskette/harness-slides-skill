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
#   ./install.sh --diagnose    change nothing: write a report on this Mac and the install, to send when asking for help
#
# It also installs Harness Brand with its own installer, the brand shortcut skills and the bundled brands folder,
# asking first when another Harness Brand or brands folder is set up (--force: without asking).
# It changes nothing else: no shell startup files, no system settings, no other skill installs.
# Every run keeps a log in ~/Library/Logs/Harness Slides; when a run fails, send the file it names.
set -euo pipefail

skip_login=0 force=0 uninstall=0 restore_previous=0 libreoffice=ask remove_libreoffice=0 diagnose=0
for arg in "$@"; do
  case "$arg" in
    --skip-login) skip_login=1 ;;
    --force) force=1 ;;
    --uninstall) uninstall=1 ;;
    --restore-previous) restore_previous=1 ;;
    --libreoffice) libreoffice=yes ;;
    --no-libreoffice) libreoffice=no ;;
    --remove-libreoffice) remove_libreoffice=1 ;;
    --diagnose) diagnose=1 ;;
    -h|--help) sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done
run_kind=install
if [ "$diagnose" = 1 ]; then run_kind=diagnose; elif [ "$uninstall" = 1 ]; then run_kind=uninstall; fi
run_args="$*"
tty_in=no tty_out=no
if [ -t 0 ]; then tty_in=yes; fi
if [ -t 1 ]; then tty_out=yes; fi

say() { printf '%s\n' "$*"; }
# A heading on screen; the log keeps it as the step a failure summary names.
step() { current_step="$*"; printf '\n==> %s\n' "$*"; }
die() { fail_why="$*"; printf 'ERROR: %s\n' "$*" >&2; exit 1; }
# A stop that is no failure: a question answered no, or something to settle first. Said as it is, with no report to send.
refuse() { declined=1; fail_why="$*"; printf '%s\n' "$*" >&2; exit 1; }

# ---- The run's log ------------------------------------------------------------------------------------------------
# Every run writes ~/Library/Logs/Harness Slides/install-<time>.log (--diagnose: diagnose-<time>.log), folder 700 and
# file 600, keeping the newest 10 of each. It starts with facts about this Mac and what is installed, then holds all
# the run prints, stdout and stderr, each line timestamped (" !": stderr; " #": written to the log only).
# How: /usr/bin/perl reads the script's stdout and stderr from two named pipes and copies every byte to the terminal as
# it arrives (a prompt with no newline shows at once; stdin stays the terminal, so `read` and [ -t 0 ] work as before),
# and the same text, by line, to the log. Exit codes stay the script's own: perl sits in no pipeline the script tests.
# On stdout, text between \001 and \002 goes to the log only, and \005 asks perl to answer on a third pipe once all
# before it is on screen (log_sync, before a command that writes to the terminal itself). As each line is written,
# home folder paths become ~ and tokens, credentials and email addresses are removed. When the folder cannot be written
# the run goes on without a log, and says so; without perl the log holds the header and notes only.
# A failure (die, a command that fails under set -e, Ctrl-C) ends with a summary naming the step, the error, the last
# output and the log, whose path is copied to the clipboard. The EXIT trap is log_finish: the cleanup and rollback
# handlers of the steps below are set as exit_hook, which it runs first.
log_dir="${HOME:-}/Library/Logs/Harness Slides"
log_file="" log_shown="" log_home_real="" log_on=0 log_pid="" current_step="Starting" fail_why="" exit_hook="" declined=0
err_cmd="" err_status="" err_line=""
log_perl() {
  cat <<'PERL'
use strict; use POSIX qw(strftime); use IO::Handle; use IO::Select;
my $mode = shift @ARGV; my ($dir, $log) = $mode eq 'filter' ? (shift @ARGV, shift @ARGV) : ();
my @homes = sort { length($b) <=> length($a) } grep { length($_) > 1 } @ARGV;
sub redact {
  my ($s) = @_;
  for my $h (@homes) { $s =~ s/\Q$h\E(?![A-Za-z0-9._-])/~/g; }
  $s =~ s/"?\b(?:refresh_token|access_token|id_token|client_secret|private_key|password)\b"?\s*[:=]\s*(?:"[^"]*"|[^\s,}]+)/[credential removed]/gi;
  $s =~ s/\b(?:refresh_token|access_token|id_token|client_secret|private_key)\b/[credential field]/gi;
  $s =~ s/ya29\.[A-Za-z0-9._-]*/[token removed]/g;
  $s =~ s{1//[A-Za-z0-9_-]{20,}}{[token removed]}g;
  $s =~ s/[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}\b/[email]/g;
  return $s;
}
if ($mode eq 'redact') { binmode STDIN; binmode STDOUT; print redact($_) while <STDIN>; exit 0; }
$SIG{$_} = 'IGNORE' for qw(INT TERM HUP PIPE QUIT TSTP);
open(my $out, '<', "$dir/out") or exit 1;
open(my $err, '<', "$dir/err") or exit 1;
open(my $ack, '>', "$dir/ack") or exit 1;
open(my $lf, '>>', $log) or exit 1;
binmode $_ for $out, $err, $ack, $lf, \*STDOUT, \*STDERR;
$ack->autoflush(1); $lf->autoflush(1);
sub put { my ($fh, $data) = @_; while (length $data) { my $n = syswrite($fh, $data); last unless $n; substr($data, 0, $n) = ''; } }
my %part = (o => '', e => '', n => ''); my %tag = (o => ' ', e => '!', n => '#');
sub line { print $lf strftime('%H:%M:%S', localtime) . " $tag{$_[0]} " . redact($_[1]) . "\n"; }
sub take {
  my ($k, $data) = @_;
  $part{$k} .= $data;
  while ($part{$k} =~ s/\A([^\n]*)\n//) {
    my $text = $1;
    for my $o (grep { $_ ne $k && length $part{$_} } qw(o e n)) { line($o, $part{$o}); $part{$o} = ''; }
    line($k, $text);
  }
}
my $quiet = 0;
sub from_out {
  for my $p (split /([\x01\x02\x05])/, $_[0]) {
    next if $p eq '';
    if ($p eq "\x01") { $quiet = 1 } elsif ($p eq "\x02") { $quiet = 0 } elsif ($p eq "\x05") { put($ack, "s\n") }
    elsif ($quiet) { take('n', $p) } else { put(\*STDOUT, $p); take('o', $p) }
  }
}
put($ack, "ready\n");
my $sel = IO::Select->new($out, $err);
while ($sel->count) {
  for my $fh (sort { fileno($a) <=> fileno($b) } $sel->can_read) {
    my $n = sysread($fh, my $chunk, 65536);
    if (!defined $n) { next if $!{EINTR} || $!{EAGAIN}; $sel->remove($fh); next; }
    if ($n == 0) { $sel->remove($fh); next; }
    if (fileno($fh) == fileno($out)) { from_out($chunk) } else { put(\*STDERR, $chunk); take('e', $chunk) }
  }
}
for my $k (qw(o e n)) { line($k, $part{$k}) if length $part{$k}; }
close $lf; put($ack, "bye\n");
PERL
}
# Copies stdin to stdout with home paths as ~ and tokens, credentials and email addresses removed.
log_redact() {
  if [ -x /usr/bin/perl ]; then /usr/bin/perl -e "$(log_perl)" redact "$HOME" "$log_home_real"
  else awk -v h="$HOME" '{ out = ""; while (length(h) > 1 && (i = index($0, h)) > 0) { out = out substr($0, 1, i - 1) "~"; $0 = substr($0, i + length(h)) } print out $0 }'
  fi
}
# A home path as the user reads it (~/…).
tilde() { local s="$1" t='~'; if [ -n "${HOME:-}" ] && [ ${#HOME} -gt 1 ]; then s="${s//"$HOME"/$t}"; fi; printf '%s' "$s"; }
# Creates the log file for this run (install or diagnose) and drops the oldest beyond 10. False when it cannot.
log_start() {
  local kind="$1" stamp file all n
  [ -n "${HOME:-}" ] && [ -d "$HOME" ] || return 1
  log_home_real="$(cd "$HOME" 2>/dev/null && pwd -P || printf '%s' "$HOME")"
  ( umask 077 && mkdir -p "$log_dir" ) 2>/dev/null || return 1
  chmod 700 "$log_dir" 2>/dev/null || true
  stamp="$(date '+%Y%m%d-%H%M%S')"
  file="$log_dir/$kind-$stamp.log"
  if [ -e "$file" ]; then file="$log_dir/$kind-$stamp-$$.log"; fi
  ( umask 077 && : > "$file" ) 2>/dev/null || return 1
  chmod 600 "$file" 2>/dev/null || true
  log_file="$file" log_shown="$(tilde "$file")"
  all="$(ls -1 "$log_dir" 2>/dev/null | grep -E "^$kind-[0-9]{8}-[0-9]{6}(-[0-9]+)?\.log\$" | sort || true)"
  n="$(printf '%s\n' "$all" | grep -c . || true)"
  if [ "$n" -gt 10 ]; then
    printf '%s\n' "$all" | head -n "$((n - 10))" | while IFS= read -r file; do rm -f "$log_dir/$file"; done
  fi
  return 0
}
# Sends the script's stdout and stderr through the perl copier (see above). False when it cannot (the run goes on).
log_capture() {
  local d ready=""
  [ -n "$log_file" ] && [ -x /usr/bin/perl ] || return 1
  d="$(mktemp -d "${TMPDIR:-/tmp}/harness-slides-log.XXXXXX" 2>/dev/null)" || return 1
  if ! mkfifo "$d/out" "$d/err" "$d/ack" 2>/dev/null; then rm -rf "$d"; return 1; fi
  # Held read-write, so neither side's open waits for the other; perl answers "ready" once it has its ends open.
  exec 5<>"$d/out" 6<>"$d/err" 9<>"$d/ack"
  /usr/bin/perl -e "$(log_perl)" filter "$d" "$log_file" "$HOME" "$log_home_real" 5>&- 6>&- 9>&- </dev/null &
  log_pid=$!
  if IFS= read -r -t 5 ready <&9 && [ "$ready" = ready ]; then
    exec 7>&1 8>&2 1>"$d/out" 2>"$d/err" 5>&- 6>&-
    log_on=1
  else
    kill "$log_pid" 2>/dev/null || true
    exec 5>&- 6>&- 9<&-
    log_pid=""
  fi
  rm -rf "$d"
  [ "$log_on" = 1 ]
}
# Waits until all printed so far is on screen.
log_sync() { local r; if [ "$log_on" = 1 ]; then printf '\005'; IFS= read -r -t 5 r <&9 || true; fi; return 0; }
# A line (or lines) for the log only.
note() {
  if [ "$log_on" = 1 ]; then printf '\001%s\n\002' "$*"
  elif [ -n "$log_file" ]; then printf '%s # %s\n' "$(date '+%H:%M:%S')" "$*" | log_redact >> "$log_file" 2>/dev/null || true
  fi
  return 0
}
# A step that has no heading on screen: named in the log and in a failure summary.
log_step() { current_step="$*"; note "-- $*"; }
# Runs a command on the terminal itself, not through the log (gcloud's sign-in, which shows the Google account).
tty_run() {
  local rc=0
  if [ "$log_on" != 1 ]; then "$@"; return; fi
  note "Run in the terminal, its output not logged: ${1##*/} ${2:-} ${3:-}"
  log_sync
  "$@" >&7 2>&8 || rc=$?
  note "exit status $rc"
  return "$rc"
}
# Restores the terminal and waits (up to 5 s) for perl to finish writing the log.
log_stop() {
  local line
  [ "$log_on" = 1 ] || return 0
  log_on=0
  exec 1>&7 2>&8 7>&- 8>&-
  while IFS= read -r -t 5 line <&9; do [ "$line" != bye ] || break; done
  exec 9<&-
  kill "$log_pid" 2>/dev/null || true
  wait "$log_pid" 2>/dev/null || true
}
# Copies the log's path to the clipboard; true when it did. HARNESS_BUNDLE_NO_CLIPBOARD (for tests) leaves it alone.
log_clip() { [ -n "$log_file" ] && [ -z "${HARNESS_BUNDLE_NO_CLIPBOARD:-}" ] && command -v pbcopy >/dev/null 2>&1 && printf '%s' "$log_file" | pbcopy >/dev/null 2>&1; }
# The output of the failing step (its last 15 lines), or the last 15 lines when it had no heading on screen.
log_tail() {
  local heading
  heading="$(printf '==> %s\n' "$current_step" | log_redact)"
  awk -v step="$heading" '
    { if ($0 !~ /^[0-9][0-9]:[0-9][0-9]:[0-9][0-9] [ !] /) next; t = substr($0, 12); if (t ~ /^[[:space:]]*$/) next }
    t == step { ns = 0; insec = 1; found = 1; next }
    substr(t, 1, 4) == "==> " { insec = 0 }
    insec { sec[++ns] = t }
    { all[++na] = t }
    END {
      if (found && ns) { s = ns > 15 ? ns - 14 : 1; for (i = s; i <= ns; i++) print sec[i] }
      else { s = na > 15 ? na - 14 : 1; for (i = s; i <= na; i++) print all[i] }
    }' "$log_file" 2>/dev/null || true
}
# The EXIT trap: the current step's own handler (exit_hook) first, then the log is finished and, after a failure, the
# summary printed (and added to the log).
log_finish() {
  local status="$1" hook="$exit_hook" block lines clip=""
  set +e
  trap - ERR
  exit_hook=""
  if [ -n "$hook" ]; then "$hook"; fi
  if [ "$status" != 0 ] && [ -z "$fail_why" ]; then
    if [ "$status" = 130 ] || [ "$status" = 143 ]; then fail_why="the run was stopped (Ctrl-C, or the Terminal window closed)"
    elif [ -n "$err_cmd" ]; then fail_why="this command failed with exit status $err_status (install.sh line $err_line): $err_cmd"
    else fail_why="install.sh stopped with exit status $status"; fi
  fi
  if [ "$status" != 0 ]; then note "Exit status $status. $fail_why"; else note "Exit status 0"; fi
  log_stop
  if [ "$status" = 0 ]; then
    if [ -n "$log_file" ]; then
      if grep -q '^[0-9:]\{8\} [ !] .*WARNING' "$log_file" 2>/dev/null; then
        log_clip && clip=" (path copied to the clipboard)"
        printf '\nThe warnings above are in the log: %s%s\nIf Harness Slides does not work, send that file to whoever gave you Harness Slides.\n' "$log_shown" "$clip"
      else
        printf '\nLog: %s\n' "$log_shown"
      fi
    fi
    exit 0
  fi
  if [ "$declined" = 1 ]; then
    if [ -n "$log_file" ]; then printf '\nLog: %s\n' "$log_shown"; fi
    exit "$status"
  fi
  # The die message is the Error line already.
  lines="$( [ -n "$log_file" ] && log_tail | grep -vxF -- "ERROR: $(printf '%s' "$fail_why" | log_redact)" | sed 's/^/  /' )"
  if [ -n "$log_file" ]; then log_clip && clip=" (copied to the clipboard)"; fi
  block="$(
    printf 'Harness Slides %s failed\n' "$run_kind"
    printf 'Step: %s\n' "$(tilde "$current_step")"
    printf 'Error: %s\n' "$(tilde "$fail_why")"
    if [ -n "$lines" ]; then printf 'Last output:\n%s\n' "$lines"; fi
    if [ -n "$log_file" ]; then
      printf 'Full log: %s%s\n' "$log_shown" "$clip"
      printf 'Send that file to whoever gave you Harness Slides.\n'
    else
      printf 'No log was saved (%s could not be written). Send a screenshot of this window instead.\n' "$(tilde "$log_dir")"
    fi
  )"
  printf '\n%s\n' "$block" >&2
  if [ -n "$log_file" ]; then printf '%s\n' "$block" | sed 's/^/--:--:-- # /' | log_redact >> "$log_file" 2>/dev/null; fi
  exit "$status"
}
# Writes what function $1 prints (stdout and stderr) to the log only; it runs in a subshell and never stops the run.
log_block() {
  if [ "$log_on" = 1 ]; then printf '\001'; ( set +eu; trap - ERR; "$1" ) 2>&1 </dev/null || true; printf '\002'
  elif [ -n "$log_file" ]; then ( set +eu; trap - ERR; "$1" ) 2>&1 </dev/null | log_redact >> "$log_file" 2>/dev/null || true
  fi
  return 0
}

# ---- Facts for the log header and --diagnose (read only: nothing here changes anything) ----------------------------
# A top-level string field of a bundle.json (written by build.mjs with two-space indentation).
json_field() { sed -n "s/^  \"$1\": *\"\\([^\"]*\\)\".*/\\1/p" "$2" 2>/dev/null | head -1; }
# Free space and the volume of a path: "<free> free of <size> on <mount point> (<type and options>)".
volume_of() {
  local line mp opts
  line="$(df -k "$1" 2>/dev/null | tail -1)"
  [ -n "$line" ] || { printf 'unknown (df failed)'; return; }
  mp="$(printf '%s\n' "$line" | awk '{ m = $9; for (i = 10; i <= NF; i++) m = m " " $i; print m }')"
  opts="$(mount 2>/dev/null | awk -v m="$mp" 'index($0, " on " m " (") { sub(/.* \(/, ""); sub(/\)$/, ""); print; exit }')"
  printf '%s\n' "$line" | awk -v mp="$mp" -v o="${opts:-type unknown}" '{ printf "%.1f GB free of %.1f GB on %s (%s)", $4 / 1048576, $2 / 1048576, mp, o }'
}
# "yes (by <app>)" when the file carries the download quarantine flag, else "no".
quarantine_of() {
  local q
  if q="$(xattr -p com.apple.quarantine "$1" 2>/dev/null)" && [ -n "$q" ]; then
    printf 'yes (set by %s)' "$(printf '%s' "$q" | cut -d';' -f3)"
  elif [ -e "$1" ]; then printf 'no'; else printf 'n/a (missing)'; fi
}
# The skill entries in a skills folder: links with their targets, folders and files marked.
list_skills() {
  local dir="$1" item any=0
  if [ ! -d "$dir" ]; then printf '  %s: no such folder\n' "$dir"; return; fi
  printf '  %s:\n' "$dir"
  for item in "$dir"/* "$dir"/.[!.]*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    any=1
    if [ -L "$item" ]; then printf '    %s -> %s%s\n' "${item##*/}" "$(readlink "$item")" "$([ -e "$item" ] || printf ' (broken)')"
    elif [ -d "$item" ]; then printf '    %s (folder%s)\n' "${item##*/}" "$(grep -q '^name: *harness-slides *$' "$item/SKILL.md" 2>/dev/null && printf ', a harness-slides skill')"
    else printf '    %s (file)\n' "${item##*/}"; fi
  done
  [ "$any" = 1 ] || printf '    (empty)\n'
}
# This Mac, this folder and how the installer was started.
log_facts_system() {
  local v name b rosetta=unknown hw=no
  case "$(sysctl -n sysctl.proc_translated 2>/dev/null)" in 1) rosetta=yes ;; 0) rosetta=no ;; esac
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then hw=yes; fi
  printf 'Harness Slides install.sh: %s\n' "$run_kind"
  printf 'Started: %s\n' "$(date '+%Y-%m-%d %H:%M:%S %Z')"
  printf 'Options: %s\n' "${run_args:-(none)}"
  printf 'This folder: %s\n' "$here"
  b="$here/payload/bundle.json"
  if [ -f "$b" ]; then printf "This folder's bundle: %s, commit %s, built %s\n" "$(json_field version "$b")" "$(json_field commit "$b")" "$(json_field builtAt "$b")"
  else printf "This folder's bundle: none (no payload/bundle.json)\n"; fi
  printf 'macOS: %s (build %s)\n' "$(sw_vers -productVersion 2>/dev/null)" "$(sw_vers -buildVersion 2>/dev/null)"
  printf 'Chip: %s, %s; running under Rosetta: %s; arm64 hardware: %s\n' "$(uname -m)" "$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo unknown)" "$rosetta" "$hw"
  printf 'Shell: bash %s; login shell %s; terminal app %s; stdin a terminal: %s; stdout a terminal: %s\n' "$BASH_VERSION" "${SHELL:-unset}" "${TERM_PROGRAM:-unknown}" \
    "$tty_in" "$tty_out"
  if [ -n "${HOME:-}" ]; then printf 'Home volume: %s\n' "$(volume_of "$HOME")"; fi
  printf "This folder's volume: %s\n" "$(volume_of "$here")"
  case "$here" in
    */Library/Mobile\ Documents/*|*/Library/CloudStorage/*|*/Dropbox/*|*/OneDrive*|*/Google\ Drive/*|*/Box/*) printf 'This folder is in a cloud-synced folder: yes\n' ;;
    /Volumes/*) printf 'This folder is on another volume (/Volumes): yes\n' ;;
  esac
  printf 'Download quarantine flag: install.sh %s; payload node %s\n' "$(quarantine_of "$here/install.sh")" "$(quarantine_of "$here/payload/vendor/node/bin/node")"
  printf 'Environment the installer reads:%s\n' "$(compgen -e | grep -qE '^(HARNESS_[A-Za-z0-9_]*|CLOUDSDK_CONFIG|CODEX_HOME|CLAUDE_CONFIG_DIR|XDG_CONFIG_HOME)$' || printf ' none set')"
  for name in $(compgen -e | grep -E '^(HARNESS_[A-Za-z0-9_]*|CLOUDSDK_CONFIG|CODEX_HOME|CLAUDE_CONFIG_DIR|XDG_CONFIG_HOME)$' | sort); do
    case "$name" in
      *KEY*|*TOKEN*|*SECRET*|*PASS*|*CRED*|*AUTH*|*COOKIE*) printf '  %s is set (value not logged)\n' "$name" ;;
      *) eval "v=\"\${$name}\""; printf '  %s=%s\n' "$name" "$v" ;;
    esac
  done
}
# What is installed: the bundle, its record, earlier installs, Harness Brand, skill links, tools it may use.
log_facts_installs() {
  local item b v dir clt
  printf 'Installed bundle (%s): ' "$dest"
  if [ -f "$dest/bundle.json" ]; then printf '%s, commit %s, built %s\n' "$(json_field version "$dest/bundle.json")" "$(json_field commit "$dest/bundle.json")" "$(json_field builtAt "$dest/bundle.json")"
  elif [ -e "$dest" ]; then printf 'a folder without bundle.json\n'
  else printf 'none\n'; fi
  if [ -f "$state_file" ]; then printf 'Install record (%s):\n' "$state_file"; sed 's/^/  /' "$state_file"
  elif [ -f "$dest/install-state" ]; then printf 'Install record (older place, %s):\n' "$dest/install-state"; sed 's/^/  /' "$dest/install-state"
  else printf 'Install record: none\n'; fi
  for item in "$staging_prefix"* "$previous_prefix"* "$replaced_prefix"* "$aside_prefix"*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    printf 'Left by an earlier run: %s%s\n' "$item" "$([ -f "$item/done" ] && printf ' (done)')"
  done
  printf 'Earlier repository-installed Harness Slides (%s): ' "$parent/Harness Slides"
  if [ -L "$parent/Harness Slides/current" ]; then
    printf 'current -> %s, version %s\n' "$(readlink "$parent/Harness Slides/current")" "$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$parent/Harness Slides/current/package.json" 2>/dev/null | head -1)"
  elif [ -e "$parent/Harness Slides" ]; then printf 'present (no current link)\n'; else printf 'none\n'; fi
  printf 'Harness Brand (%s): ' "$hb_shared"
  if [ -e "$hb_current" ] || [ -L "$hb_current" ]; then
    printf 'current -> %s, version %s\n' "$(readlink "$hb_current" 2>/dev/null)" "$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$hb_current/package.json" 2>/dev/null | head -1)"
    [ -d "$hb_shared/versions" ] && printf '  versions: %s\n' "$(ls -1 "$hb_shared/versions" 2>/dev/null | tr '\n' ' ')"
    printf '  rebranding venv: %s\n' "$([ -x "$hb_current/rebrand/.venv/bin/python3" ] && echo present || echo missing)"
  elif [ -e "$hb_shared" ]; then printf 'folder present, no current link\n'; else printf 'none\n'; fi
  printf 'Harness Brand brands folder setting (%s): %s\n' "$hb_pointer" "$(if [ -f "$hb_pointer" ]; then head -1 "$hb_pointer"; else echo none; fi)"
  printf 'Skill folders:\n'
  for dir in "$HOME/.claude/skills" "$HOME/.agents/skills" "$HOME/.cursor/skills" "$codex_home/skills" ${CLAUDE_CONFIG_DIR:+"$CLAUDE_CONFIG_DIR/skills"}; do list_skills "$dir"; done
  clt="$(pkgutil --pkg-info=com.apple.pkg.CLTools_Executables 2>/dev/null | sed -n 's/^version: //p')"
  printf 'Xcode Command Line Tools: %s; xcode-select -p: %s\n' "$(if [ -n "$clt" ]; then echo "installed, version $clt"; else echo 'not installed'; fi)" "$(/usr/bin/xcode-select -p 2>/dev/null || echo 'none set')"
  printf 'Homebrew: %s\n' "$(for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && printf '%s ' "$b"; done; command -v brew >/dev/null 2>&1 || printf '(not on PATH)')"
  v="${CLOUDSDK_CONFIG:-$config_home/gcloud}"
  if [ -d "$v" ]; then printf 'Google Cloud CLI settings (%s): present; credential files: %s\n' "$v" "$([ -e "$v/credentials.db" ] || [ -e "$v/legacy_credentials" ] && echo present || echo none)"
  else printf 'Google Cloud CLI settings (%s): none\n' "$v"; fi
  for item in "${HARNESS_BUNDLE_APPS_DIR:-/Applications}/LibreOffice.app" "$HOME/Applications/LibreOffice.app"; do
    if [ -d "$item" ]; then printf 'LibreOffice: %s, version %s\n' "$item" "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$item/Contents/Info.plist" 2>/dev/null || echo unknown)"
    else printf 'LibreOffice: not in %s\n' "${item%/*}"; fi
  done
  printf 'soffice on PATH: %s\n' "$(command -v soffice 2>/dev/null || echo no)"
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
if [ "$run_kind" != diagnose ]; then
  if log_start install; then
    log_capture || note "Command output is not in this log: /usr/bin/perl, which copies it here, did not start."
  else
    say "Note: could not write a log in $(tilde "$log_dir"); carrying on without one."
  fi
  # Failures are recorded for the summary: the failing command (ERR, inherited by functions with errtrace), a die
  # message, or a stop (INT/TERM; replaced below by one that also cleans up).
  set -o errtrace
  trap 'err_status=$? err_cmd="$BASH_COMMAND" err_line=$LINENO' ERR
  trap 'log_finish $?' EXIT
  trap 'fail_why="the run was stopped (Ctrl-C, or the Terminal window closed)"; exit 130' INT TERM
  log_block log_facts_system
fi

[ "$(uname -s)" = Darwin ] || die "This bundle is for macOS only."
arch="$(uname -m)"
if [ "$diagnose" != 1 ] && [ "$arch" != arm64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" != 1 ]; then
  refuse "This bundle is for Apple Silicon (arm64) Macs only; this Mac reports $arch."
fi
# The bundled tools are built for macOS 15 or later (MIN_MACOS in build.mjs). Uninstalling works on any version.
macos="$(sw_vers -productVersion 2>/dev/null || echo 0)"
if [ "$uninstall" != 1 ] && [ "$diagnose" != 1 ] && [ "${macos%%.*}" -lt 15 ] 2>/dev/null; then
  refuse "This bundle needs macOS 15 (Sequoia) or later; this Mac has macOS $macos. Update macOS in System Settings > General > Software Update, then run ./install.sh again."
fi
[ -n "${HOME:-}" ] && [ -d "$HOME" ] || die "HOME is not set to a folder."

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
# Whether Harness Brand finds the bundle's tools the way a brand shortcut starts it: its own Python, and a PATH without
# them. Prints each tool it does not find (tools of the person's own count as found).
brand_tools() {
  env -i HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin "$hb_current/rebrand/.venv/bin/python3" -B -c '
import sys, shutil
sys.path.insert(0, sys.argv[1])
import brand, render
lost = [n for n in ("gcloud", "pdftoppm", "pdftotext") if not shutil.which(n)]
if lost: sys.exit(", ".join(lost))' "$hb_current/rebrand/scripts"
}
record_dir="$parent/.Harness Slides Bundle.record"
state_file="$record_dir/install-state"
# The brand files the last install put in brands/, with their sha256: anything else there is a person's.
brand_record="$record_dir/brands.sha256"
payload="$here/payload"
# Where files a person made or changed go when the folder they are in is replaced or removed. Never deleted from here.
kept_root="$HOME/Harness Slides kept files"
kept_here="$kept_root/$(date '+%Y-%m-%d %H.%M.%S')"
# A copy of a Harness Brand that was installed before the bundle, put back on uninstall.
hb_saved="$record_dir/harness-brand-before"
codex_home="${CODEX_HOME:-$HOME/.codex}"
hb_skill_dirs=("$HOME/.claude/skills" "$codex_home/skills" "$HOME/.agents/skills")
if [ -n "${CLAUDE_CONFIG_DIR:-}" ] && [ "$CLAUDE_CONFIG_DIR/skills" != "$HOME/.claude/skills" ]; then hb_skill_dirs+=("$CLAUDE_CONFIG_DIR/skills"); fi
# Folders an install may create; the ones it did create are removed again on uninstall when they are empty (deepest first).
maybe_created=("$HOME/.claude/skills" "$HOME/.claude" "$codex_home/skills" "$codex_home" "$config_home/harness-brand" "$config_home")
hb_reinstall_hint="node \"$hb_current/scripts/install-mac.mjs\" --yes"
tab="$(printf '\t')"

# Whether someone has signed in with the Google Cloud CLI whose settings folder is $1.
gcloud_signed_in() {
  local dir="$1"
  [ -e "$dir/credentials.db" ] || [ -e "$dir/access_tokens.db" ] || [ -e "$dir/legacy_credentials" ] || [ -e "$dir/application_default_credentials.json" ]
}

# ---- --diagnose: a report for whoever supports this install. It changes nothing ------------------------------------
# The header facts, then the installed bundle's own checks: its bundle.json, each tool, harness-slides version and
# doctor, Harness Brand's doctor and brands (ids only), Poppler, the Google Cloud CLI (its version, and whether anyone is
# signed in: never the account), and imports with the bundled node and Python and Harness Brand's venv. The tools run in
# a temporary folder with no Python bytecode written and gcloud's file logging, metadata-server and update checks off;
# gcloud gets a temporary settings folder, and a private copy of its own to say whether someone is signed in.
diag_summary="" diag_problems=""
diag_sum() { diag_summary="$diag_summary
  $*"; printf 'SUMMARY: %s\n' "$*"; }
diag_problem() { diag_problems="$diag_problems
  - $*"; printf 'PROBLEM: %s\n' "$*"; }
# Runs one check, printing "ok name: first line" or "FAILED name (exit N)" and its last lines; its exit status.
diag_run() {
  local name="$1" out rc=0; shift
  out="$("$@" 2>&1)" || rc=$?
  if [ "$rc" = 0 ]; then printf '  ok      %s: %s\n' "$name" "$(printf '%s\n' "$out" | grep -v '^[[:space:]]*$' | head -1 | cut -c1-160)"
  else printf '  FAILED  %s (exit %s):\n' "$name" "$rc"; printf '%s\n' "$out" | tail -8 | sed 's/^/          /'; fi
  return "$rc"
}
diag_report() {
  local b="$dest/bundle.json" bin="$dest/bin" work gcfg greal out rc bad="" n
  printf '\n== Installed bundle\n'
  if [ ! -f "$b" ]; then
    printf 'Not installed: no %s\n' "$b"
    diag_sum "Installed bundle: none"
    if [ -f "$here/payload/bundle.json" ]; then diag_sum "This folder holds Harness Slides $(json_field version "$here/payload/bundle.json"), not installed yet"; fi
    if [ -e "$dest" ]; then diag_problem "$dest exists but has no bundle.json (an install that did not finish?)"; fi
    if [ -e "$hb_current" ] || [ -L "$hb_current" ]; then diag_sum "Harness Brand is installed (see the log), without this bundle"; fi
    return 0
  fi
  diag_sum "Installed bundle: $(json_field version "$b") (commit $(json_field commit "$b" | cut -c1-12))"
  if ! "$dest/vendor/node/bin/node" -e '
const fs = require("fs"), path = require("path"), [file, dest] = process.argv.slice(1), b = JSON.parse(fs.readFileSync(file, "utf8"));
console.log(`version ${b.version}, commit ${b.commit}, built ${b.builtAt}`);
console.log(`node ${b.node}, python ${b.python}, gcloud ${b.gcloud}, poppler ${b.poppler}, LibreOffice pin ${(b.libreoffice || {}).version}`);
if (b.brands) console.log(`brands ${(b.brands.ids || []).join(", ")}; shortcuts ${(b.brands.shortcuts || []).join(", ")}`);
const c = b.components || {};
if (!Object.keys(c).length) console.log("components: none listed (a bundle before 1.7.0)");
for (const [p, v] of Object.entries(c)) console.log(`  ${p}: ${(v.bytes / 1048576).toFixed(1)} MB, ${v.files} files, sha256 ${String(v.sha256).slice(0, 12)}, ${fs.existsSync(path.join(dest, p)) ? "present" : "MISSING"}`);
' "$b" "$dest" 2>&1; then
    diag_problem "The bundled node does not run"
  fi
  if grep -q 'MISSING' <<EOF
$("$dest/vendor/node/bin/node" -e 'const fs = require("fs"), path = require("path"), [f, d] = process.argv.slice(1); for (const p of Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).components || {})) if (!fs.existsSync(path.join(d, p))) console.log("MISSING " + p);' "$b" "$dest" 2>/dev/null)
EOF
  then diag_problem "Parts of the installed bundle are missing (see the component list)"; fi
  printf 'Download quarantine flag on the installed node: %s\n' "$(quarantine_of "$dest/vendor/node/bin/node")"
  printf 'Claude Code skill link %s: %s\n' "$link" "$(if [ -L "$link" ]; then readlink "$link"; elif [ -e "$link" ]; then echo 'a folder or file, not a link'; else echo none; fi)"
  if [ "$(link_target_now)" != "$runtime" ]; then diag_problem "$link does not lead to this bundle's runtime"; fi

  if ! work="$(mktemp -d "${TMPDIR:-/tmp}/harness-slides-diagnose.XXXXXX")"; then
    diag_problem "Could not make a temporary folder in ${TMPDIR:-/tmp}, so the tools were not checked"; return
  fi
  diag_work="$work"
  gcfg="$work/gcloud-settings"; mkdir -p "$gcfg"
  greal="${CLOUDSDK_CONFIG:-$config_home/gcloud}"
  cd "$work" || true
  export CLOUDSDK_CORE_DISABLE_FILE_LOGGING=1 CLOUDSDK_CORE_CHECK_GCE_METADATA=false CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK=1
  export CLOUDSDK_CORE_DISABLE_USAGE_REPORTING=true CLOUDSDK_CORE_DISABLE_PROMPTS=1 PYTHONDONTWRITEBYTECODE=1

  printf '\n== Bundled tools\n'
  diag_run node "$bin/node" --version || bad="$bad node"
  diag_run python3 "$bin/python3" --version || bad="$bad python3"
  diag_run gcloud env CLOUDSDK_CONFIG="$gcfg" "$bin/gcloud" version || bad="$bad gcloud"
  diag_run pdftoppm "$bin/pdftoppm" -v || bad="$bad pdftoppm"
  diag_run pdfinfo "$bin/pdfinfo" -v || bad="$bad pdfinfo"
  diag_run pdftotext "$bin/pdftotext" -v || bad="$bad pdftotext"
  printf '  Poppler fonts.conf: %s\n' "$([ -f "$dest/vendor/poppler/etc/fonts/fonts.conf" ] && echo present || echo MISSING)"
  diag_run harness-slides "$bin/harness-slides" version || bad="$bad harness-slides"
  if [ -n "$bad" ]; then diag_sum "Tools that do not run:$bad"; diag_problem "Bundled tools that do not run:$bad"; else diag_sum "Bundled tools: all run"; fi

  printf '\n== harness-slides doctor\n'
  out="$(env CLOUDSDK_CONFIG="$gcfg" "$bin/harness-slides" doctor 2>&1)" && rc=0 || rc=$?
  if n="$(printf '%s' "$out" | "$bin/node" -e '
let text = ""; process.stdin.on("data", d => text += d).on("end", () => {
  const r = JSON.parse(text), ready = [];
  for (const [name, tool] of Object.entries(r.tools || {})) console.log(`  ${tool.available ? "found  " : "missing"} ${name}${tool.version ? ": " + tool.version : ""}`);
  for (const [name, route] of Object.entries(r.routes || {})) { console.log(`  ${route.ready ? "ready    " : "not ready"} ${name}${route.ready ? "" : " (missing " + (route.missing || []).join(", ") + ")"}`); if (name !== "imageWorkerTests") ready.push(`${name} ${route.ready ? "ready" : "not ready"}`); }
  console.log("SUMMARY-LINE " + ready.join(", "));
});' 2>&1)"; then
    printf '%s\n' "$n" | grep -v '^SUMMARY-LINE '
    diag_sum "harness-slides doctor: $(printf '%s\n' "$n" | sed -n 's/^SUMMARY-LINE //p')"
  else
    printf '  doctor exit %s; its output (last lines):\n' "$rc"; printf '%s\n' "$out" | tail -10 | sed 's/^/    /'
    diag_problem "harness-slides doctor did not give a report"
  fi

  printf '\n== Harness Brand\n'
  if [ -f "$hb_current/scripts/harness-brand.mjs" ]; then
    out="$("$bin/node" "$hb_current/scripts/harness-brand.mjs" doctor --json 2>&1)" || true
    if n="$(printf '%s' "$out" | "$bin/node" -e '
let text = ""; process.stdin.on("data", d => text += d).on("end", () => {
  const r = JSON.parse(text), packs = (r.capabilities || []).find(c => c.name === "brand packs") || {};
  console.log(`  Harness Brand ${(r.installation || {}).version}: ${r.ok ? "ready" : "not ready"}`);
  for (const c of r.capabilities || []) console.log(`  ${c.name}: ${c.status}${c.version ? " " + c.version : ""}`);
  console.log(`  usable brands: ${(packs.brands || []).join(", ") || "none"}`);
  for (const u of r.unusable || []) console.log(`  not usable: ${u.brand}`);
  console.log(`SUMMARY-LINE Harness Brand ${(r.installation || {}).version}, ${r.ok ? "ready" : "not ready"}; usable brands: ${(packs.brands || []).join(", ") || "none"}`);
});' 2>&1)"; then
      printf '%s\n' "$n" | grep -v '^SUMMARY-LINE '
      diag_sum "$(printf '%s\n' "$n" | sed -n 's/^SUMMARY-LINE //p')"
      case "$n" in *": not ready"*) diag_problem "Harness Brand is not ready (see its doctor in the log)" ;; esac
    else
      printf '  doctor did not give a report; its output (last lines):\n'; printf '%s\n' "$out" | tail -10 | sed 's/^/    /'
      diag_problem "Harness Brand's doctor did not give a report"
    fi
    out="$("$bin/node" "$hb_current/scripts/harness-brand.mjs" brands 2>&1)" && rc=0 || rc=$?
    printf '  brands (exit %s): %s\n' "$rc" "$(printf '%s\n' "$out" | sed -n 's/^\([A-Za-z0-9_-]*\): .*/\1/p' | tr '\n' ' ')"
  else
    printf '  not installed (no %s)\n' "$hb_current/scripts/harness-brand.mjs"
    diag_problem "Harness Brand is not installed"
  fi

  printf '\n== Google Cloud CLI sign-in\n'
  # Counted in its settings folder, opened read-only: no credential is read or copied, and gcloud itself, which writes
  # into the folder it is given, is not asked.
  n="$("$dest/vendor/python/bin/python3" -B -c '
import sqlite3, sys, urllib.parse
print(sqlite3.connect("file:" + urllib.parse.quote(sys.argv[1]) + "?mode=ro&immutable=1", uri=True).execute("select count(*) from credentials").fetchone()[0])' "$greal/credentials.db" 2>/dev/null)"
  case "$n" in
    ''|*[!0-9]*) if gcloud_signed_in "$greal"; then out="yes (credential files present)"; else out=no; fi ;;
    0) out=no ;;
    *) out="yes ($n account(s); names not logged)" ;;
  esac
  printf '  settings folder %s: signed in: %s\n' "$greal" "$out"
  diag_sum "Google sign-in: ${out%% *}"

  printf '\n== Imports\n'
  ( cd "$dest/runtime" && diag_run "node runtime packages" "$bin/node" --input-type=module -e '
const fs = await import("node:fs"), deps = Object.keys(JSON.parse(fs.readFileSync("package.json", "utf8")).dependencies || {}), bad = [];
for (const name of deps) { try { await import(name); } catch (error) { bad.push(`${name}: ${String(error.message).split("\n")[0]}`); } }
if (bad.length) { console.log(bad.join("\n")); process.exit(1); }
console.log(deps.join(", "));' ) || bad="$bad node-imports"
  diag_run "python3 standard library" "$bin/python3" -B -c 'import ssl, sqlite3, ctypes, zlib, json, venv, sys; print(sys.version.split()[0], ssl.OPENSSL_VERSION)' || bad="$bad python-imports"
  if [ -x "$hb_current/rebrand/.venv/bin/python3" ]; then
    diag_run "Harness Brand venv" "$hb_current/rebrand/.venv/bin/python3" -B -c 'import sys, pptx, docx, lxml, PIL; print(sys.version.split()[0], "python-pptx", pptx.__version__, "Pillow", PIL.__version__)' || bad="$bad venv-imports"
  else
    printf '  Harness Brand venv: missing (%s)\n' "$hb_current/rebrand/.venv"; bad="$bad venv-missing"
  fi
  if [ -x "$hb_current/rebrand/.venv/bin/python3" ]; then
    if out="$(brand_tools 2>&1)"; then printf '  brand shortcuts find gcloud, pdftoppm and pdftotext\n'
    else printf '  brand shortcuts do not find the bundled tools: %s\n' "$out"; diag_problem "Brand shortcuts do not find the bundled tools (run ./install.sh again)"; fi
  fi
  case "$bad" in *imports*|*venv*) diag_problem "Imports that fail:$(printf '%s' "$bad" | tr ' ' '\n' | grep -E 'imports|venv' | tr '\n' ' ')" ;; esac
  cd / || true
}
# The temporary files of a --diagnose, removed however it ends.
diag_work="" diag_raw=""
diag_cleanup() { if [ -n "$diag_work" ]; then rm -rf "${diag_work:?}"; fi; if [ -n "$diag_raw" ]; then rm -f "$diag_raw"; fi; }
# Where ~/.claude/skills/harness-slides leads now (empty when it is no link).
link_target_now() { if [ -L "$link" ]; then readlink "$link"; fi; }
run_diagnose() {
  local raw t latest
  set +eu
  trap - ERR
  trap diag_cleanup EXIT
  trap 'exit 130' INT TERM
  say "Harness Slides diagnose: collecting facts about this Mac and the install (nothing is changed)..."
  if log_start diagnose; then raw="$(mktemp "$log_dir/.diagnose.XXXXXX" 2>/dev/null)"; fi
  [ -n "$raw" ] || raw="$(mktemp "${TMPDIR:-/tmp}/harness-slides-diagnose.XXXXXX")"
  diag_raw="$raw"
  { log_facts_system; printf '\n'; log_facts_installs; diag_report; } > "$raw" 2>&1 < /dev/null
  latest="$(ls -1 "$log_dir" 2>/dev/null | grep -E '^install-[0-9]{8}-[0-9]{6}(-[0-9]+)?\.log$' | sort | tail -1)"
  if [ -n "$log_file" ]; then
    { cat "$raw"; printf '\n== Logs in %s\n' "$log_dir"; ls -1 "$log_dir" 2>/dev/null | grep -v '^\.'; } | log_redact > "$log_file"
  else
    say "Could not write a log in $(tilde "$log_dir"), so the report follows here; copy it from this window."
    log_redact < "$raw"
  fi
  say ""
  printf '%s\n' "$diag_summary" | sed '/^$/d' | log_redact
  if [ -n "$diag_problems" ]; then printf 'Problems found:%s\n' "$diag_problems" | log_redact; else say "Problems found: none"; fi
  if [ -n "$latest" ]; then say "Latest install log: $(tilde "$log_dir/$latest")"; fi
  if [ -n "$log_file" ]; then
    t=""; log_clip && t=" (copied to the clipboard)"
    say ""
    say "Diagnose log: $log_shown$t"
    say "Send that file, and the latest install log if there is one, to whoever gave you Harness Slides."
  fi
  exit 0
}
if [ "$run_kind" = diagnose ]; then run_diagnose; fi
log_step "Checking this folder and what is installed"
log_block log_facts_installs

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
# skill entries that link into it or are harness-slides skill folders, in any agent's skills folder. The shared runtime
# goes to the Trash (previews, the Drive preview pool and image settings live elsewhere and are kept); a skill folder may
# hold someone's work, so it is moved aside whole. A Git checkout is never taken for an installed copy.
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
  [ -d "$item" ] && [ ! -e "$item/.git" ] && [ -f "$item/SKILL.md" ] && grep -q '^name: *harness-slides *$' "$item/SKILL.md"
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
# What was moved aside for a person, for the summary at the end: "  - <where>: <what>" lines.
kept_list=""
# Puts $1 in this run's kept folder as $2: moved, or with "copy" copied. False, with $1 as it was, when it cannot be.
keep_file() {
  local to="$kept_here/$2"
  [ ! -e "$to" ] && mkdir -p "$(dirname "$to")" 2>/dev/null || return 1
  if [ "${3:-}" = copy ]; then cp -pPR "$1" "$to"; else mv "$1" "$to"; fi
}
kept() { kept_list="$kept_list
  - $1"; }
print_kept() { if [ -n "$kept_list" ]; then printf '\nKept for you:%s\n' "$kept_list"; fi; }

# Replaces one item of an earlier install: the shared runtime goes to the Trash (or, when that cannot be written, is kept
# aside); in a skills folder, a link is pointed at this bundle and a folder is kept aside with such a link in its place.
replace_old() {
  local item="$1" name
  if [ "$item" = "$old_shared" ]; then
    if [ -L "$item" ]; then rm -f "$item"; say "  removed the link $item"; return; fi
    name="old Harness Slides - $(date '+%Y-%m-%d %H.%M.%S')"
    if mkdir -p "$HOME/.Trash" 2>/dev/null && mv "$item" "$HOME/.Trash/$name" 2>/dev/null; then say "  moved $item to the Trash"
    elif keep_file "$item" "$name"; then say "  moved $item to $kept_here (the Trash could not be written)"; kept "$kept_here/$name: the earlier Harness Slides; delete it when you like"
    else say "  WARNING: $item could not be moved; it is no longer used and was left there."; fi
    return
  fi
  # The one in Claude Code's folder is replaced in the next step, which can put it back on uninstall.
  [ "$item" != "$link" ] || return 0
  if [ ! -L "$item" ]; then
    name="${item#"$HOME"/}"; name="${name//\//_}"
    if ! keep_file "$item" "$name"; then say "  WARNING: $item could not be moved aside; it was left as it is."; return; fi
    say "  moved $item to $kept_here"; kept "$kept_here/$name: the harness-slides folder that was at $item"
  fi
  ln -sfn "$runtime" "$item"; say "  $item -> $runtime"
}

# The sha256 and path of every file under folder $1 (a link: zeros), sorted.
brand_sums() {
  ( cd "$1" 2>/dev/null && find . \( -name __pycache__ -o -name .DS_Store \) -prune -o -type f -exec shasum -a 256 {} + \
    -o -type l -exec printf '0000000000000000000000000000000000000000000000000000000000000000  %s\n' {} + ) | LC_ALL=C sort
}
# The files in the installed brands/ that a person added or changed, one "./<brand>/<file>" a line. An install by 1.8.0
# or earlier left no list of the brand files it put there: then none when the folder still has its digest, else those
# that are not as in this zip.
person_brand_files() {
  [ -d "$dest/brands" ] || return 0
  if [ -f "$brand_record" ]; then brand_sums "$dest/brands" | LC_ALL=C comm -23 - "$brand_record" | cut -c67-
  elif ! "$dest/vendor/node/bin/node" "$payload/installer/components.mjs" same "$dest/bundle.json" "$dest" brands 2>/dev/null; then
    brand_sums "$payload/brands" | LC_ALL=C comm -13 - <(brand_sums "$dest/brands") | cut -c67-
  fi
}
# Puts the files listed in $1 (as person_brand_files prints them) aside, moved or copied ($2), and notes each brand.
keep_brand_files() {
  local file line
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    keep_file "$dest/brands/${file#./}" "brands/${file#./}" "${2:-}" || return 1
  done <<< "$1"
  while IFS= read -r line; do
    if [ -n "$line" ]; then say "  kept aside $line, added or changed since the install"; kept "$kept_here/$line"; fi
  done <<< "$(printf '%s\n' "$1" | awk -F/ 'NF > 1 { n[$2]++ } END { for (b in n) printf "brands/%s (%d file%s)\n", b, n[b], (n[b] == 1 ? "" : "s") }' | sort)"
}
# Whatever else in the installed folder is not the bundle's: entries at its top it never had, and rebranding runs.
keep_other_files() {
  local item name
  for item in "$dest"/* "$dest"/.[!.]* "$dest/harness-brand/rebrand/runs" "$dest/harness-brand/runs"; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    name="${item#"$dest"/}"
    case "$name" in
      bin|brand-shortcuts.txt|brands|bundle.json|harness-brand|installer|licenses|runtime|THIRD_PARTY_NOTICES.md|vendor|wheels|"Harness Slides Cheat Sheet.pdf") continue ;;
      install-state|.bundle.json.new|.DS_Store|.git-stand-in.*|.libreoffice-download.*) continue ;;
    esac
    keep_file "$item" "$name" "${1:-}" || return 1
    say "  kept aside $name"; kept "$kept_here/$name"
  done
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
  local owned pointer_before path set before saved before_link set_link orig installed now="" updated=0 item
  owned="$(state_get hb_installed_by_bundle)"
  saved="$(state_get hb_saved_name)"; before_link="$(state_get hb_current_before)"; set_link="$(state_get hb_current_set)"
  if [ -L "$hb_current" ]; then now="$(readlink "$hb_current")"; fi
  # A run stopped while Harness Brand's installer worked did not get to record the release it left.
  if [ "$(state_get hb_installing)" = 1 ] && [ "$now" != "$before_link" ]; then set_link="$now"; fi
  # Updated by its own installer since: it is the person's now, with the links that lead into it.
  if [ -n "$now" ] && [ -n "$set_link" ] && [ "$now" != "$set_link" ] && [ "$now" != "$before_link" ]; then updated=1; fi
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
    [ -n "$path" ] || continue
    if [ "$updated" = 1 ] && links_into_hb "$path"; then continue; fi
    undo_link "$path" "$set" "$before"
  done <<LINKS
$(state_links)
LINKS
  if [ "$owned" = 1 ] && [ "$updated" = 1 ]; then
    left "Harness Brand $(json_field version "$hb_current/package.json" || true) ($hb_shared): it was updated after this bundle installed it. It may have used this bundle's brands and Python: name your brands folder and set it up again with $hb_reinstall_hint --data FOLDER"
    return 0
  fi
  if [ "$owned" = 1 ]; then
    # Every link into it, also one a stopped run made and did not record.
    while IFS="$tab" read -r path set; do
      if [ -n "$path" ]; then rm "$path"; removed "the skill link $path"; fi
    done <<< "$(hb_links_now)"
    for item in "$hb_shared/versions"/*/rebrand/runs; do
      if [ -d "$item" ] && [ -n "$(ls -A "$item")" ]; then
        keep_file "$item" rebrand-runs || die "The rebranding runs in $item could not be moved to $kept_here, so Harness Brand and the bundle were left. Move them yourself and run ./uninstall.sh again."
        kept "$kept_here/rebrand-runs"
      fi
    done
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
  if [ -n "$saved" ] && [ -d "$hb_saved/$saved" ] && [ -n "$before_link" ] && [ -n "$set_link" ]; then
    if [ -L "$hb_current" ] && [ "$(readlink "$hb_current")" = "$set_link" ]; then
      case "$before_link" in /*) orig="$before_link" ;; *) orig="$hb_shared/$before_link" ;; esac
      case "$set_link" in /*) installed="$set_link" ;; *) installed="$hb_shared/$set_link" ;; esac
      if [ -e "$orig" ]; then say "  ($orig is there already; it was kept as it is)"
      else mkdir -p "$(dirname "$orig")"; ditto "$hb_saved/$saved" "$orig"; fi
      ln -sfn "$before_link" "$hb_current"
      if [ "$installed" != "$orig" ]; then case "$installed" in "$hb_shared/versions/"*) rm -rf "$installed" ;; esac; fi
      restored "Harness Brand as it was before this bundle ($hb_current -> $before_link)"
      # A brand shortcut the restored release does not have.
      while IFS="$tab" read -r path set; do
        if [ -n "$path" ] && [ ! -e "$path" ]; then rm "$path"; removed "the skill link $path"; fi
      done <<< "$(hb_links_now)"
    elif [ "$now" = "$before_link" ]; then say "Harness Brand is as it was before this bundle."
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
if [ "$uninstall" = 1 ]; then
  step "Uninstalling Harness Slides bundle"
  clean_stale
  # First what a person made inside the bundle's folder: nothing is removed until it is safe.
  if [ -f "$dest/bundle.json" ]; then
    { keep_brand_files "$(person_brand_files)" && keep_other_files; } || die "Files of yours in $dest could not be moved to $kept_here. Move them yourself and run ./uninstall.sh again. Nothing was removed."
  fi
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
  while IFS= read -r item; do
    if [ -L "$item/harness-slides" ] && [ "$(readlink "$item/harness-slides")" = "$runtime" ]; then rm "$item/harness-slides"; removed "the skill link $item/harness-slides"; fi
  done <<< "$old_skill_dirs"
  if [ -d "$dest" ]; then
    [ -f "$dest/bundle.json" ] || die "$dest does not look like this bundle (no bundle.json); left it alone."
    rm -rf "$dest"; removed "$dest"
  else
    say "No bundle folder at $dest"
  fi
  for item in "$previous_prefix"* "$staging_prefix"* "$replaced_prefix"*; do
    if [ -e "$item" ]; then left "$item: an install is using it, or it holds parts that could not be put back"; fi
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
        printf 'Put it back at %s? [y/N] ' "$link"; read -r answer || answer=; note "answer: ${answer:-(none)}"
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
      printf 'Remove LibreOffice that the Harness Slides install added (%s)? [y/N] ' "$lo_path"; read -r answer || answer=; note "answer: ${answer:-(none)}"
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
  print_kept
  [ -n "$summary_removed$summary_restored$summary_left$kept_list" ] || say "Nothing of this bundle was found to remove."
  exit 0
fi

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
      printf 'Replace it? [y/N] '; read -r answer || answer=; note "answer: ${answer:-(none)}"
      case "$answer" in y|Y|yes|YES) replace_link=1 ;; *) refuse "Left the existing skill in place; nothing was installed. Re-run with --force to replace it." ;; esac
    else refuse "Left the existing skill in place; nothing was installed. Re-run in Terminal to answer, or with --force."
    fi
    fi ;;
esac
old_items="$(old_slides_items)"
if [ -n "$old_items" ]; then
  say ""
  say "Found an earlier Harness Slides install. Once the bundle is copied it replaces these: links lead to the bundle,"
  say "a harness-slides folder is moved aside and kept, and the shared runtime goes to the Trash (your decks, previews and"
  say "Google sign-in are kept):"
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
if [ ! -d "$payload/harness-brand" ] || [ ! -d "$payload/brands" ] || [ ! -f "$payload/brand-shortcuts.txt" ]; then
  die "This zip is incomplete: it has no Harness Brand or brands in payload/. Unzip it again; nothing was changed."
fi
shortcut_names="$(tr '\n' ' ' < "$payload/brand-shortcuts.txt")"
hb_present=0; if [ -e "$hb_current" ] || [ -L "$hb_current" ]; then hb_present=1; fi
hb_owned="$(state_get hb_installed_by_bundle)"
if [ -z "$hb_owned" ]; then if [ "$hb_present" = 1 ]; then hb_owned=0; else hb_owned=1; fi; fi
hb_saved_name="$(state_get hb_saved_name)"; hb_current_before="$(state_get hb_current_before)"; hb_current_set="$(state_get hb_current_set)"
hb_links="$(state_links)"
hb_installing="$(state_get hb_installing)"
hb_now=""; if [ -L "$hb_current" ]; then hb_now="$(readlink "$hb_current")"; fi
# A run stopped while Harness Brand's installer worked did not get to record the release it left.
if [ "$hb_installing" = 1 ] && [ "$hb_now" != "$hb_current_before" ]; then hb_current_set="$hb_now"; fi
# One this bundle installed and its own installer has updated since is the person's now: asked about, copied and put back
# like any other, with the links that lead into it.
if [ "$hb_owned" = 1 ] && [ "$hb_present" = 1 ] && [ -n "$hb_current_set" ] && [ "$hb_now" != "$hb_current_set" ]; then
  hb_owned=0
  hb_links="$(while IFS="$tab" read -r item set before; do if [ -n "$item" ] && ! links_into_hb "$item"; then printf '%s\t%s\t%s\n' "$item" "$set" "$before"; fi; done <<< "$hb_links")"
fi
# A Harness Brand that changed since this bundle installed over it (reinstalled by its own installer, say) is the one to
# keep a copy of and put back now; one still as the bundle left it keeps the copy taken first.
hb_took_over=0
if [ -n "$hb_saved_name" ] && [ -n "$hb_now" ] && [ "$hb_now" = "$hb_current_set" ]; then hb_took_over=1
else hb_saved_name="" hb_current_before=""; fi
# The setting to put back on uninstall: what it is now, unless it already names this bundle's brands (then what the
# last install found). A setting changed since the last install is asked about again and becomes the one put back.
pointer_before=""
if [ -f "$hb_pointer" ] && [ "$(head -1 "$hb_pointer")" = "$brands_dir" ]; then pointer_before="$(state_get pointer_before)"; fi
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
conflicts="" replace_shortcuts=0 hb_older=0
# Whether version $1 (x.y.z) is newer than $2.
newer() { awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) exit !(x[i] + 0 > y[i] + 0); exit 1 }'; }
hb_version="$(json_field version "$hb_current/package.json" || true)"; hb_bundled="$(json_field version "$payload/harness-brand/package.json" || true)"
if [ "$hb_present" = 1 ] && newer "$hb_version" "$hb_bundled"; then
  hb_older=1
  conflicts="$conflicts
  - Harness Brand $hb_version is installed, which is newer than the $hb_bundled in this bundle. Going ahead replaces it
    with the older one. A newer Harness Slides bundle may carry it; ask whoever gave you this one."
fi
if [ "$hb_present" = 1 ] && [ "$hb_owned" != 1 ] && [ "$hb_took_over" != 1 ]; then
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
      [ "$name" != harness-brand ] || refuse "$item links to $(readlink "$item"), not Harness Brand. Move it aside and run again; nothing was installed."
      conflicts="$conflicts
  - $item links to $(readlink "$item"). It is pointed at the bundled brand shortcut instead; ./uninstall.sh puts it back."
      replace_shortcuts=1
    elif [ -e "$item" ]; then
      if [ "$name" = harness-brand ] && grep -q '"name": *"harness-brand"' "$item/package.json" 2>/dev/null; then
        conflicts="$conflicts
  - $item is an earlier copy of Harness Brand. Harness Brand's installer replaces it with a link."
      else
        refuse "$item is a folder or file that is not a Harness Brand link. Move it aside and run again; nothing was installed."
      fi
    fi
  done
done
if [ -n "$conflicts" ]; then
  say ""
  say "This bundle installs Harness Brand and the company brands. On this Mac:$conflicts"
  if [ "$force" = 1 ]; then :
  elif [ -t 0 ]; then
    printf 'Go ahead? [y/N] '; read -r answer || answer=; note "answer: ${answer:-(none)}"
    case "$answer" in y|Y|yes|YES) ;; *) refuse "Nothing was installed. Re-run with --force to go ahead without asking." ;; esac
  else refuse "Nothing was installed. Re-run in Terminal to answer, or with --force."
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
    printf 'hb_installing=%s\n' "$hb_installing"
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
copy_failed="Could not copy the bundle from $here. Nothing was installed or changed. Check that this Mac's disk is not full. If this folder is on a shared or network drive (a virtual machine's shared folder, a file server, a cloud-synced folder), copy the zip to this Mac's own disk, for example Downloads, unzip it there and run ./install.sh again."
mb() { awk -v b="$1" 'BEGIN { printf "%.1f MB", b / 1048576 }'; }
# What a replaced component holds that is not the bundle's: copied from the installed $dest into the new copy in
# $staging before the swap, for each of the two components that is being replaced (staged). brands/ is Harness Brand's
# brands folder: a brand folder that neither this bundle nor the installed one carries (one added by hand) is kept there,
# and a file added to or changed in a brand the bundle does carry is copied to the kept folder (keep_brand_files).
# harness-brand/: rebranding state and runs (rebrand/.state, rebrand/runs, and .state or runs at its top) are kept;
# rebrand/.venv is not (Harness Brand's setup makes it again for the new requirements). $1: a node that runs here.
carry_over() {
  local node="$1" dir name ours files
  if [ -d "$staging/brands" ] && [ -d "$dest/brands" ]; then
    ours="$("$node" -e 'try { const read = f => (JSON.parse(require("fs").readFileSync(f, "utf8")).brands || {}).ids || []; console.log([...read(process.argv[1]), ...read(process.argv[2])].join("\n")); } catch {}' "$dest/bundle.json" "$payload/bundle.json" 2>/dev/null || true)"
    files="$(person_brand_files)"
    for dir in "$dest/brands"/*/; do
      [ -d "$dir" ] || continue
      name="$(basename "$dir")"
      [ -e "$staging/brands/$name" ] && continue
      if printf '%s\n' "$ours" | grep -Fxq -- "$name"; then continue; fi
      ditto "$dest/brands/$name" "$staging/brands/$name" || { say "  FAILED: could not keep brands/$name."; return 1; }
      say "  kept      brands/$name (a brand folder this bundle does not carry)"
      files="$(printf '%s\n' "$files" | grep -v "^\./$name/" || true)"
    done
    keep_brand_files "$files" copy || { say "  FAILED: could not copy your files in brands/ to $kept_here."; return 1; }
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
  # A tool that does not run is damaged however its files look: its component is copied again.
  broken=()
  runs() { local tool="$1" part="$2"; shift 2; [ ! -x "$dest/bin/$tool" ] || PYTHONDONTWRITEBYTECODE=1 "$dest/bin/$tool" "$@" >/dev/null 2>&1 </dev/null || broken+=("$part" bin); }
  runs python3 vendor/python --version
  runs gcloud vendor/gcloud --version
  for item in pdftoppm pdfinfo pdftotext; do runs "$item" vendor/poppler -v; done
  runs harness-slides runtime version
  plan="$("$dest/vendor/node/bin/node" "$payload/installer/components.mjs" plan "$dest/bundle.json" "$payload/bundle.json" "$dest" ${broken[@]+"${broken[@]}"} 2>/dev/null || true)"
fi

# Room for what is copied, beside the install it replaces until the swap, and 150 MB for Harness Brand and its Python.
if [ -n "$plan" ]; then need="$(awk -F'\t' '$1 == "copy" { n += $2 } END { printf "%d", n / 1024 }' <<< "$plan")"
else need="$(du -sk "$payload" 2>/dev/null | cut -f1)"; fi
need=$((${need:-0} + 153600))
free="$(df -k "$parent" 2>/dev/null | tail -1 | awk '{ print $4 }')"
case "$free" in
  ''|*[!0-9]*) ;;
  *) if [ "$free" -lt "$need" ]; then refuse "Not enough free space: this install needs about $((need / 1024)) MB and $(volume_of "$parent" | sed 's/ on .*//; s/ of .*//'). Free up space, for example by emptying the Trash, and run ./install.sh again. Nothing was installed or changed."; fi ;;
esac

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
  exit_hook=on_exit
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
  exit_hook=""
  rm -rf "${staging:?}" "${replaced:?}"
  say "Copied $copied_n changed components ($(mb "$copied_bytes")); reused $reused_n unchanged ($(mb "$reused_bytes"))."
else
  if [ -f "$dest/bundle.json" ]; then say "  The installed bundle has no component digests: copying the whole bundle."; fi
  # On any exit before the swap is complete: drop the new copy, and put the previous install back if it was moved.
  on_exit() { rm -rf "$staging"; if [ -d "$old" ] && [ ! -e "$dest" ]; then mv "$old" "$dest" && say "Put the previous install back at $dest."; fi; }
  exit_hook=on_exit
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
    { carry_over "$staging/vendor/node/bin/node" && keep_other_files copy; } || die "Nothing was installed or changed."
    mv "$dest" "$old"
  fi
  if ! mv "$staging" "$dest"; then
    if [ -d "$old" ] && [ ! -e "$dest" ]; then mv "$old" "$dest"; fi
    die "Could not move the new bundle into place. The previous install, if any, is back at $dest; nothing else changed."
  fi
  exit_hook=""
  rm -rf "$old"
  say "Copied the whole bundle ($(du -sh "$dest" | cut -f1))."
fi
mkdir -p "$record_dir"; brand_sums "$payload/brands" > "$brand_record"
write_state
say "Installed $(sed -n 's/.*"commit": *"\([^"]\{12\}\).*/\1/p' "$dest/bundle.json" | head -1) to $dest"
if [ -z "$old_version" ]; then :
elif [ "$old_version" = "$version" ]; then say "Reinstalled Harness Slides bundle $version"
elif newer "$old_version" "$version"; then say "Went back from Harness Slides bundle $old_version to $version"
else say "Upgraded Harness Slides bundle $old_version → $version"; fi

if [ -n "$old_items" ]; then
  step "Replacing the earlier Harness Slides install"
  while IFS= read -r item; do if [ -n "$item" ]; then replace_old "$item"; fi; done <<< "$old_items"
fi

step "Linking into Claude Code"
mkdir -p "$skills"
if [ "$replace_link" = 1 ] && [ -e "$link" ] && [ ! -L "$link" ]; then
  aside="$aside_prefix$(date +%Y%m%d%H%M%S)"
  mv "$link" "$aside"; say "Moved the existing $link aside to $aside (nothing deleted; ./uninstall.sh --restore-previous puts it back)."
  kept "$aside: the harness-slides folder that was at $link"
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
  if out="$("$@" 2>&1)"; then note "$name ($*):
$out"; say "  ok  $name: $(printf '%s' "$out" | tr -s ' \n' '  ' | cut -c1-80)"
  else note "$name ($*):
$out"; say "  FAILED  $name:"; printf '%s\n' "$out" | tail -5 | sed 's/^/      /'; failed="$failed $name"; fi
}
check node "$bin/node" --version
check python3 "$bin/python3" --version
check gcloud "$bin/gcloud" --version
check pdftoppm "$bin/pdftoppm" -v
check pdfinfo "$bin/pdfinfo" -v
check pdftotext "$bin/pdftotext" -v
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
note "harness-slides doctor report:
${report:-(none)}"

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
exit_hook=cleanup
trap 'fail_why="the run was stopped (Ctrl-C, or the Terminal window closed)"; cleanup; exit 130' INT TERM
install_brands() {
  local flag="" shortcuts name claude_skills wheels_url line real out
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
  if [ "$hb_older" = 1 ]; then flag="$flag --replace"; fi
  # pip splits PIP_FIND_LINKS at spaces, and the bundle lives under "Application Support": give it a file: URL.
  wheels_url="$("$bin/node" -e 'console.log(require("url").pathToFileURL(process.argv[1]).href)' "$dest/wheels")"
  [ -n "$wheels_url" ] || { say "  FAILED: could not name the wheels folder for pip."; return 1; }
  say "  Setting up Harness Brand $hb_bundled and its Python (under a minute)"
  # Marked while it runs, so that a run stopped in between is known to have moved Harness Brand's current link.
  hb_installing=1; write_state
  # Its output and pip's go to the log; on screen only the end of them, when it fails.
  if out="$(env -u HARNESS_BRAND_DATA PATH="$shim:$bin:$PATH" BRAND_PYTHON="$dest/vendor/python/bin/python3" \
      PIP_NO_INDEX=1 PIP_FIND_LINKS="$wheels_url" PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_CONFIG_FILE=/dev/null \
      "$bin/node" "$dest/harness-brand/scripts/install-mac.mjs" --yes --data "$brands_dir" $flag 2>&1)"; then line=0; else line=1; fi
  note "Harness Brand's installer:
$out"
  rm -rf "$shim"
  hb_current_set="$(readlink "$hb_current" 2>/dev/null || true)"; hb_installing=""
  record_links
  if [ "$line" != 0 ]; then
    printf '%s\n' "$out" | tail -15 | sed 's/^/  /'
    say "  FAILED: Harness Brand's installer did not finish (see above)."; return 1
  fi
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
  if line="$(brand_tools 2>&1)"; then say "  ok  brand shortcuts find gcloud, pdftoppm and pdftotext"
  else say "  FAILED: brand shortcuts do not find the bundled tools: $line"; return 1; fi
}
step "Installing Harness Brand and the company brands"
if ! install_brands; then brand_failed=1; fi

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
      printf 'Install LibreOffice %s (~%s MB download) for local previews? [Y/n] ' "$version" "$size"; read -r answer || answer=n; note "answer: ${answer:-(none)}"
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
  /broadcom-brand Format paper.docx as a technical white paper
  /tanzu-brand Put brief.docx into the solution-brief template
      a Google Doc, .docx or .md file into a brand document template ($templates)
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
    if tty_run "$bin/gcloud" auth login --enable-gdrive-access --force && drive_ok; then
      say "Signed in; Google Drive access checked."
    else
      say "Google sign-in did not finish. PowerPoint decks still work. To sign in later, run:"
      say "  $login_hint"
    fi
  fi
fi

if [ -z "$brand_failed$failed" ]; then printf '\n==> Harness Slides %s is installed for Claude Code\n' "$version"
else printf '\n==> Harness Slides %s is installed, but not all of it works: see the ERROR at the end\n' "$version"; fi
print_kept
cat <<EOF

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
if [ -z "$brand_failed" ]; then print_branding; fi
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
cat <<EOF

LibreOffice is optional: local previews and brand restyling's visual page review on this Mac.
Google renders work without it once you are signed in. Add it later with ./install.sh --libreoffice
or brew install --cask libreoffice.

This install holds internal company brand assets: do not share the zip outside the company.
EOF
if [ -n "$brand_failed" ]; then
  current_step="Installing Harness Brand and the company brands" fail_why="Harness Brand was not fully installed (see that step's output)."
  printf '\nERROR: Harness Brand was not fully installed (see "Installing Harness Brand" above). Harness Slides works\nwithout it; re-run ./install.sh, and if it persists, send the output above to whoever gave you this zip.\n' >&2
  exit 1
fi
if [ -n "$failed" ]; then
  current_step="Checking the bundled tools" fail_why="these bundled tools did not run:$failed."
  printf '\nERROR: these bundled tools did not run:%s. Harness Slides may not work until this is fixed;\nre-run ./install.sh, and if it persists, send the output above to whoever gave you this zip.\n' "$failed" >&2
  exit 1
fi
