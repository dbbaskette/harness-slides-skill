# Harness Slides (unreleased)

**Google Slides through Drive only.**

- Harness Slides reaches Google only through the gcloud token with Drive
  access: sign in with `gcloud auth login --enable-gdrive-access --force` and
  check with `drive check`. Its guidance no longer sends the agent to the
  Google Slides API, Google Workspace connectors, gws or a browser. gcloud's
  sign-in has no Slides API access, so those routes failed.
- A Google deck is built as an editable PPTX and delivered with `drive import`
  as a new Google Slides file. An existing Google deck is exported with
  `drive export`, worked on as PPTX and imported as a new file; the original is
  never changed. Previews still render through the Drive preview pool.
- Charts are native PowerPoint charts with their own data; charts linked to
  Google Sheets are no longer offered. Check each chart in the Google preview
  after import.
- The native Google authoring guide is removed. The `google` commands,
  `workspace apply` and `doctor --google-check` remain in the runtime but are
  no longer part of the guidance. Error messages that suggested a connector or
  a browser now point to the Drive/PPTX path.
