# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
_(none yet)_

## Lessons
- 2026-12-16 · The home tool's sharpening slider is a bare input#uv-sharp[type=range] with no class; style it with a shared input[type="range"] rule, not .ss-field. Tool defaults verified in VideoUpscaler.tsx: size 1080p, sharpen 40, e — why: A .ss-field range selector matched nothing (dead rule); the new home reading sections describe these defaults and must stay accurate. (from run_5c173d36-387)
- 2026-12-16 · In app/globals.css the home page's .uv-content must come after .uv-section and use padding-inline only: .uv-section's `padding: 56px 0` shorthand otherwise wipes the content's inline padding and the h1 sits ~60px left of — why: Measured at 390px: h1 left 36 vs section h2 left 96 before the fix; both 36 after reordering and switching to padding-inline. (from run_5c173d36-387)
