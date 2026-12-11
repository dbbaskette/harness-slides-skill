# Google Slides access

Reach Google only through the gcloud token with Drive access. Do not call the
Google Slides API yourself (the drive helpers handle Google), and do not use a
Google Workspace connector or MCP tool, gws or a browser for a Google deck. If
Drive access fails, ask the user to sign in again with the command below; do
not try another route. Never put tokens into scene files, URLs, logs, versions
or installed skills.

The macOS zip install includes the Google Cloud CLI. On a repo install, install
it (`brew install --cask gcloud-cli`) only if `drive check` reports it missing.
Sign in and check:

```sh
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
charts linked to Google Sheets are not offered. If an upload's result is
uncertain, check Drive before retrying, so no file is duplicated.
