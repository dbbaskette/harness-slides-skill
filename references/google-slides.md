# Google Slides access

Reach Google only through the gcloud token with Drive access. Never call the
Google Slides API, a Google Workspace connector or MCP tool, gws or a browser
for a Google deck. If Drive access fails, ask the user to sign in again with the
command below; do not try another route. Never put tokens into scene files,
URLs, logs, versions or installed skills.

Install Google Cloud CLI on macOS if requested, then sign in and check:

```sh
brew install --cask gcloud-cli
gcloud auth login --enable-gdrive-access --force
node scripts/harness-slides.mjs drive check
```

A Google deck is an editable PPTX built by the normal paths, then imported as a
new Google Slides file. For an existing deck (source, edit, polish or redesign),
export it to PPTX, work on the PPTX and import the result as a new file. The
original is never changed. The file ID is between `/d/` and `/edit` in its URL.

```sh
node scripts/harness-slides.mjs drive export --file-id ID --output original.pptx
node scripts/harness-slides.mjs drive import --file revised.pptx --name "Revised deck"
```

`--folder-id ID` puts the import in a Drive folder. Render and review through
the Drive preview pool (`--renderer google` on `compose preview` and `review`;
see [compositions](compositions.md)) or LibreOffice. `drive pool` lists the pool.

Conversion can change fonts, wrapping, charts and layout. Review the Google
preview of the imported deck, look at each chart there, keep the PPTX source and
report conversion limitations. Charts are native PPTX charts with embedded data;
charts linked to Google Sheets are not offered. No automatic retries for
uncertain uploads: inspect Drive first so files are not duplicated.
