# Phase 2 report — Real background work (BSB-37), first slice

Branch `feat/phase-2-background-work` (from `origin/feat/phase-1-reliability-html`). Not merged, not deployed. No migration was run against any project database, no `pnpm build`, no `vercel deploy`, no `gcloud run deploy`, no Scheduler job or Cloud Tasks queue created.

> **Update — Phase 2b** (section at the end): results back to chat + Telegram (A2.6), Telegram conversations, the last fake successes, the jsonb string-scalar fix, and the media / voice model swap are now done on this branch.

Scope done: items **1** (executor), **2** (run endpoint), **3** (delegateTask wired, canned success removed, honest "not yet"), **4** (claim, tick, webhooks), **5** (`ops/cloudrun/` written, not run), **6** (Tasks page), **8** (child tasks). Not done: **5-results-back** (posting finished tasks into chat / Telegram), **6-Telegram conversation**, **9** (full fold of the raw SQL schema into Drizzle — only `BackgroundTask` was folded).

## What changed

### 1. Durable executor — `lib/tasks/executor.ts`

- One call = one **slice**: take the lease, then loop: **model step → save checkpoint → run each requested tool through the execution journal → save checkpoint**, until the model answers without tool calls (`succeeded`), a tool needs approval (`awaiting_approval`), the owner cancels (`cancelled`), it fails (`failed`), or the deadline is near (lease released, next slice enqueued).
- **Tool set** (`lib/tasks/task-tools.ts`): the same shared registry as chat and voice (`buildCoreSharedTools`), wrapped with the same owner approval policies (`applyOwnerPoliciesToToolSet`), plus `searchWeb` (Vertex grounding / Firecrawl via `runServerWebSearch`) and, for top-level tasks, `delegateSubtask`. Not included yet: document tools (need the chat UI stream) and nested `delegateTask`.
- **Leases** (`leaseUntil`, `leaseOwner`, `attempts`): `acquireLease` is a single-statement compare-and-set; every later write (`saveProgress`, `finishLeased`, `releaseLease`) is guarded by `leaseOwner` and `status = 'running'`. A slice that lost its lease — or whose task was cancelled — can no longer change the row.
- **No repeated side effects**: the model's tool calls are checkpointed *before* any runs. Every call goes through the existing `ToolExecutionJournal`, keyed by (task id, tool call id). A call that was in flight when the process died is marked `interrupted` and never re-run; a completed one is never repeated. This covers every tool in tasks, not only the chat's guarded set. The chat's "one memory save per turn" dedupe is off for tasks, because the journal does that job.
- **Deadline**: `sliceDeadlineAt` = host timeout minus a margin. Cloud Run 3,600 s → 3,510 s; Cloud Tasks attempt 1,800 s → 1,710 s; Vercel 300 s → 285 s; override with `TASK_HOST_TIMEOUT_SECONDS`. No step starts within the reserve (default 120 s). The in-flight model call aborts at the deadline and the slice continues later (the task does not fail).
- **Transient provider errors** (429, unavailable, first-byte / idle timeout) release the lease with back-off from the checkpoint: 30, 60, 120, 240, 480, 600 s. After the 6th retry still fails, the task fails with the named reason. That limit is a loop guard (D8 allows those), not a budget.
- **Cancel**: re-checked before every step and polled every 5 s during a model call (the call is aborted). Cancel always wins over an in-flight write.
- **Approval**: a tool whose effective policy needs approval pauses the task with the pending call and an input preview. Approve resumes from the checkpoint and runs that call once. Deny records an `execution-denied` result so the model can finish without it. A task paused *before* it started (delegate on untrusted / sending input) is cancelled on deny.
- **No fake success**: `succeeded` only when ≥1 model call happened and the reply is non-empty; otherwise `failed` ("ended without a model reply").
- **Runtimes** (`lib/tasks/runtime.ts`): `cloud`, `cloud-computer` run; `mac` (Phase 5) and `cloud-browser` (Phase 8) **fail fast** with EN/TR copy — "This task needs the cloud browser, which isn't set up yet, so it was stopped instead of pretending to run." (A2.8).
- **Model usage**: in production each step runs inside `inferenceSession` with `createUsageLedger(userId, taskId)`, so every `ModelUsage` row has `requestId = task id` (A2.7 joins on it).
- **Unexpected error** inside a slice (store, tool set, bug) → lease released with a 60 s back-off, then rethrown (the run endpoint answers 503, so Cloud Tasks retries).
- **Child tasks** (A2.10): `delegateSubtask` creates children with `parentTaskId`; the parent re-checks every 30 s, and once all children are terminal it receives their results (fenced as data) and writes the final answer. Children cannot delegate further.

