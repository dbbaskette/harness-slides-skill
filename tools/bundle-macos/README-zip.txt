Harness Slides @VERSION@ for macOS (Apple Silicon)
==================================================

Harness Slides is a Claude Code skill that builds editable PowerPoint and Google Slides decks.
This folder carries everything it needs: Node.js, Python, Google Cloud CLI and Poppler.
You do not need Homebrew, Git or any other install.

Install
  1. Open Terminal and go to this folder, e.g.:  cd ~/Downloads/harness-slides-macos-arm64-@VERSION@
  2. Run:  ./install.sh
     (if macOS refuses to run it, use:  bash install.sh)
  3. At the end your browser opens to sign in to Google, so Harness Slides can create Google
     Slides decks in your Drive. Use --skip-login to do that later.
  4. Start a new Claude Code session and type:  /harness-slides Create a deck from brief.md

What install.sh changes
  - Copies the bundle to ~/Library/Application Support/Harness Slides Bundle
  - Links it into Claude Code as ~/.claude/skills/harness-slides (asks first if another
    harness-slides skill is there; never deletes it)
  - Removes macOS's download quarantine flag from that installed bundle folder only, so the
    bundled tools can run
  - Nothing else: no shell startup files, no system settings

Optional: LibreOffice (brew install --cask libreoffice) lets Harness Slides preview PowerPoint
decks locally without Google. Without it, previews render through Google Drive.

Upgrade: run install.sh from a newer bundle.   Remove: ./install.sh --uninstall
(add --restore-previous to put back a harness-slides skill folder the install had moved aside)
Third-party licenses: THIRD_PARTY_NOTICES.md
