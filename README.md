# Harness Slides

![Harness Slides — from brief to editable deck](docs/assets/harness-slides-header.png)

Create **editable PowerPoint or Google Slides presentations** with Claude Code,
Codex, or Cursor. Bring a brief, source documents, or an existing deck. Your
agent handles the story, design, build, and visual review.

[Get started](#get-started) · [Edit in Studio](#edit-in-studio) · [Update Harness Slides](#update-harness-slides)

A Markdown blueprint can be your starting point. The agent designs each
slide around its takeaway, searches the selected brand’s icon library, and
checks the rendered deck for repetition. The [usage report](references/usage.md)
shows measured tokens by stage and flags gaps. By default the helper reads
new local log entries for the active Claude Code or Codex session during
tracked stages. Set `HARNESS_SLIDES_USAGE=off` to disable log reading.

## Get started

### 1. Install

You need **Git**, **Node.js 22+**, **Python 3.9+**, and one of the agents above.
To let the agent look at finished slides, also install **LibreOffice** and
**Poppler**. On a Mac:

```sh
brew install --cask libreoffice && brew install poppler
```

Then run this in your terminal:

```sh
git clone --branch main --depth 1 https://github.com/dbbaskette/harness-slides-skill.git
cd harness-slides-skill
bash scripts/Install-Harness-Slides.sh
```

This installs the current runtime from `main` and reports its version. The installer adds the skill to all three agents. Look for `"status": "installed"`
and `"dependencies": "installed"` in the result, then start a new agent session.
To check your setup, ask the agent: “Is Harness Slides ready to make and review a
PowerPoint deck?”

[Tagged releases](https://github.com/dbbaskette/harness-slides-skill/releases)
· [Release notes](docs/releases.md)

### 2. Open your project

Open the folder where you want your deck saved. Add your brief or source files;
for example, save a short brief as `brief.md`.

### 3. Ask for a deck

Send this in your **agent's chat**:

```text
/harness-slides Create an editable PowerPoint deck from brief.md for a
10-minute customer presentation. Use only this brief and visually review
every slide before handing it back.
```

- **Claude Code:** use `/harness-slides` as shown.
- **Codex:** replace `/harness-slides` with `$harness-slides`.
- **Cursor:** start with “Use the harness-slides skill” instead.

**Already have a Markdown blueprint?** Start directly from the file. You
don't need an existing deck, even if you want a company brand.

```text
/harness-slides Create a new TrueSource-branded Google Slides deck from
blueprint.md. Keep the slide order, titles and speaker notes.
```

No brief yet? Ask: “Use the harness-slides skill to build the bundled PowerPoint
example in ./example-work and open its preview studio.”

## What happens next

1. **Approve the story.** Open the draft to review wording and order across
   the deck. Jump to a slide by title, toggle **Speaker notes**, or select
   **Findings only** to focus on slides that need attention. Use **Add feedback**
   under each slide. **Download feedback** includes hidden slides, too.
   Send the JSON file to your agent or another reviewer. Send approval separately.
2. **Choose the look.** Pick from rendered sample slides, or use your established
   template and style.
3. **Build and review.** The agent builds editable slides, inspects the rendered
   output, and fixes problems.
4. **Make final changes.** Review the slides, request revisions, and receive the
   editable deck with any remaining limitations explained.

You can ask for an autonomous build. You never need to write JSON or run the
internal helpers.

### Work through feedback

Open the same draft HTML and choose **Import feedback**. You can combine files
from several reviewers. Expand a slide’s feedback to respond, resolve or reopen
each comment. Use the open count to filter the deck. Download again to keep your
work before closing the page. All comments stay local. A file from another
revision needs its original draft.

## Choose your format and style

| Want | Include in your request |
| --- | --- |
| PowerPoint | “Editable PowerPoint” or “.pptx.” Reviewing it needs LibreOffice and Poppler, not a Google account. |
| Google Slides | “Google Slides.” This is the default and needs [Google access](#google-access) and Poppler. |
| Your branding | Name your brand if you have [Harness Brand](#working-with-brands), or supply a company template. |
| A neutral look | Ask for an unbranded deck. Branding is optional. |

### Google access

Install the Google Cloud CLI (on a Mac, `brew install --cask gcloud-cli`), then
sign in with access to your Drive:

```sh
gcloud auth login --enable-gdrive-access --force
```

You need no Google Cloud project. The agent builds a PowerPoint file and imports it
as a new Google Slides deck. It never changes your original. Previews use a few
reusable files in a Drive folder named `Harness Slides previews`.

## Edit a deck or continue later

Use the same skill entrypoint for follow-up requests:

| Task | Example request |
| --- | --- |
| Review a deck | “Review launch.pptx slide by slide and list the problems, worst first. Don't change it.” |
| Polish an existing deck | “Polish launch.pptx on slides 3–6. Keep the wording, slide order, and notes. Work on a copy.” |
| Revise one slide | “Make slide 4 easier to read. Keep its claims and chart data.” |
| Open the editor | “Open the preview studio for ./deck-work.” |
| Resume a project | “Continue the deck in ./deck-work and fix the remaining findings.” |
| Restore earlier work | “Show the saved versions of ./deck-work so I can choose one to restore.” |

## Edit in Studio

Ask your agent to open Studio using the project path it returned. On a phone,
the slide appears above the editing controls.

![Studio showing a selected slide title, editable text and dimensions, and version history](docs/assets/studio-editor.png)

| To do this | In Studio |
| --- | --- |
| Find a slide | Press **/** or open **All slides** to search titles, content and speaker notes. Select a thumbnail or press **Esc** to return. |
| Step through the deck | Use **Page Up**, **Page Down**, the arrows or the title list. |
| Select a hard-to-click object | Open **All objects** and choose the line, shape, or text from the list. |
| Make a change | Type to preview changes. In scene projects, drag a selected object or enter its size and position. Compositions reflow on save. |
| Rehearse | Edit **Speaker notes** and check the estimated speaking time. **All slides** shows coverage and jumps to the first slide missing notes. Content-preserving redesigns keep the original words. |
| Edit data | Select a table or chart and tab between cells. Change values, series names, category labels, units or the chart source. Edit linked Sheets charts in Sheets. |
| Undo or redo | Use the toolbar arrows, **Cmd/Ctrl+Z** or **Cmd/Ctrl+Shift+Z**. Undo takes you back to the affected object. |
| Save a set of changes | Edit several slides, then use **Cmd/Ctrl+S** to save one version. **Discard** clears the entire pending set. |
| Compare a PowerPoint | Choose **Compare** to build and render the saved version locally. The live draft stays editable beside it. On phones the two views stack. |
| Bring back an earlier draft | Choose it in **Version history** and select **Restore as new version**. Later versions stay available. |
| Get a PowerPoint draft | Choose **Build PowerPoint** and then **Download draft**. Studio checks the file against the saved build. Google workspaces build a plan for your agent to apply. |

![Studio comparing edited chart data with the saved PowerPoint render](docs/assets/studio-compare.png)

Comparison needs LibreOffice and Poppler. It creates no review or acceptance
record. The editor keeps the same table dimensions and chart structure.
Use the source to add rows, change category sets or introduce new series.

If a save fails, your edits stay in the form. If another editor changed the
draft, copy any unsaved text before reloading. Studio approximates text layout
and bar, line and pie charts. Large or incompatible chart series show the data
instead. Check the native render before sharing.

## Add images

Supply your own images, or ask for a custom illustration. Built-in custom image
generation uses the **Gemini API**, requires `GEMINI_API_KEY`, and is paid. The
agent explains the planned images and cost and waits for approval before
creating them. To set it up, [create an API key](https://aistudio.google.com/apikey)
and put it in your environment as `GEMINI_API_KEY`. Never paste it into chat.
This route has not yet been checked against the live service.

## Need help?

- **The skill is missing:** confirm installation succeeded and start a new agent
  session.
- **The command fails in a terminal:** `/harness-slides` and `$harness-slides`
  belong in your agent's chat.
- **A build or render tool is missing:** ask the agent to check the prerequisites
  and prepare the required local tools.
- **Google access is unavailable:** sign in again as [above](#google-access), or
  ask for a PowerPoint deck.

## Update Harness Slides

Every start and resume checks `main` for the latest compatible instructions.
You can continue with the same task ID. If instructions change, the agent
rechecks affected reviews. If the check fails offline, the agent tells you
when it uses the last verified copy.

When a newer runtime is available, update the executable tools from your
original checkout on `main` and start a new agent session.

```sh
git pull --ff-only origin main
bash scripts/Install-Harness-Slides.sh
```

The self-contained macOS bundle uses its included instructions offline.
Run `./install.sh` from a newer bundle to update both instructions and tools.
See [versions and updates](docs/releases.md) for compatibility details.

## For developers

See [development setup and checks](docs/development.md),
[verification records](docs/verification.md), and
[how many tokens the instructions take](docs/context-usage.md).

## macOS zip (maintainers)

For colleagues on Apple Silicon Macs without Git or Homebrew, a maintainer can build
a self-contained zip (Harness Slides plus Node.js, Python, Google Cloud CLI and
Poppler, with Harness Brand and the maintainer's brand packs) that installs into
Claude Code with `./install.sh`. The brand packs are copied in at build time only and
never committed here; the zip is for use inside the company. It is separate from the
installer above. See [the macOS bundle guide](tools/bundle-macos/README.md).

## Working with brands

[Harness Brand](https://github.com/dbbaskette/harness-brand-skill) is the optional
brand companion. Install it once and select a local folder containing your brand
packs. Company assets stay in that separate folder; these public skills do not
include them or require access to a private brand repository.

Harness Brand supplies the selected visual contract, templates and icons; Harness
Slides creates and redesigns editable decks. To put an existing Google deck or Doc
in your brand without changing its content, ask for Harness Brand's rebranding.