Production wiring: `lib/tasks/executor-runtime.ts` (Postgres store, Postgres journal, owner settings / rules / home location, routed Vertex model, routine outcome + quiet check-in back-off on finish).

### 2. Run endpoint and dispatch

- `POST /api/tasks/run {taskId}` (`app/api/tasks/run/route.ts`): accepts `CRON_SECRET` or a **Google OIDC ID token** verified in-app (`lib/tasks/internal-auth.ts`: RS256 against Google JWKS, issuer, `aud ∈ INTERNAL_OIDC_AUDIENCES`, `email = INTERNAL_OIDC_INVOKER_EMAIL`, `email_verified`, expiry). Every handled outcome returns 2xx; unexpected errors return 503. Added to the `proxy.ts` bypass (the route does its own auth).
- `lib/tasks/dispatch.ts`: `cloud-tasks` (production: HTTP task with OIDC to `/api/tasks/run`, `dispatchDeadline` 1,800 s; name `t-<task>-a<attempt>-<nonce>`, so duplicates collapse while the tick can still re-dispatch a stranded task every 5 min), `inline` (Next.js `after()` — dev and hosts without Cloud Tasks), `none` (left for the tick).
- On Cloud Run (`K_SERVICE`), Vertex uses the runtime service account's metadata-server token (`lib/gcp/metadata.ts`); the Vercel OIDC path is unchanged.

### 3. Entry points wired, canned success removed

| Path | Before | Now |
|---|---|---|
| `delegateTask` tool, no dispatcher | marked `succeeded` "Queued …" | queued + dispatched; reply says it runs in the background |
| `executeApprovedTask` | marked `succeeded` "Approved and completed …" | resumes from checkpoint (`queued`) + dispatch; `deny` supported |
| `POST /api/tasks` | `executeDryRunTask` → `succeeded` "Dry-run preview …" | queued + dispatched (`executeDryRunTask` deleted) |
| Routine "Run now" (`/api/schedules/[id]`) | inline 35 s `generateText`, or dry-run success | queued + dispatched through the executor |
| Mac worker | claimed queued tasks and marked them `succeeded` (canned / "deferred to Cloud Run") | backup ticker only: claims routines + idle sleep; never touches task status |

The chat route passes `chatId` and the UI locale into `delegateTask`.

### 4. Tick, claim and webhooks

- `lib/cron/claim.ts`: `claimDueRoutinesAndEnqueue` moved from `lib/worker/queue-worker.ts` (Postgres: `FOR UPDATE OF c SKIP LOCKED`, the `nextRunAt` advance and task insert in one transaction, honours `RoutineCheckInState.nextEligibleAt`, sets `CronJob.lastRunTaskId`); an in-memory twin; `recordRoutineOutcome` (result on the CronJob plus the quiet check-in back-off from `smart-checkin.ts`).
- `GET|POST /api/cron/tick` (`lib/cron/tick.ts`): claim → poll event triggers for owners with enabled `RoutineTrigger` rows → `sleepIdleSessions` → dispatch runnable slices. Each phase is time-boxed (8 s) and isolated. It **never runs the model**. Auth: `CRON_SECRET` or Google OIDC. 503 when routines are off or there is no database.
- `POST /api/webhooks/[source]`: matches the owner's **`RoutineTrigger` rows** (the hardcoded catch-all rule is gone); **replay protection** through `RoutineTriggerProcessedEvent` on `X-GitHub-Delivery` / `X-Webhook-Event-Id`, falling back to a SHA-256 of the body; enqueued tasks are dispatched immediately; a bad signature returns 401 with no writes.

