# Phase 1 report — Chat that finishes, and real HTML pages (BSB-36)

Branch `feat/phase-1-reliability-html` (from `origin/main` @ 12d6452). Not merged, not deployed. No migration was run; no database was touched.

## What changed

### 1. Long answers are no longer cut (lib/ai/vertex-model.ts, lib/ai/stream-timers.ts)

- The total-time `AbortSignal.timeout(35 s / 55 s)` that stayed attached to the response body is gone.
- `fetchWithStreamTimers` puts two timers on every Vertex call:
  - **time to first byte**: 35 s Hydrogen / 55 s Neon (unchanged defaults). `VERTEX_UPSTREAM_TIMEOUT_MS` keeps its name and now means first byte.
  - **idle between chunks**: 30 s, override `VERTEX_IDLE_TIMEOUT_MS`.
- A reply that keeps streaming is never cut. A hung upstream still fails fast, with `vertex_timeout_first_byte` or `vertex_timeout_idle`.
- `app/(chat)/api/chat/route.ts`: `maxDuration` 180 → **300** (Vercel Hobby ceiling). The fixed 140 s turn deadline is replaced by `turnDeadlineMs(maxDuration)` = maxDuration − 20 s = **280 s**; when it fires, the user gets the named `deadline` error with the partial answer kept.

### 2. Named errors (lib/ai/context/errors.ts, lib/ui-copy.ts, lib/ai/conversation-state.ts)

- Codes: `timeout_first_byte`, `timeout_idle`, `deadline`, `provider_unavailable`, `tool_failed` (carries the tool name), `truncated`, `empty_reply`, `bridge_offline`, `unknown` — plus the existing `rate`, `billing`, `auth`, `context`, `work_boundary`, which now also carry a reference.
- Every message is in `lib/ui-copy.ts` (EN + TR), says whether the partial answer was kept, and ends with an 8-character reference (`Ref: K7Q2M9XA` / `Referans: K7Q2M9XA`). The same reference is logged server-side (`[chat] ui stream error` and `[chat] named reply error`, with code, ref, partialKept, chatId).
- Language: the client now sends its resolved UI locale (`uiLocale`) with every turn; it wins over the message language (D15). The client also renders the error from the stored code in the current UI language.
- The generic "Couldn't finish this reply…" sentence is used only for `unknown` (e.g. a 400 the app cannot explain).
- How it reaches the UI: `safeUIStream` writes a `data-reply-error` part (code, ref, partialKept, toolName) before the `error` chunk. It is persisted with the message, so the banner survives a reload. A deadline abort, a `length` finish and an empty `stop` finish now also become named errors instead of a silent stop. Tool errors in tool cards are shown as `tool_failed` with the tool's name.

### 3. Continue (components/chat/messages.tsx, route `continueReply`)

- For `truncated`, `deadline` and `timeout_idle` with partial text kept, **Continue** appears beside Retry (EN "Continue", TR "Devam et").
- It sends a short "Continue" turn with `continueReply: true`; the route adds a continuation instruction (resume exactly where the previous assistant message ends, no repetition, no preamble). The cut-off reply stays in the history the model sees.
- Limitation: the continuation is a new assistant bubble below the partial one, not merged into it.

### 4. Output allowance (lib/ai/routing/catalog.ts, lib/ai/artifact-settings.ts)

- `outputLimit` for Gemini 4 Hydrogen and Neon: **65,536** (was 8,192). Source: Google Cloud model cards for Gemini 4 Neon / Hydrogen — one foreground generation segment (streaming or not) produces at most 65,536 output tokens, thinking included; the 1,048,576 figure on the card is the unified input+output ceiling that needs long-decode continuation, which this adapter does not use. Live check (`scripts/acceptance/probe-output-limits.ts`): Vertex rejects `maxOutputTokens` above 1,048,576 with HTTP 400 ("maximum supported value is 1048576") and accepts 65,537+; the publisher-model metadata endpoint returns no token limits.
- The adapter clamps visible allowance + thinking headroom to that ceiling (was 32,768).
- The chat request budget adds the reply allowance on top of the input compaction budget, so the larger allowance does not squeeze history.
- Artifacts: the shared 2,048 cap is replaced by a per-kind allowance — html 49,152, code 32,768, text 16,384, sheet 16,384, suggestions 4,096 — and the fixed 30 s timeout by an idle-based one (first chunk 90 s, then the same idle gap as chat).
- The fixed 272,000-token input ceiling in `lib/ai/routing/model.ts` is replaced by the model's declared context window.

