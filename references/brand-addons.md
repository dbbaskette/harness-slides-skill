# Brand add-ons

Brand skills are overlays: identity, palette, typography, voice, approved icons,
templates, layout contracts, exemplars and brand-specific audit policy. Harness
Slides owns format mechanics, preservation, workspace history and visual review.
The selected brand should be resolved once and loaded only when requested or
implied by explicit identity. Product names alone need not choose the deck brand.

Use the add-on's real fonts and tokens in `scene.theme`. Keep template geometry
and protected artwork in native snapshots. Search its functional icon catalog
by concept and use its stable native-copy IDs; the engine does not bundle or
replace proprietary artwork. For missing matches, follow the add-on's asset
policy. Recolor permitted copies, not official logos.

Template manifests may specify `id`, `format`, `useWhen` terms, `priority`,
`default`, `enabled` and a native source file/reference. Explicit user choice
wins. Ambiguous matches require a decision; previews do not establish authority.

Harness Brand keeps private assets and thin adapters; it resolves this separately
installed runtime. Set `HARNESS_SLIDES_ROOT` to the runtime this session returned
for Brand adapters.

## Resolved design and language handoff

A selected add-on can export schema-1 `brand-contract.json`, plus separate
`DESIGN.md` and `VOICE.md` views. Design contains resolved roles and protected
native template authority; language contains organization naming rules separately
from the selected author's voice and its confirmed/provisional state. Unspecified
company tone stays unspecified. A blog contract excludes slide geometry.

Harness Brand exposes `contract export --medium slides|blog --brand BRAND --output NEW_DIR`,
with optional variant, delivery and an explicitly selected portable voice
profile (`id`, `guide`, `status:provisional|confirmed`, optional `revision`). This
reuses canonical sources, not a second editable token set. `contract check --file`
verifies local source hashes. Pin the exported contract for the task; authority
drift requires a fresh explicit handoff. Do not silently restyle an existing task.
Read only the relevant view and query components conditionally.
