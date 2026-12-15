# Per-slide design proposal

What a proposal must contain when there is no [draft](draft.md): a redesign, or
a deck built with another method. Ask and wait as the
[walkthrough](design-walkthrough.md) says.

Draft every slide from its own content. For each slide give its number/title,
takeaway, audience question, approximate visible copy and density, body construction,
specific diagram/icon/image proposal and any important caveat. Explain what the
visual shows and what it makes easier to understand. “Three boxes,” “modern diagram”
or “engaging image” is not a useful proposal. Keep the selected theme across slides.

Describe the visual direction too: what dominates, which regions/paths use which
color roles, and where labels sit. A proposed diagram is reviewable when the user
can picture its scale and emphasis, not merely count its nodes. State the deck's
focal color, neutral and what each other color stands for once, at the start;
the user is approving those as well as the slides.

Compare with the strongest feasible alternative for the same content. Rejecting
fabricated metrics, unrelated stock images or fake customer logos does not establish
that columns are better than a supported native construction or approved icons.
Consider a concrete asset candidate before choosing no asset, and say in the
proposal what it is and why it was chosen or left out. There is no asset quota.
Use the manifest's asset ID as a candidate's `assetId`. Record icons with `assets icon
ICON_ID --project DIR --id ASSET_ID --brand brand-contract.json`. Before building, run `assets check
--project DIR --design-project DIR` and resolve what it reports. For an icon, search
the brand icon library and give the icon's ID as `ref` with `refType: "library-id"`,
so the approved icon is exact. Propose with `--brand brand-contract.json` to have
each ID checked.

Example: “Persistence versus availability: left, a native disk/recovery sequence;
right, a primary/replica serving relationship. Short labels, optional approved disk
and database icons, and a visible ‘replicas do not replace backups’ caveat. Longer
explanation in notes if the delivery format supports it.”