### 5. Cloud Run — `ops/cloudrun/` (written, **not executed**)

`Dockerfile` (Next.js standalone, `NEXT_OUTPUT_STANDALONE=1`; runs `next build` via `scripts/build.ts` only, never `lib/db/migrate`), `Dockerfile.dockerignore`, `cloudbuild.yaml`, `config.sh` (names only), `deploy.sh` and `scheduler.sh` (both **print** commands unless `--execute`), `README.md` runbook, `ops/launchd/com.assistant.tick.plist` (backup ticker, off by default). There is no Docker or buildpacks on this Mac, so the container was not built.

### 6. Tasks page — `app/(chat)/tasks/page.tsx`

Running / Waiting on you / Done, refreshed every 5 s; expandable steps; Cancel; Approve / Deny with the pending tool and input preview; sub-tasks under their parent. Linked from the sub-page header. Task APIs no longer return the raw checkpoint conversation (`toPublicTask`). The page compiles and lints; it was **not opened in a browser** (it needs an owner session and the database).

### Schema (D11, partial)

- `0008_phase2_cronjob_executor.sql` (drizzle-kit generated): `CronJob` + `modelId`, `effort`, `botSlug`, `lastRunTaskId`.
- `0009_phase2_background_task.sql` (custom, idempotent): `CREATE TABLE IF NOT EXISTS "BackgroundTask"` (same as `parity-schema.sql`), then the new columns `chatId`, `parentTaskId`, `modelId`, `effort`, `checkpoint`, `leaseUntil`, `leaseOwner`, `attempts`, `runtime`, `origin`, plus runnable / parent indexes.

### Bug found and fixed on the way

postgres.js encodes a value again when it is already `JSON.stringify`-ed and then cast with `::jsonb`, so it is stored as a JSON **string scalar**. My first store version did this for `checkpoint` (a resumed slice would have restarted from scratch), and the code moved from the worker did it for `steps`. Both now use `sql.json(...)`; legacy string rows are still read. **The same pattern exists in `lib/bots/roster.ts`, `lib/memory/store.ts` and `lib/share/published-pages.ts` (4 places) — not changed here; worth a follow-up.**

All new user-facing text is in `lib/ui-copy.ts`, EN + TR.

## Results

### Static checks and unit tests

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | pass |
| `pnpm check` (biome) | pass (462 files) |
| `pnpm test:security` (`.vercel/` moved aside, as in Phase 1) | **328 / 328 pass** |

New file `tests/security/phase2-background-work.test.ts` (15 tests): lease (one winner; expired lease takeover; the old holder can't write); model → tool → answer; **no fake success** (empty reply fails; browser / Mac runtimes fail fast with exact EN/TR copy and zero model calls; `delegateTask` never returns `succeeded`; no canned strings); **deadline re-queue** (hand-over mid-tool-list, three notes exactly once across two slices); **journal** (in-flight call from a dead boot is not re-run; a completed call is refused); **approval** approve / deny; approve / deny before start; **cancel** during a model step (stops < 15 s, no further calls); **transient back-off** (no other runner during back-off) vs hard failure; **claim + tick** (claimed once per run, same dispatch name across ticks, leased tasks invisible); **dispatch** (Cloud Tasks body, OIDC audience, 409 = already queued, inline / none); **slice deadline** values; **internal auth** (CRON_SECRET; a real RS256 token signed with a test key; bad audience / expired / wrong invoker / wrong issuer / wrong key refused); **webhook** (no catch-all, replay by id and by body digest, bad signature, other source); **child tasks** (three children with `parentTaskId`, the parent waits, its final answer sees all three, children can't delegate). Existing tests that asserted the old canned success were changed to assert the honest state.

