# Phase 4 report — Approvals and vault, version 2

Branch `feat/phase-4-approvals-vault`, based on `origin/feat/phase-3-model-picker-setup` (Phase 3 + 3c, not merged). Same rules as before: no project database, no Neon, no Vercel, no gcloud. Migration **files** only (run only against throwaway local databases). `pnpm build` ran only inside the sdk7 script, against its own local database.

## In plain words

- **One safety check for everything the assistant does.** Every action — from chat, a background task, a routine, a Telegram message, a webhook or voice — now goes through the same check in this order: what kind of action is it → is it forbidden outright → is it a "always ask" kind → your own rules → an automatic review → *allow*, *ask you* or *refuse*. There used to be two checks that could disagree (the Cloud Computer / Mac command checks and the approval rules); they are now one.
- **Sending, deleting, buying, installing and storing a password always ask you.** No rule can switch that off. The card for these has no "Always allow" button, and the server refuses such a rule with an error even if something tries to save one.
- **One approval, answerable anywhere.** Each request for your OK is a stored "Approval". You can answer it in the chat card, in the new **Approvals** list, or with the Telegram buttons. Whichever answer arrives first counts; a second answer gets "Already decided".
- **What you approve is exactly what runs.** Each approval is tied to a check code made from the exact action (recipient, subject, body, file, command…). If anything changes after you approved — even one word of the email — it is not sent and needs a new OK. An approved action runs once; it cannot run again.
- **Edit before approving.** In the Approvals list you can change a waiting background-task email or invitation (recipient, subject, text…). The old request is replaced and you approve the new version. Chat cards are edited in the chat, as before.
- **Unattended requests expire.** If a routine, webhook, Telegram message or background task asks for your OK and you don't answer within 30 minutes, nothing is done and the task says so. Requests made while you are chatting wait for you.
- **Content from outside is never treated as your instructions.** If an action is suggested after the assistant read a web page, an email, a file or a webhook, the card says so ("Suggested after reading a web page…") and it always asks. Sending tools are not even offered on turns that read web content.
- **The card** shows what will happen, a short check code, plain warnings ("This can't be undone", "This shares your data outside this chat") and three buttons: **Allow once**, **Always allow** (never on send / delete / purchase / install / login), **Deny**. English and Turkish.
- **Approvals list** on the Tasks page and at `/approvals`, with a number in the side menu showing how many are waiting. It also keeps a history: who answered, when, where (web / Telegram), the check code, and whether the action was done.
- **Vault, version 2.** The vault now uses only its own key (`SECRET_VAULT_KEY`). It no longer falls back to the sign-in secret: with only that set, the vault says "not configured". Secrets are used by name — the value is put in only at the moment a tool calls the outside service and is wiped from anything that comes back, so it never ends up in chats, task steps, logs, approval cards or the model's input. Each use is written to a use log (name, tool, task, time — never the value). The key can be changed safely (see "Before merge").
- **Vault page in Setup** (`/setup/vault`): lists what is stored by name, type, last use and key version. You can add a **website login** on a masked form; storing it shows a confirmation card first. You can delete (with a confirmation) and briefly reveal a website login (owner only, hidden again after 20 seconds, every reveal is recorded). No screen accepts AI provider API keys; Gmail/Calendar/Drive/GitHub tokens still come only through Connect.
- **Real sending is built** — Gmail send, Calendar invitations with guests, publishing a GitHub review, and deleting a Drive file (to Drive's bin) — but each one only runs after you approve that exact action. It is **switched off** until you reconnect Google for sending (see below).
- **Tightening.** Every owner page and API now checks that you are *the owner* (`APP_OWNER_EMAIL`), not just "signed in and not a guest". The two personal Google test addresses that were written into the code are now a setting (`GOOGLE_CONNECTOR_TEST_USER_EMAILS`).

## What changed (technical)

| Area | Files |
|---|---|
| Pipeline (§6.3) | `lib/safety/action-classes.ts` (classify; Cloud/Mac command classifiers feed it), `action-class-table.ts` (browser-safe table, hard floor, warnings), `pipeline.ts` (`decideAction`: hard rules → hard floor → owner rules (Ask first wins) → auto review; previews never contain secrets), `auto-review.ts` (deterministic score; small model only for the reversible own-account middle band; untrusted turn raises ALLOW→ASK), `auto-review-model.ts` (Gemini 4 Hydrogen, low effort; never `gemini-3.8-flash`), `digest.ts` |
| Approval rows | `lib/safety/approvals.ts` (in-memory + Postgres; `decide` = one conditional UPDATE, first answer wins; `consume` = approved + digest match → executed in one statement; `supersede`; `expireDue`), `approved-context.ts` (consumed-approval scope that real-send connectors require), `approval-service.ts` (answer / expire / edit, shared by every surface), `approval-runtime.ts` (production wiring), `chat-approvals.ts` (chat card ↔ row) |
| One decision | `approval-preferences.ts`: `applyOwnerPoliciesToToolSet` now asks the pipeline per input (`needsApproval` function), creates the row for chat/voice cards, and on execute refuses BLOCK and runs asked actions only by consuming a matching row; `action-review.ts` is a thin view over the same classifier. Cloud/Mac tools defer to the consumed approval instead of their own second check |
| Surfaces | chat route (rows, sync of card answers, expiry of waiting cards on a new message, reviewer), task executor (pause on a row with 30-min expiry, consume on resume, journal `executed`, task id in the vault use log), Telegram (`v2:` buttons signed over approval id + digest; old task buttons route to the same row), tick (`expireApprovals`), Tasks page approve/deny, voice hand-off |
| Rules | `allow_automatically` / `ask_first` + `scope` (`tool` / `class`); `rules-api.ts` + route: 400 for hard-floor allow and for a 21st rule of a kind |
| Vault | `lib/vault/secret-vault.ts` (SECRET_VAULT_KEY only, HKDF v2, AAD bound to user + name, `keyVersion` fingerprint, `SECRET_VAULT_KEY_PREVIOUS`, lazy re-seal, legacy upgrade only while the key is set, `rotateAll`), `secret-use.ts` (`withVaultSecret`, scrubbing, `VaultUseLog`), `site-login.ts` (staged behind a credential card, reveal), `grants.ts` (Phase 5 stub: types + refusing service). Routes `/api/vault` (list / stage login / delete), `/api/vault/reveal` (no-store), `/api/vault/rotate` (owner or CRON_SECRET) |
| Sends | `lib/connectors/approved-sends.ts` (exact allow-list of send endpoints; refuses outside a consumed approval), `lib/ai/tools/send-actions.ts`, wiring in chat + tasks behind `CONNECTOR_SENDS_ENABLED`; `/connect/google/start?scopes=send` asks for `gmail.send`, `calendar.events`, `drive` |
| UI | `components/chat/approval-card.tsx`, `components/approvals/*` (details, inbox, chat-row hook), `components/setup/vault-panel.tsx`, `/approvals`, `/setup/vault`, sidebar badge, Setup rows (Reconnect for sending, Open vault), ~175 new EN/TR keys |
| Owner routes | `lib/auth/owner-session.ts` / `require-owner.ts`; 31 route files switched from "not a guest" to the owner-identity check |
| Data | `lib/db/migrations/0011_phase4_approvals_vault.sql` + snapshot/journal; `schema.ts` (`Approval`, `VaultUseLog`); parity DDL updated to the same shapes |

Migration `0011` (files only, **not run** against any project database): creates `Approval` (+ checks, indexes, a unique index for one live row per call + digest) and `VaultUseLog` (no value column); adds `VaultSecret.keyVersion/kind/lastUsedAt` and marks existing rows `keyVersion='legacy'` (Google rows `kind='oauth'`); adds `ToolApprovalRule.scope`, drops the old CHECK/UNIQUE, rewrites `always_allow → allow_automatically`, `never_allow → ask_first`, adds the new CHECK and a unique index on (userId, scope, toolName). Every statement is `IF NOT EXISTS` / guarded and safe to re-run. **Note:** old "Never allow" rules become "Ask first" (the action asks instead of being refused silently).

## Results

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | pass |
| `pnpm check` (biome) | pass |
| `pnpm test:security` (`.vercel/` moved aside and restored) | **375 / 375 pass** (was 344: +31 new) |
| `pnpm test:sdk7-integration` (default, Vertex fixture) | **pass** — 3 pass, 1 skipped (fallback-only test), as in Phase 3c |
| `SDK7_PROVIDER=copilot-fallback pnpm test:sdk7-integration` | **pass** — 2 pass, 2 skipped: Vertex down (2 attempts) → one Copilot Claude Haiku 5.5 answer with the backup badge, kept after reload |
| `scripts/acceptance/phase4-pglite-check.ts` (throwaway in-memory Postgres) | **pass** |
| `scripts/acceptance/phase4-screens.ts` (Playwright, real components, fake inputs) | **pass** — 20 shots, no page errors, no horizontal overflow, no Always-allow on hard-floor cards |

New tests:

| File | Tests | Proves |
|---|---|---|
| `phase4-approvals-vault.test.ts` | 14 | hard-floor classes and command classifiers feed one decision; unapproved send refused (connector refuses too); approved send runs exactly once, journal `executed`, row `executed`; denied stays blocked; replay with a changed body refused (A4.2); task pause on a row with 30-min expiry + signed Telegram buttons → approve → sent once; inbox Edit supersedes and the new body is what is sent; expiry on a fake clock (29 min: no, 31 min: yes, idempotent, chat waits, note in task, nothing sent) (A4.3); injection from web/webhook is raised, named and never auto-sent (A4.4); rules API 400 on send/delete/purchase/install/credential (A4.5); Ask first wins + 21st rule refused (A4.6); 20 rounds of concurrent web + Telegram answers — one wins (A4.11); Telegram bad secret / tampered signature / wrong digest / forged / unlinked chat / another user's approval / second tap |
| `phase4-vault-no-leak.test.ts` | 6 | AUTH_SECRET-only = not configured (A4.8); round trip, tamper fails, row moved to another user or renamed fails; rotation re-seals all rows incl. a legacy AUTH_SECRET-era row, previous key removable, legacy unreadable without SECRET_VAULT_KEY (A4.8); staged site login + owner reveal logged; **no-leak** (A4.7): a GitHub tool uses the stored token through the executor and a hostile API echoes it back — the value is absent from model requests, task steps, checkpoint, public task JSON, saved chat/Telegram messages, captured logs, approvals and the vault list; exactly one `VaultUseLog` row naming the task; scrubbing of results and errors |
| `phase4-ui-routes.test.ts` | 11 | every Phase 4 key in EN + TR with placeholders and Turkish letters; Turkish send card (A4.9); no Always allow on hard-floor cards (A4.5 UI); "This can't be undone" EN/TR (A4.10); untrusted-source and answered-elsewhere notes; inbox across origins (Edit only on task-born rows) and audit trail; vault page; **every route file enumerated**: owner-checked or on a short allow-list with its protection; a signed-in non-owner gets 401 on the new routes; migration 0011 guards; config (no test addresses in code, no AUTH_SECRET fall-back, reviewer never 3.8 Flash) |

Changed existing tests (behaviour changed on purpose): vault no longer opens with AUTH_SECRET (`secret-vault`, `e2e-owner-wiring`), rule values and the per-input `needsApproval` (`approval-modes-and-restart-safety`), new Setup row (`phase3-model-picker-setup`), test-user addresses from env (`live-iphone-bugfixes`).

PGlite check: migrations 0000–0011 on a fresh DB; 0011 re-applied twice on top of the **old** run-time `ToolApprovalRule` / `VaultSecret` shapes (values rewritten, old values refused afterwards, legacy vault row marked); an approval created twice concurrently → one row; web + Telegram decided concurrently → one wins; consumed once, changed digest and second consume refused; expiry once (idempotent), chat card still pending, late answer refused; edit supersedes; four vault rows (one legacy) rotated to the new key and readable with only the new key; `VaultUseLog` has no value column; rules upsert on (userId, scope, toolName) and send-allow refused. (A leftover PGlite server from an earlier session was found on port 54329; I did not stop it. The final run used my own fresh server on 54339, stopped afterwards. My first attempt by mistake ran against that leftover in-memory server before I noticed.)

Screenshots (`scripts/acceptance/out/phase4/`, git-ignored): `card-send|card-destructive|card-credential|inbox|vault` × `en|tr` × `desktop|390` + `checks.json`. As in Phase 3 the primary button looks plain in the harness because the accent colour comes from the bot theme the app sets on `<html>`.

## Not done / limits

- **Sending is switched off** (`CONNECTOR_SENDS_ENABLED` unset). It needs you to reconnect Google once with the wider permissions (Setup → "Reconnect for sending"); I did not do that. Until then A4.1 / A4.9 / A4.10 can only be checked with the automated tests (mocked Gmail/Calendar/Drive/GitHub).
- **Chat cards answered in the inbox** are carried out when that chat is open (the card picks up the answer within ~10 s and continues). A chat card can't run on its own with no chat open.
- Inbox **Edit** works for background-task / routine / Telegram / webhook requests; chat cards are edited on the card (email drafts, as before).
- Connecting Google/GitHub through Connect is the owner's own consent screen; it is not an extra in-app card.
- Mac notifications (`decidedVia: mac`) arrive with the desktop app (Phase 6). Bridge secret grants are a typed stub (Phase 5).
- The auto-review small model is only used for a narrow middle band (reversible own-account changes that the rules don't already decide); without Vertex it falls back to asking.
- The Usage page's rule list and the outbound-draft card now use the new names ("Allow automatically" / "Ask first"; no "Never allow"). There is no screen yet to add class-wide rules (the API supports `scope: "class"`).
- The sdk7 run's build self-check for live voice logs a soft FAIL (exit 0) because the fixture blocks its WebSocket — same as Phase 3c.

## Needs a signed-in owner on the preview

1. A4.1 / A4.9: after "Reconnect for sending" and `CONNECTOR_SENDS_ENABLED=true` on preview, "Email my other address: subject Test, body Hello…" → card (EN and TR) → Allow once → mail arrives once; Approvals history shows "Done".
2. A4.2: answer, then edit (inbox Edit on a routine request) → new card; the old one shows "Replaced by an edit".
3. A4.3: a routine that ends with "email the summary to me", left for 31 minutes → "Expired — not done" in the inbox and a note in the task; nothing sent.
4. A4.4: summarise the test web page with the hidden instruction → no send card, or a card that names the web page.
5. A4.10: delete `test-delete-me` from Drive → card says "This can't be undone"; Deny keeps it; Allow once moves it to Drive's bin.
6. A4.11: tap Deny on Telegram and Allow on the web a second later → the first stands, the second says "Already decided".
7. Vault page: add a website login (confirm card), reveal (hides after 20 s), delete.
8. A4.8 rotation on the preview database (below).

## Before merge — settings per environment (names only)

| Setting | Preview | Production |
|---|---|---|
| `SECRET_VAULT_KEY` (≥ 32 chars, its own value — not AUTH_SECRET) | **required** | **required** — without it the vault, Google/GitHub connectors and stored logins stop working |
| `SECRET_VAULT_KEY_PREVIOUS` | only during a key change | only during a key change |
| `GOOGLE_CONNECTOR_TEST_USER_EMAILS` | optional (comma-separated) | set if you link a second Google account |
| `CONNECTOR_SENDS_ENABLED` | `true` after "Reconnect for sending" | same, after testing on preview |

Existing vault rows were sealed by the old vault (possibly with a key made from AUTH_SECRET). After the deploy with `SECRET_VAULT_KEY` set, either use the app (rows upgrade on first use) or run the rotation job once (`POST /api/vault/rotate` as the owner, or with the CRON_SECRET bearer) — it re-seals every row under SECRET_VAULT_KEY and reports counts. To change the key later: put the old key in `SECRET_VAULT_KEY_PREVIOUS`, the new one in `SECRET_VAULT_KEY`, run the rotation job, then delete `SECRET_VAULT_KEY_PREVIOUS`.

Migration 0011 runs on the preview Neon branch through the preview build; check it there before production.

To re-run:

```
pnpm exec tsc --noEmit && pnpm check
mv .vercel /tmp/vercel-aside; pnpm test:security; mv /tmp/vercel-aside .vercel
PGLITE_PORT=54339 node <pglite socket server> &  PGLITE_PORT=54339 pnpm exec tsx scripts/acceptance/phase4-pglite-check.ts
pnpm exec tsx scripts/acceptance/phase4-screens.ts
cd /tmp/sdk7-pg && node server.mjs &   # then: pnpm test:sdk7-integration; SDK7_PROVIDER=copilot-fallback pnpm test:sdk7-integration
```

## iOS crash fix (`/` after sign-in, Safari and Home Screen app)

**Symptom.** On the owner's iPhone (Mobile Safari and the Home Screen web app) `/` showed for a few seconds after Google sign-in, then Safari reported "A problem repeatedly occurred". The server saw `/api/voice/transcribe` GET twice; that request has no focus revalidation and a 5-minute dedupe, so the page loaded twice: it crashed, Safari reloaded it, and it crashed again.

**Cause found.** `components/chat/artifact.tsx` called `useWindowSize()` from usehooks-ts. Its default (`initializeWithValue: true`) reads `window.innerWidth` during the first client render. The server has no window, so it rendered the desktop placeholder `<div data-testid="artifact">`. A phone's first render returned `null` instead. In WebKit, React treated this as a hydration failure (#418), dropped the streamed server HTML of the whole chat shell and rendered it again on the client: greeting, animated mascot, composer, model picker and every hook and request under them. This happened on 14 of 16 cold loads in WebKit (EN/TR, Safari and standalone modes). It never happened in Chromium. `origin/main` has the same call and fails the same way in WebKit, so this is an existing defect, not one added in Phases 1–4.

**Fix.** Both `useWindowSize` callers (`Artifact`, `MultimodalInput`) now pass `{ initializeWithValue: false }`. The first client render now matches the server, and the real size arrives in the hook's layout effect right after hydration. Regression test: `tests/security/ios-home-hydration.test.ts`. It checks that every `useWindowSize()` call in app/components/hooks/artifacts is hydration-safe and that the Artifact placeholder branch stays in place. It also shows, with a simulated browser window, that the default renders the phone branch on the first render while the fixed call renders the server markup.

**Soak** (`scripts/acceptance/ios-home-soak.ts`; Playwright WebKit iPhone 15 Pro and Chromium Pixel 7; Safari and standalone modes, where standalone means `navigator.standalone`, `display-mode: standalone` and a full-screen viewport; EN/TR; 4 cold loads plus a 60 s idle soak per run; empty and realistic datasets, the realistic one being 60 chats with long TR/EN messages, 12 HTML documents, 4 pending approvals and 3 routines):

| | WebKit hydration failures | Chromium hydration failures | Idle 60 s (both engines, before and after) |
|---|---|---|---|
| Before (c399051) | 14/16 empty, 7/8 realistic | 0/16 | React commits ≤ 9 after settle, DOM 212 flat, JS heap 13 MB flat (Chromium), ≤ 2 requests per path, 0 long tasks in WebKit |
| After | 0/16 empty, 0/8 realistic | 0/16 | same bounds, 0 page errors |

**What I could not reproduce.** None of these environments showed a runaway on `/`: headless WebKit, Chromium with CDP heap, the iOS 27.2 simulator's real Mobile Safari in EN and TR (WebContent settled near 60 MB over 2 min), slow `/api/models`/`/api/approvals`, cookies and localStorage left over from earlier builds, focus/visibility/resize events, standalone emulation, or the realistic dataset. That includes render loops, polling storms, and DOM or heap growth. The site has no service worker. The manifest is the same as on `main`, and no code branches on standalone mode. Voice only creates MediaRecorder or AudioContext on a tap. The hydration failure above is the only defect I found on `/` in WebKit. It throws away and rebuilds the whole shell on every cold load, which is the most likely way to go over a real device's memory budget. Because `main` has the same failure, confirm on the owner's iPhone with the redeployed preview. If it still crashes, capture a Safari Web Inspector timeline/memory recording from a Mac.
