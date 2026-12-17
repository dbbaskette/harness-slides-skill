# Task usage

Use the content project and task ID from guidance throughout, even when a
build has a different directory. The lead marks each stage before work.

```sh
node scripts/harness-slides.mjs usage stage --project DIR --task ID --stage analysis
node scripts/harness-slides.mjs usage report --project DIR --task ID --slides 8
```

Repeat the first command as work moves through `analysis`, `design`, `assets`,
`build`, `review`, `corrections` and `delivery`. Skip unused steps. Mark each
review pass. Pass `--task ID` to `images generate` in the same project for
Gemini API counts. Run `report` before waiting for approval and at delivery
using the real slide count (omit if unknown). It pauses tracking. Resume
with the next stage and the same ID. Tracking errors never justify retrying
generation or blocking delivery.

Include a compact stage breakdown, observed total, cache reads/writes
(already in input), elapsed time, tokens per slide and review passes in the
handoff, outside the deck. Name gaps. Missing counts are unknown. Provider
totals can include extra reasoning or tool tokens. Never estimate billing.

## Coverage and privacy

The helper reads only new local JSONL bytes for the active Claude Code or
Codex session between checkpoints. Keep unrelated work outside these windows.
Set `HARNESS_SLIDES_USAGE=off` to disable session reads. The local
`.harness-slides/usage/ID/usage.json` stores counts, timings, hashed identifiers
and offsets. No prompts, answers or credentials are saved. Keep it private.
An observed total covers logged requests only. Setup, the final reply, delayed
events, unavailable logs, web image generation and separate agents can escape
measurement. Call out any unmeasured work even when coverage says observed.

For separate workers or hosts with request counters, import an array of
**additional** per-request deltas via `usage record --project DIR --task ID
--stage build --file events.json`. Use stable request IDs, distinct IDs for
retries, and one source per request. Never add cumulative totals. Example

```json
[{"provider":"other","id":"worker-1-step-1","input":120,"cacheRead":40,"cacheWrite":0,"output":20,"total":140}]
```

Providers are `claude`, `codex`, `gemini` or `other`. Include cache reads and
writes in input. Use the Claude message ID to deduplicate Claude events.
Workers supply counters only. Only the lead switches stages.
