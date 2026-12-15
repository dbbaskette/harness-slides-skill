# Local workspace

A compiled composition is also a project: open its folder directly with `studio
--project DIR`. An outline project can link multiple builds through `compose
compile --project ROOT --output NEW_DIR_INSIDE_ROOT`. `project.json` records the
outline, immutable composition versions, builds, previews, review locations and
remote preview IDs. `workspace status`, `history`, `build` and `restore` work
with either project kind.

Composition edits recompile source text, notes, tables and charts while
preserving groups and connectors. Geometry controls are disabled for these
projects; ask the agent to change the source layout. Restoring recompiles the
saved source as a new version, without transferring review or user acceptance.
Keep the entire project folder when moving/resuming. Older compiled folders need
recompilation to gain source-aware studio/history support. Neutral inputs and
all local images are copied into the compiled build; brand templates/libraries
remain hashed authorities that must still be available.

Each workspace owns an immutable `inputs/` source copy, `workspace.json`, and
sequential `versions/v000001/` scenes, previews and native build artifacts.
Saving adds a version; it never overwrites an earlier one. Restoring creates a
new version so history and prior artifacts remain available. An interrupted
command leaves no lasting lock, so run it again. Do not delete a lock while
another process may still be active.

A studio save is a new version too. `compose compile --project` refuses a source
that would replace it. Start from the newest version's `composition.json` and make
your change there. Pass `--replace-edits` only when the user agrees to lose the
saved edits.

```sh
node scripts/harness-slides.mjs workspace history --project DIR
node scripts/harness-slides.mjs workspace status --project DIR
node scripts/harness-slides.mjs studio --project DIR
```

Open the loopback URL. Press / to search slides and notes. Check
notes coverage and rehearsal time under All slides. Select an
object on the slide or in the list, including thin lines and hidden objects.
Drag scene objects or edit text, notes and data across slides. Use Cmd/Ctrl+Z
and Shift+Cmd/Ctrl+Z for undo and redo. Cmd/Ctrl+S saves one version.
Save or discard before downloading or restoring. Compare renders the saved
PowerPoint with LibreOffice beside the live draft. Keep final review separate. On stale state, copy any unsaved words before reloading.
The agent can still use CLI save with the expected digest. Use native editing
for polish. Redesign keeps text and slide order.
A studio that reuses earlier slide inspections follows [inspection reuse](review-reuse.md).

The server binds to 127.0.0.1, uses a random workspace URL, checks Host and Origin,
and accepts bounded JSON operations. It does not expose arbitrary file reads or
shell execution. Download draft checks the current PowerPoint build and digest.
Browser typography and charts are approximate. Inspect the native render.

Builds also write quality reports. Compiled workspaces pin the design report
through `workspace init --design-report FILE` and require current structured
critique; follow [quality](quality.md). The repair packet includes targeted
measurements and review questions. A content critique does not replace viewing
native slides.
