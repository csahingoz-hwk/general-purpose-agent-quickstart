# Phase 2 report — Real background work (BSB-37), first slice

Branch `feat/phase-2-background-work` (from `origin/feat/phase-1-reliability-html`). Not merged, not deployed. No migration was run against any project database, no `pnpm build`, no `vercel deploy`, no `gcloud run deploy`, no Scheduler job or Cloud Tasks queue created.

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
