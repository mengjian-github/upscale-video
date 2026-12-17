# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
- 2026-12-17 · worker.mjs inlines backend/api.mjs (the backend smoke runs worker.mjs as a string script that cannot resolve static imports): every backend change must be made in BOTH files identically, never only one. — why: The OAuth redirect fix had to be applied twice; the synthetic suite runs handleApi from each file separately to catch drift. (from run_9e1df850-27b)

## Product decisions
- 2026-12-17 · Google sign-in is production-only by design: GOOGLE_CLIENT_ID/SECRET live only on the production Worker (upscale-video); the preview Worker must stay without Google secrets (loginReady gate keeps sign_in_ready:false ther — why: Owner task 2026-12-17: applied both secrets via wrangler secret bulk stdin to production only; verified production start redirects to accounts.google.com with the site's own client and https://upscalevideo.org/api/auth/google/callback while preview answers 409 (from run_03ca1325-180)

## Open issues
- 2026-12-16 · QA keeps finding: real-use-run:local-upscaler: the tool showed its error state 0.2 s after the start with sintel-trailer-1080p.mp4 (14.6 MB, 52.2 s) ("That file is not a video file this browser can decode. Pick an MP4 or — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_7720c606-03c-infra-qa)

## Lessons
- 2026-12-17 · VideoUpscaler decode probes must stay gated by the per-selection load token, current src and non-null video.error, and the old load must be detached/aborted before its blob URL is revoked; never reintroduce ungated onerr — why: QA's flaky 0.1 s errNotVideo on the valid 14.6 MB sintel file was a stale error event from a revoked blob URL / superseded pick rejecting the new probe; the token+src+error gating fixed it (verified WebKit+Chromium load, preview, playable export, invalid-file  (from run_54c1d57e-774)
- 2026-12-17 · Cloudflare bot_management PUT rejects the read-only using_latest_model field (400, detail in messages not errors): drop it from the read object before writing back; and this grant's GET on the zone's http_request_firewal — why: Domain-prep run 2026-12: PUT 400 until using_latest_model dropped, then 200 with all ai_* disabled; ruleset GET 403 "request is not authorized" — task says touch no rule when that read fails. (from run_494a9aff-dab)
- 2026-12-17 · workerd fetch rejects redirect:'error' at Request construction (TypeError before sending); server-side OAuth fetches must use redirect:'manual' and throw on any 3xx before reading the body — never redirect:'follow' (an e — why: Production Google callback returned login=failed because redirect:'error' threw in workerd; fixed and proven with a workerd-emulating fixture (324 assertions, 307 rejected at all three stages, trap hits 0). (from run_9e1df850-27b)
- 2026-12-16 · The post-launch taste-shadow/taste-hairline findings (uv-bench & choosebtn shadows, header/section divider lines) were already removed in commit 4b8e5c7; a later platform re-check re-reported them against a stale deploym — why: Playwright audit of all 9 routes on the live preview (same CSS chunks as production upscalevideo.org) found 0 resting box-shadows and no divider hairlines outside tables/form fields; the reported values match only the pre-4b8e5c7 globals.css. (from run_d8fec8e5-bb8)
- 2026-12-16 · WebKit intermittently fails blob-URL loads of large local video files (MediaError 4, no events); loadFile in VideoUpscaler.tsx retries up to 3× with a fresh object URL before showing "not a video" — never remove that ret — why: Isolated WebKit trials: 1 of 12 blob loads of the 14.6MB Sintel trailer failed with code 4 and zero events while HTTP and fresh URLs always worked; it blocked 2 QA rounds until the retry landed (6/6 end-to-end WebKit runs then passed). (from run_91eb4d9d-9c7)
- 2026-12-16 · The home tool's sharpening slider is a bare input#uv-sharp[type=range] with no class; style it with a shared input[type="range"] rule, not .ss-field. Tool defaults verified in VideoUpscaler.tsx: size 1080p, sharpen 40, e — why: A .ss-field range selector matched nothing (dead rule); the new home reading sections describe these defaults and must stay accurate. (from run_5c173d36-387)
- 2026-12-16 · In app/globals.css the home page's .uv-content must come after .uv-section and use padding-inline only: .uv-section's `padding: 56px 0` shorthand otherwise wipes the content's inline padding and the h1 sits ~60px left of — why: Measured at 390px: h1 left 36 vs section h2 left 96 before the fix; both 36 after reordering and switching to padding-inline. (from run_5c173d36-387)