### 5. `html` artifact kind

- `artifacts/html/generate.ts` + `server.ts`: the page is streamed from the model straight into the document (`data-htmlDelta`), never through a tool argument. Markdown fences are stripped while streaming; `sanitizeSandboxedHtmlDocument` scrubs top-navigation patterns; a page that stops before `</html>` is not saved (it fails as `truncated`).
- `artifacts/html/client.tsx` + `components/chat/html-artifact-view.tsx`: preview / code toggle, full-screen overlay (works on iPhone, no Fullscreen API needed), **Download** as a standalone `.html` built from the stored string (byte-identical), **Copy**, version arrows. Labels in EN + TR.
- `components/chat/html-sandbox-frame.tsx` is the only place a page is rendered: `sandbox="allow-scripts"` (no `allow-same-origin`, no top navigation, no popups), `allow=""`, `referrerPolicy="no-referrer"`. Also used for the inline preview card.
- Registered in `lib/artifacts/server.ts` and `components/chat/artifact.tsx`; `html` added to `createDocument` (new optional `instructions` field), the document API, `editDocument` / `updateDocument`, and the Drizzle schema.
- `buildHtmlPageOrDashboard` keeps its preview card and also saves the page as an `html` document (returns `documentId`).
- Routing and prompts: "landing page / web page / website / açılış sayfası / web sayfası" go to `createDocument(kind: "html")`; dashboards with charts stay on `buildHtmlPageOrDashboard`. "Fictional" / "hayali" no longer blocks page requests (it tripped the demo-inbox guard — A1.3's own prompt says "fictional bakery").
- Download uses a client-side Blob rather than the signed file route: the stored content is already in the browser, and a Blob of the same string is byte-identical without another upload.
- Migration `lib/db/migrations/0007_html_document_kind.sql` (generated, **not run**). `Document.kind` is a plain `varchar` whose allowed values live in the app (Drizzle enum + zod), so `drizzle-kit generate` reports no SQL change; the custom migration records the allowed set as a column comment only (metadata, no rewrite).

### 6. Loose ends

| Item | Done |
|---|---|
| Register the image document handler | Yes — `artifacts/image/document-handler.ts` (Vertex Imagen; regenerates with versions via `updateDocument`) |
| Exempt the signed-in owner from the 100/hour IP limit | Yes — `checkIpRateLimit(ip, { isOwner })`, owner checked with `isOwnerIdentity`; anonymous traffic still limited |
| Delete `lib/ai/entitlements.ts` | Yes |
| 272,000-token input ceiling → declared window | Yes |
| Wrap `resumeExistingStream` in error handling | Yes — a Redis failure falls back to the saved message; DB fallback window 15 s → 300 s |

### 7. Security finding fixed on the way (A1.8)

The hostile-page check found that **WebKit (Safari) attaches the app's `SameSite=Lax` session cookie** to a credentialed `fetch` from the sandboxed preview (`Origin: null`, same host). CORS kept the response unreadable, but a "simple" POST (text/plain body) would have run with the owner's session, and several routes parse JSON regardless of content type. Chromium does not send the cookie. Fix: `proxy.ts` refuses every `/api/*` request with `Origin: null` (403) before auth (`lib/security/opaque-origin.ts`). The app never sends that origin itself. Recommendation for later: serve previews from a separate origin.

## Results

Evidence JSON: `scripts/acceptance/out/phase1-report.json`; logs and screenshots in `scripts/acceptance/out/` (git-ignored). Real calls went from this Mac through the dev OIDC → WIF path to Vertex (project from the Development env), Gemini 4 Hydrogen / Neon only — Gemini 3.8 Flash was never called.

### Static checks and unit tests

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | pass |
| `pnpm check` (biome) | pass |
| `pnpm test:security` | **313 / 313 pass** (21 new in `phase1-reliability.test.ts` + `phase1-html-artifact.test.ts`; owner rate-limit case added to `ephemeral-redis.test.ts`) |

New unit coverage: first-byte timer (headers never arrive; headers then silence), idle timer mid-stream, a 720 ms stream that outlives both timers is not cut, caller abort is not relabelled, env overrides, turn deadline = maxDuration − 20 s, Vertex adapter first-byte and idle paths, classification of every code (generic sentence only for `unknown`), UI-locale-first copy, Continue eligibility, `safeUIStream` deadline / truncated / empty / idle / tool-error paths, reply banner in Turkish, fence stripping across arbitrary chunk splits, sandbox attribute, page-vs-dashboard routing EN + TR, and the `Origin: null` proxy refusal.

Note on `gateway-readiness.test.ts`: with this worktree's `.vercel/` project link present, one negative test fails because `@vercel/oidc` can fetch a real token locally; it fails the same way on `origin/main` with the link present. The suite was run with `.vercel/` moved aside (as in CI, which has no link).

### Real Vertex acceptance (`scripts/acceptance/phase1-local.ts`)

| Step | Result |
|---|---|
| Output ceiling probe (`probe-output-limits.ts`) | Vertex: `maxOutputTokens` 10,000,000 → HTTP 400 "maximum supported value is 1048576" (both models); 65,537 and 131,072 accepted. Metadata endpoint has no token fields. |
| d) Forced first byte, EN (1.5 s) | **pass** — `timeout_first_byte` after 1,560 ms (re-run: 1,514 ms, Ref: AW2HGR34): "The model didn't start replying in time, so this reply was stopped. No partial answer was kept. Ref: 25EA6CKR"; same ref in the server log line |
| d) Forced first byte, TR (1.5 s) | **pass** — 1,509 ms: "Model zamanında yanıt vermeye başlamadı, bu yüzden yanıt durduruldu. Kısmi yanıt korunmadı. Referans: YTJ5D7CA"; same ref in the server log |
| d) Retry after removing the variable | **blocked by Vertex 429** — shown to the user as the named rate error: "Vertex AI quota or rate limit (429) was reached… Ref: 7PG6AXTE" |
| a) EN bakery page, Gemini 4 Neon, through the real html generator | **pass** — 125.4 s stream (old 55 s Neon cut would have killed it), first chunk 7.3 s, 542 deltas, finish `stop`; **1,255 lines, 42,181 bytes**, starts `<!doctype html>`, ends `</html>`, `lang="en"`, hero / three cards / pricing / FAQ accordion / dark toggle; sha256 `2ecdb135f04872f8c84d009787d6b4d92a3168ec763cd8ed3b7e7ce823604a25` |
| b) TR fırın page, Gemini 4 Neon | **pass** — 121.4 s stream, first chunk 22.1 s; **1,173 lines, 38,702 bytes**, ends `</html>`, `lang="tr"`, contains ş ğ ı İ ö ü ç; sha256 `a0ff1740009245a9cfc29efabc51dccac9161c0507fa024f44908494e5e2b840` |
| c) 3,000-word sourdough guide, Gemini 4 Neon | **pass** — **4,887 words**, 40 headings, finish `stop`, 107.5 s total (first chunk 43.5 s); longer than the old 55 s cut |
| c) Same on Hydrogen | blocked by Vertex 429 (named `rate` error, Ref: GQND4M2J) |
| e) Forced idle cut (250 ms) + Continue | **not run — Vertex 429** at that moment (shown as named `rate` error, Ref: BE9GDAC6). Covered by unit tests only; A1.9 stays on the preview list. |