### SQL against a real Postgres engine (`scripts/acceptance/phase2-pglite-check.ts`)

Throwaway in-memory Postgres (PGlite over a local socket) — no project database. Migrations `0000`–`0009` apply, and `0009` re-applies idempotently on top of `ensureParitySchema`. The Postgres task store passes: one lease winner, non-holder writes refused, back-off hides the task from `listRunnable`, pause → approve → resume → finish, a terminal task stays terminal on cancel, children, cancel. Postgres claim: a routine is claimed **once** across two concurrent tick calls, with `lastRunTaskId` and `nextRunAt` set and an `origin = routine` task queued; `recordRoutineOutcome` writes the result. Limit: PGlite runs queries one at a time, so concurrency there is interleaved, not truly parallel.

### Real Vertex run (`scripts/acceptance/phase2-local.ts`)

The real executor, the real task tool set and **real Gemini 4 Hydrogen** through the dev OIDC → WIF path; only the database is the in-memory implementation of the same interfaces. Gemini 3.8 Flash was never called. Evidence: `scripts/acceptance/out/phase2-report.json` and `phase2-local.log` (git-ignored).

| Step | Result |
|---|---|
| a) A2.1-style EN routine: "Tell me the time in Istanbul and London." | **pass** — `succeeded` in one slice, 12.6 s; **2 model steps** (Gemini 4 Hydrogen), **2 tool steps** (`getCurrentTime` × 2), **2 usage rows** with `requestId` = task id. Output: "Istanbul (`Europe/Istanbul`): 10:56 AM … (GMT+3) / London (`Europe/London`): 7:56 AM … (GMT)". Steps: queued → Run 1 started → Model step 1 → Ran getCurrentTime ×2 → Model step 2 → Finished |
| b) 🇹🇷 same in Turkish | **blocked by Vertex 429** — 7 consecutive `rate` errors; the executor backed off 30 → 60 → 120 → 240 → 480 → 600 s from its checkpoint and then **failed the task with the named reason** (no model reply, so not `succeeded`). This shows the back-off and loop guard working; the Turkish answer itself is unproven (TR copy is covered by unit tests) |
| c) A2.4-style three memory notes across forced hand-overs | **not proven** — first run: my scenario used a 2.5 s slice, shorter than one Vertex call, so every step was cut at the slice deadline (30 slices, 0 completed steps, **0 notes, 0 duplicate tool runs**, task still resumable). Fixed to a 60 s slice with a 45 s reserve; the rerun is **blocked by 429**. The same flow (three notes, mid-run hand-over, exactly once) passes in unit tests with a scripted model |
| d) A2.8 browser task | **pass** — runtime `cloud-browser`, `failed` in **1 ms**, **0 model calls**, error: "This task needs the cloud browser, which isn't set up yet, so it was stopped instead of pretending to run." |
| e) A2.9-style cancel after the first step | **blocked by Vertex 429** — the first model step hit 429, so the task went to `retry_later` before the cancel trigger fired. Cancel is covered by unit tests (stops < 15 s, no model call after cancel) |
| f) A2.7 audit of the run's tasks | **pass** — 5 tasks: 1 succeeded, 2 failed (TR after 429s, browser), 2 still `running` and resumable (c, e); **0 `succeeded` without usage / model step; 0 canned strings** |

The Vertex project returned `429 RESOURCE_EXHAUSTED` to the one-request-a-minute probe from 07:34 to 07:55 UTC and again from about 07:58 to at least 09:35 UTC on 1 Dec (logs: `phase2-local.log`, `phase2-rerun-wait.log`). This is the same shared-quota pattern as in Phase 1; Phase 0's quota check should look at it. The executor itself handled every 429 as designed: back-off from the checkpoint, never a fake success. A rerun of b, c, e, f waited 60 minutes behind the probe (08:35–09:35 UTC) and never started: every probe got 429. Re-run them when quota returns (commands below).

