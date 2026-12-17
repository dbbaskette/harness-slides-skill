Harness Slides @VERSION@ for macOS (Apple Silicon)
==================================================

Harness Slides is a Claude Code skill that builds editable PowerPoint and Google Slides decks.
This folder carries everything it needs: Node.js, Python, Google Cloud CLI and Poppler.
It also carries Harness Brand and the company brands (@BRAND_IDS@), so you can
build branded decks and restyle existing Google Slides decks or Docs in a brand.

INTERNAL: this zip contains internal company brand assets. Do not share it, or anything
in it, outside the company.

Needs an Apple Silicon Mac with macOS 15 (Sequoia) or later.
You do not need Homebrew, Git or any other install.

Install
  1. Unzip on this Mac's own disk, e.g. Downloads, not a shared or network folder.
     Open Terminal and go to this folder, e.g.:  cd ~/Downloads/@FOLDER@
  2. Run:  ./install.sh
     (if macOS refuses to run it, use:  bash install.sh)
  3. At the end your browser opens to sign in to Google, so Harness Slides can create Google
     Slides decks in your Drive. Use --skip-login to do that later.
  4. Start a new Claude Code session and type:  /harness-slides Create a deck from brief.md
  5. Cheat sheet: installed at
     ~/Library/Application Support/Harness Slides Bundle/Harness Slides Cheat Sheet.pdf
     (open it with:  open ~/Library/"Application Support/Harness Slides Bundle/Harness Slides Cheat Sheet.pdf")

Deck creation
  Markdown sets the story. The skill chooses visuals, checks the brand icon library
  and reviews the rendered slides for repetition.
  The usage report counts available tokens by stage. During tracked stages it reads
  new entries from the active local session log and saves counts without prompts.
  To disable log reading, start Claude Code with HARNESS_SLIDES_USAGE=off claude.

Branding (Harness Brand): name the brand in the request. Installed brands:
  @BRAND_NAMES@
  /harness-slides Create a TrueSource-branded Google Slides deck from notes.md and save it to my Google Drive
      new branded deck: draft the story, pick a look from rendered samples, then build
  /true-source-brand <Google Slides or Docs URL>
      restyle an existing deck or Doc as a new branded copy, keeping the content
      (/broadcom-brand and /tanzu-brand work the same way)
  /broadcom-brand Format paper.docx as a technical white paper
  /tanzu-brand Put brief.docx into the solution-brief template
      a Google Doc, .docx or .md file into a brand document template
      (solution-brief, white-paper-tech, white-paper-tech-photo)
  /harness-brand Audit deck.pptx against the TrueSource brand
      check a finished PowerPoint deck against the brand
  /harness-brand      what Harness Brand can do

What install.sh changes
  - Copies the bundle to ~/Library/Application Support/Harness Slides Bundle
  - Replaces an earlier Harness Slides install (from the repository installer): moves its
    ~/Library/Application Support/Harness Slides folder to the Trash and points its skill links
    (in ~/.claude, ~/.agents, ~/.cursor and ~/.codex) at this bundle. A harness-slides folder
    there is moved aside and kept. Your decks, previews and Google sign-in are kept.
  - Links it into Claude Code as ~/.claude/skills/harness-slides (asks first if some other
    harness-slides skill is there; never deletes that one)
  - Installs Harness Brand with its own installer at ~/Library/Application Support/Harness Brand,
    links it and the brand shortcuts into ~/.claude/skills (and ~/.codex/skills), and records
    the bundled brands folder in ~/.config/harness-brand/data. It asks first if you already
    have Harness Brand or another brands folder, or a newer Harness Brand than this one.
  - Removes macOS's download quarantine flag from that installed bundle folder only, so the
    bundled tools can run
  - Nothing else: no shell startup files, no system settings

Optional: LibreOffice. It lets Harness Slides preview PowerPoint decks on this Mac without
Google, and brand restyling use it for its visual page review. Without it, previews render
through Google Drive once you are signed in. If it is not installed, install.sh offers to
download it (~300 MB, from The Document Foundation, checked and copied to /Applications or
~/Applications). --libreoffice installs it without asking, --no-libreoffice skips it. To add it
later: ./install.sh --libreoffice  (or brew install --cask libreoffice).

Upgrade: run install.sh from a newer bundle. It replaces the installed one without questions about
what the bundle itself installed, and keeps the record of what was there before the first install.
Over 1.7.0 or later it copies only the parts that changed (Node, Python, Google Cloud CLI, Poppler,
the skill, Harness Brand, the brands, ...) and reuses the rest; it lists which, and if anything fails
part way the earlier install is put back as it was. Brands you added stay.
Files you made are never deleted: what you added to or changed in the bundle's brands is moved to
"Harness Slides kept files" in your home folder, on an upgrade and on uninstall, and listed at the end.
Remove: ./uninstall.sh (in this folder). It removes what install.sh set up and puts back what it
replaced: earlier skill links, a Harness Brand you had installed, its brands-folder setting. Add
--restore-previous to also put back a harness-slides skill folder the install had moved aside.
It asks before removing a LibreOffice the install added (--remove-libreoffice: without asking).
If something goes wrong
  Every run of install.sh (and uninstall.sh) keeps a log in ~/Library/Logs/Harness Slides
  (install-<date>-<time>.log; the newest 10 are kept). A run that fails ends with a short
  summary: the step, the error and the log's name, whose path it copies to the clipboard.
  To collect a report on this Mac and the install without changing anything, run:
    ./install.sh --diagnose
  It writes diagnose-<date>-<time>.log in the same folder. Send that file, and the latest
  install log, to whoever gave you Harness Slides. The logs write your home folder as ~ and
  never hold Google tokens, passwords or account names.

Third-party licenses: THIRD_PARTY_NOTICES.md