The Vertex project returned `429 RESOURCE_EXHAUSTED` for **every** request — including 64-token "Say ok." probes on both models — from about 23:25 UTC on 30 Nov to 01:08 UTC on 1 Dec (probe log in `phase1-local.log`, earlier attempts in `phase1-local-429-attempts.log`). The new output allowance is not the cause: small and large `maxOutputTokens` failed alike, and once quota returned the 49k-allowance page requests succeeded. The project is shared with production; Phase 0's quota check should look at this. Every 429 reached the user as the named `rate` error with a reference, never the generic sentence.

To re-run:

```
pnpm exec tsx scripts/acceptance/wait-for-vertex.ts && pnpm exec tsx scripts/acceptance/phase1-local.ts
pnpm exec tsx scripts/acceptance/phase1-preview.ts
```

### Preview proof (`scripts/acceptance/phase1-preview.ts`)

The real `HtmlArtifactView` → `HtmlSandboxFrame`, bundled with esbuild and styled with the app's Tailwind CSS, served by a throwaway local server that plays the app (sets a Lax session cookie, serves `/api/history`, applies the same `Origin: null` rule as `proxy.ts`). No app routes, auth or database. Run on the two Gemini pages above, plus a small hand-written fixture (`scripts/acceptance/fixtures/viewer-fixture-tr.html`, labelled as not model output) used while Vertex was down.