## Needs a preview database, a Cloud Run deploy, or the owner's go

- **Preview Neon branch**: apply `0008`/`0009` there first (`POSTGRES_URL=<preview> pnpm db:migrate`), never production first.
- **Owner go for Cloud Run**: Secret Manager values, `ops/cloudrun/deploy.sh --execute`, `ops/cloudrun/scheduler.sh --execute`, and OAuth callback URLs for the service URL.
- **Acceptance on preview** (all need the database and/or the deployed service): A2.1 (Scheduler → Cloud Run → Tasks / chat / Telegram, `ModelUsage` row), A2.2 (> 5 min research with the browser closed), A2.3 (approval from **Telegram** — the Telegram button path is not built in this slice), A2.4 (redeploy mid-task), A2.5 (on the live endpoint), A2.6 (Telegram conversation — not built), A2.7 (SQL audit of `BackgroundTask` ⋈ `ModelUsage`), A2.9, A2.10 on preview.
- **Not built in this slice**: results posted back into the chat / a "Routines" chat and Telegram (item 5); Telegram conversation (item 6); approval expiry in the tick (Phase 4); full D11 fold of `parity-schema.sql` / `usage-schema.sql`.
- **Known gaps**: `/api/subagents/browser` and `/api/subagents/coder` still write `succeeded` after a policy-validated trace (not reached from `delegateTask`; worth aligning before the A2.7 audit). In `inline` mode (no Cloud Tasks, e.g. Vercel today) a slice that hits the 285 s deadline waits for a tick, and Vercel has no minute tick, so real long tasks need Cloud Run + Cloud Tasks. The webhook claims the event id before enqueueing (at-most-once if the enqueue then fails).

To re-run:

```
pnpm exec tsx scripts/acceptance/wait-for-vertex.ts && pnpm exec tsx scripts/acceptance/phase2-local.ts
pnpm exec tsx scripts/acceptance/phase2-pglite-check.ts   # after starting the PGlite server (see file header)
```


---

# Phase 2b — results back, Telegram conversations, last fake successes, media models

Same branch, same rules: no migration, no `pnpm build`, no deploy, no database access, no real Telegram / email / Slack message. **No schema change** (no new migration file): idempotency reuses `ToolExecutionJournal`, Telegram replay reuses `RoutineTriggerProcessedEvent`, and conversations are ordinary `Chat` / `Message_v2` rows with stable ids.

## What changed

### A. Results back to the owner (A2.6) — `lib/tasks/results.ts`, `results-runtime.ts`

- The executor calls a new `onResult` hook after it writes `succeeded`, `failed` or `awaiting_approval`. Production posts **one assistant message row** into the task's chat (if it still exists and belongs to the owner) or into the owner's **"Task results" / "Görev sonuçları"** chat (stable id per owner, created on first use), and sends **the same text to the owner's linked Telegram chat** through the new sender in `lib/telegram-hardened.ts`. Language: the owner's UI language, else the task prompt's (EN/TR).
- **Exactly once per (task id, status)**: each channel (chat, Telegram) is claimed in the execution journal (`chatId` = task id, `toolCallId` = `result:<key>:<channel>`) before it runs, and the chat message id is a name-based UUID of (task id, key), so even a racing insert can't add a second row. For a paused task the key includes the pending tool call id, so a second pause on another tool is a new message. A failed Telegram send is journalled `failed` and may be retried; a sent one never repeats.
- **Approval results** carry a Tasks link (`<AUTH_URL>/tasks?task=<id>` — no secret in it) and **signed approve / deny inline buttons** (the existing HMAC `callback_data`, ≤ 64 bytes). Sub-tasks report to their parent only; cancelled tasks are not posted.
- The Telegram button handler now **resumes from the checkpoint and dispatches** (`executeApprovedTask`) instead of only flipping the status, and acknowledges in EN/TR. `setWebhook` subscribes to `callback_query` (it only had `message`, so the buttons could never arrive) — **the webhook must be re-registered once by the owner** for this to take effect.