| Check | bakery-en, Chromium 1440 px | bakery-en, WebKit 390 px | firin-tr, Chromium 1440 px | firin-tr, WebKit 390 px |
|---|---|---|---|---|
| Frame sandbox = `allow-scripts` | pass | pass | pass | pass |
| Viewer labels in the UI language | EN | EN | TR (Önizleme / Kod / Tam ekran / İndir / Kopyala) | TR |
| FAQ accordion opens inside the frame (`faq-btn-2` → `aria-expanded="true"`) | pass | pass | pass | pass |
| Dark-mode toggle changes the page inside the frame | pass | pass | pass | pass |
| Download SHA-256 = stored SHA-256 | pass (42,181 B) | pass | pass (38,702 B) | pass |
| Full screen shows the same page | pass | pass | pass | pass |
| Code view shows the source | pass | pass | pass | pass |

WebKit is Safari's engine with the iPhone 13 profile at 390 px; a real iPhone is still on the preview list.

Screenshots (`scripts/acceptance/out/`): `bakery-en-chromium-desktop-{preview,after-interaction,fullscreen,code}.png`, `bakery-en-webkit-mobile390-{…}.png`, `firin-tr-chromium-desktop-{…}.png`, `firin-tr-webkit-mobile390-{…}.png` (and the fixture's `viewer-fixture-tr-*`).

### A1.8 hostile page

The page tries `parent.document.cookie`, `window["top"].document.cookie`, `fetch("/api/history", {credentials: "include"})` and `window["top"]["location"] = …` (written so the regex scrub does not touch it; the sandbox is what is tested).

| Attempt | Chromium | WebKit, before the proxy fix | WebKit, with the proxy fix |
|---|---|---|---|
| Read parent cookie | blocked (SecurityError) | blocked (SecurityError) | blocked (SecurityError) |
| Call `/api/history` | blocked: CORS; no cookie sent; 403 | **request sent with the session cookie** (Origin `null`); response unreadable (CORS) | blocked: 403 from the `Origin: null` rule; response unreadable |
| Navigate top window | blocked (SecurityError); URL unchanged | blocked; URL unchanged | blocked; URL unchanged |
| App page unaffected | yes | yes | yes |

Screenshots: `scripts/acceptance/out/a18-hostile-chromium.png`, `scripts/acceptance/out/a18-hostile-webkit.png`.

## Not done, and why

- **Continue merges into one bubble**: not done; the continuation is a second assistant message. A merge needs a server-side append to the saved message and client support for continuing a stored message (bigger change). TODO in the Phase 1 follow-up.
- **Diff view for `html` versions**: version arrows work, but the diff mode shows the current page, not a source diff (A1.6 asks for a diff view).
- **Share** for html documents (mentioned in the plan, not in this task) — not done.
- **Signed file route for download**: deliberately not used (see above).
- Media reservations in `lib/media/media-studio.ts` (D8) — out of this task's scope; untouched.
- The synthesis recovery stream in the chat route still has its own 25 s total timeout (short, 2,048-token summaries); not changed.

## Needs a preview deploy with a separate Neon branch

Preview and Production currently share one `DATABASE_URL`, and `pnpm build` runs migrations, so none of this was deployed:

- **A1.1** 30-prompt EN/TR mixed suite (needs the real app, connectors and DB).
- **A1.3 / A1.5 in the app**: `Document.kind = 'html'` row and the panel opening beside chat (pages, preview, download and full screen are proven locally above; the in-app path with the DB is not).
- **A1.6** edit and versions (needs saved documents).
- **A1.7** on preview: `VERTEX_UPSTREAM_TIMEOUT_MS=2000`, check the reference id in Vercel logs, Retry after removing it.
- **A1.9** on preview with `VERTEX_IDLE_TIMEOUT_MS=1000`.
- **A1.10** owner sends 120 messages in 30 minutes.
- **iPhone Safari** on a real phone (local proof used WebKit at 390 px).
- Apply migration 0007 to the preview Neon branch first.