### B. Telegram conversations — `lib/telegram/conversation.ts`, `conversation-runtime.ts`, `app/api/telegram-webhook/route.ts`

- Owner text from the linked chat returns 200 at once and runs **a normal assistant turn in `after()`**: default bot (Chief of Staff persona + the owner's soul), the chat's model routing (bot default → Hydrogen, escalation to Neon via `resolveTurnModelAndEffort`), the shared tool registry wrapped with owner approval policies and the Postgres execution journal, web search, memory, and `delegateTask` (origin `telegram`, results come back to the same conversation). Usage goes through `inferenceSession` + `createUsageLedger`.
- **One persistent conversation per Telegram chat**: a `Chat` row with a stable id (`telegram-chat:<owner>:<tg chat>`), last 20 turns as history; it also shows in the web app.
- Replies are **plain text chunked to ≤ 4,096 chars** (paragraph → line → word boundaries; emoji surrogate pairs never split).
- **Long work → background task**: when the owner asks ("in the background" / "arka planda"), when the model calls `delegateTask`, or when the turn passes 50 s, a durable task starts and the reply is "Started — … I'll message you here when it's done" (TR: "Başladım — …"). A tool that needs approval is handed to a task, which pauses and sends the buttons; a task paused by `delegateTask` at creation gets its buttons immediately.
- Kept: webhook secret check, unlinked-chat refusal (no task, no turn, no spend), owner-email check. **Added: `update_id` replay protection** — there was none before; each update is claimed once (atomic `INSERT … ON CONFLICT DO NOTHING`), and a re-delivery is acknowledged and ignored.

### C. Last fake successes and the jsonb bug

- `/api/subagents/browser` and `/api/subagents/coder` no longer write `succeeded` without real work. Without the cloud-browser runtime (Phase 8) / Mac bridge (Phase 5) **and** an attached runner they fail at once with the EN/TR runtime reason and answer **503**. Tasks now carry `runtime` `cloud-browser` / `mac`, so an approval can never resume them as a plain cloud task. The coder's built-in "dry-run validated" success is gone; the browser path executes each allowed step through a runner and fails on the first failed step.
- `JSON.stringify(...)::jsonb` replaced with `sql.json(...)` in `lib/bots/roster.ts` (skill slugs), `lib/memory/store.ts` (journal tags ×2) and `lib/share/published-pages.ts` (snapshot items). Reads go through `readJsonArrayColumn`, which also parses rows already stored as JSON string scalars (no migration). Shared helper: `lib/db/json-column.ts`.

### D. Media and voice models — `lib/ai/google-models.ts`

All ids in one module (all **GA** in the Vertex publisher catalog, checked on 1 Dec):

| Use | Model | Where / how |
|---|---|---|
| Image (default) | `gemini-nano-banana-2.1` | `generateContent`, `responseModalities: ["IMAGE"]`, `global` |
| Image (studio / 4K / layouts) | `gemini-3-pro-image` | same; `imageConfig.imageSize: "4K"` |
| Image (ultra-low latency) | `gemini-3.1-flash-lite-image` | same |
| Image fallback (404 / 5xx only) | chain → `gemini-nano-banana-2.1` → `gemini-3.1-flash-image` | 400 stops the chain |
| Video | `gemini-omni-1.2-flash` | **Interactions API only** (`v1beta1/projects/*/locations/global/interactions`, `background: true`, poll) |
| Video fallback | `veo-3.1-fast-generate-001` | `us-central1`, `predictLongRunning` + `fetchPredictOperation`, 4 s / 720p / no audio |
| Video understanding | `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen` | `global` |
| Live voice | `gemini-3.8-live` | `DEFAULT_LIVE_MODEL` now reads the module |
| TTS | `gemini-3.8-flash-tts` | constant only (no TTS code path exists yet) |
| STT | `gemini-3.5-transcribe` | replaces `gemini-4-hydrogen` in `lib/voice/voice-service.ts`; `thinkingConfig` dropped |

- `imagen-4.0-generate-001` and `veo-2.0-generate-001` are gone (media studio, image document handler, visual studio, media route, tools). Env overrides (`GEMINI_IMAGE_MODEL` / legacy `GEMINI_IMAGEN_MODEL`, `GEMINI_VIDEO_MODEL` / `GEMINI_VEO_MODEL`) accept only the listed models.
- **`gemini-3.8-flash` is never a text/chat model**: `getLanguageModel` refuses it (and any `gemini-3.8-flash-*` or the Live id) before routing. Audit of existing code and tests: no text/chat path used plain `gemini-3.8-flash`; the only mentions are guards and negative tests.
- The video path used to invent `operations/veo-staged-…` names and leave the task `running` forever in production (it only called Google when a test injected `fetch`). Now the job really starts, runs in `after()` (start → poll → fallback), saves the mp4 to the private file store and finishes the `media_gen` task `succeeded` with the file link, or `failed` with each model's reason. Without a background runner the task fails at once.

## Results

### Static checks and unit tests

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | pass |
| `pnpm check` (biome) | pass (471 files) |
| `pnpm test:security` (`.vercel/` moved aside and restored) | **342 / 342 pass** (was 328) |

New tests (all with fakes; the Telegram Bot API is a mock at `https://telegram.mock`, the real one is never called):

| Test | What it proves | Result |
|---|---|---|
| results: once per (task, status) | first call posts 1 chat row + 1 Telegram message; replay and 2 concurrent calls post nothing more; routine (no chat) → "Task results" chat | pass |
| results: approval | Tasks link without secrets, 2 signed buttons ≤ 64 bytes that verify, a pause on a new tool is a new message | pass |
| results: TR / skips / retry | Turkish copy; sub-task and cancelled not posted; unlinked Telegram skipped; failed send → retry allowed, chat not repeated | pass |
| executor `onResult` | called for succeeded, failed (browser runtime) and awaiting_approval (`needsApproval` tool) | pass |
| Telegram inbound | TR text starts a turn; same `update_id` → duplicate ignored; unlinked chat → ignored, 0 tasks; bad secret → 401 | pass |
| Telegram approve button | signed approve → `decideApproval` (resume + dispatch) once; replayed callback ignored | pass |
| Telegram turn EN + TR | replies in the message's language, one stable conversation chat, user/assistant rows saved, sent via the mock API | pass |
| Telegram long work | 9 k-char reply → ≥ 3 chunks ≤ 4,096, no text lost, emoji intact; "arka planda" → task + TR "Başladım"; 50 s timeout → task + EN "Started"; approval tool → task; `delegateTask` → no second task; paused-at-creation → approval reply; DB hiccup on save still answers; model 429 → TR failure text | pass |
| chunk / send | surrogate-safe split; buttons only on last chunk; no token → `telegram_not_configured`, no request | pass |
| subagents no fake success | browser without runtime / without runner / with a failing runner → failed; coder without Mac bridge → failed with TR copy; 0 `succeeded`, no canned strings | pass |
| image selection + fallback | default / studio / 4K / layout / fast choices; 503 → next model; 400 stops; `generateContent` + `IMAGE`, never `:predict`; studio sends `imageSize: 4K` | pass |
| video chain | Omni via Interactions (global) → failed job → Veo in `us-central1` with 4 s / 720p; no retired id in any URL | pass |
| model ids / chat rule | live / TTS / STT / understanding ids from one module; `gemini-3.8-flash` (+ prefixes, `-tts`, `-image`, Live) refused for chat; no picker model is forbidden; source scan of chat / voice / media / Telegram files finds no plain `gemini-3.8-flash` and no retired media id | pass |

Existing tests changed to the new honest behaviour: browser / coder subagent tests now inject a runtime + runner; media tests use the Gemini image response shape and assert `media_image_ok`; voice test expects `gemini-3.5-transcribe`.

### Real media calls (dev OIDC → WIF, `scripts/acceptance/phase2b-media.ts`, outputs in `scripts/acceptance/out/`, git-ignored)

Production code path (`generateImage`, `runVideoToCompletion`); only the file store and usage ledger were in memory.

| Call | Model used | Latency | Output | Result |
|---|---|---|---|---|
| Image, default | `gemini-nano-banana-2.1` (HTTP 200, no fallback) | 13.7 s | 738,518 B PNG (`phase2b-nano-banana-2.1.png`) | **pass** |
| Image, fast | `gemini-3.1-flash-lite-image` (HTTP 200, no fallback) | 2.8 s | 101,028 B JPEG (`phase2b-flash-lite-image.jpg`) | **pass** |
| Video, primary | `gemini-omni-1.2-flash` | 1.6 s to start, failed after ~12 s | none | **not available on this Vertex project** — see below |
| Video, fallback | `veo-3.1-fast-generate-001` (chain moved on by itself) | 35.4 s total incl. the Omni attempt | 1,131,021 B mp4, **4.0 s, 1280×720** (`phase2b-video.mp4`) | **pass** |

Omni errors, recorded exactly:
- `generateContent` → `400 INVALID_ARGUMENT`: "gemini-omni-1.2-flash is only supported in the Interactions API and cannot be called directly via generateContent." (`videoConfig` has only `task`; there is no duration / resolution field.)
- Interactions API (`v1beta1/projects/<project>/locations/global/interactions`, `response_modalities: ["video"]`, `background: true`): created (200, `in_progress`), then `status: "failed"` with `errors: [{"message": "Internal error encountered.", "code": "invalid_request"}]`; a retry with `generation_config.video_config.task = "text_to_video"` failed the same way (`"code": "not_found"`). 4 attempts in total, all failed the same way; no 429.

No 429 during the media run. Spend: 2 images + one 4 s Veo Fast clip without audio + 4 failed Omni jobs (whether failed jobs are billed is not known) — expected well under the approved ~$1; check the Vertex billing report to confirm.

## Not proven / known gaps

- **Telegram and results-back were not run against Telegram or a database** (by rule): unit tests with a mocked Bot API and in-memory stores only. The production turn (`conversation-runtime.ts`) is type-checked but not exercised end to end — it needs the preview database and a test bot. After deploy the owner must **re-run `setWebhook`** so `callback_query` updates arrive.
- **Omni video** is not usable on this Vertex project today (error above); every video falls back to Veo 3.1 Fast, which costs ~12 s extra for the failed Omni attempt. Setting `GEMINI_VIDEO_MODEL=veo-3.1-fast-generate-001` skips it.
- **Video job in `after()`**: bounded by the host's max duration (Vercel 300 s). Veo Fast took ~35 s here; a job that outlives the function leaves its `media_gen` task `running`. Moving media jobs into the durable executor / Cloud Run is a follow-up.
- **STT model swap (`gemini-3.5-transcribe`) and the Gemini-API-key Omni path are unit-tested only**, no real call; TTS has no code path yet (constant only).
- No per-conversation lock: two Telegram messages sent within a second run as two parallel turns.
- Results-back covers tasks finished by the executor and `delegateTask` pauses from Telegram. A `delegateTask` paused at creation from **web chat** still shows only as the chat card (no Telegram ping).
- Inherited from Phase 2: the previous rerun items (b, c, e of the Vertex run) still need quota; everything on preview still needs the database and the owner's go.

To re-run:

```
pnpm exec tsx scripts/acceptance/phase2b-media.ts               # img, lite, video (real Vertex, ~$0.5)
pnpm exec tsx scripts/acceptance/phase2b-media.ts --only=img   # one image only
```
