# Repo capability audit (commit 12d6452)

> **Provenance.** Produced by `~/bin/delegate.sh hydrogen --effort xhigh` (Gemini 4 Hydrogen, read-only, file tools only) on 30 Nov 2026 in 1,032 s. A first attempt returned empty output because headless plan mode denied a shell command; the prompt was changed to forbid shell tools and re-run on the same engine. No fallback engine was used.
>
> **Reviewed by the orchestrating session (Claude Fable 5.2).** Spot checks against source: unregistered task dispatcher, synthetic worker output, Veo only called with an injected fetch, vault key falling back to `AUTH_SECRET`, the 272,000-token context failure, feature-flag defaults: all confirmed. Corrections:
>
> 1. Section 12 originally cited a non-existent `app/api/webhooks/telegram/route.ts`. The Telegram webhook is `app/api/telegram-webhook/route.ts` (corrected in place); `app/api/webhooks/[source]/route.ts` is the generic event webhook.
> 2. The overview calls capabilities 2, 4 and 13 "PARTIAL"/"WORKING". The plan rates background executors and scheduled routines as shells, because nothing executes (see [CURRENT_STATE_AUDIT.md](../CURRENT_STATE_AUDIT.md) F1 to F3), and approvals as partly built, because no send is real.
> 3. Section 4 says manual `POST /api/schedules/[id]` works. It does, as one text-only model call of at most 900 tokens with no tools.
> 4. Links were rewritten to repo-relative paths, and two personal email addresses quoted from source were redacted.
> 5. Items the report marks `UNKNOWN` (test file names, ops scripts) are covered by [03-tests-and-ops-inventory.md](03-tests-and-ops-inventory.md).
>
> Where this file and [CURRENT_STATE_AUDIT.md](../CURRENT_STATE_AUDIT.md) differ, the audit file wins.

> Evidence comes strictly from repository source files inspected read-only; no shell commands, test runs, or file writes were executed. Directories that cannot be enumerated without shell `ls`/`glob` (notably individual files in `tests/security/*.test.ts` and unreferenced files under `ops/cloud-computer/*`, `ops/mac-bridge/*`, `ops/launchd/*`) are marked `UNKNOWN` where exact names were not observed. Env vars are cited by **NAME** only.

## Overview Matrix

| # | Capability | Status | Execution / Primary Reality |
|---|---|---|---|
| 1 | Chat with tools | WORKING | Next.js streaming route, 44-tool registry, intent ranking + manifest injection, TX lock |
| 2 | Background subagents / executors | PARTIAL | Cloud VM + Mac bridge work via relay; `browser-agent.ts` & `worktree-coder.ts` are stubs/dry-run; `delegateTask` dispatcher unregistered |
| 3 | Task tracking | PARTIAL | `"BackgroundTask"` PG table + `/api/tasks` live; UI lives inside `/routines?tab=tasks`; local Mac worker writes synthetic output |
| 4 | Routines: schedules & triggers | PARTIAL | `vercel.json` has no `crons`; `/api/cron/tick` returns `503`; Mac `launchd` worker polls PG `"CronJob"` (`15s`); manual `/api/schedules/[id]` & webhooks work |
| 5 | Durable memory | WORKING | Postgres `"MemoryProfileFact"` + `"MemoryJournalEntry"`; keyword/pinned retrieval (no vectors); `behaviour`/`workstream` scopes MISSING |
| 6 | Skills library | WORKING | 5 built-ins + PG `"SkillEntry"`, `/skill:<slug>` or `@skill:<slug>`, `/skills` CRUD UI |
| 7 | Connectors / MCP / plugins | PARTIAL | Google read+draft, GitHub PR read+draft, Firecrawl work; **zero MCP client code**; `lib/composio/server.ts` is `null` stub |
| 8 | Browser + desktop computer use | PARTIAL | Cloud VM relay (`/exec`, `/files/*`, `/browse`) & Mac `tmux` bridge implemented; `/api/subagents/browser` is a dry-run simulator |
| 9 | Pages / canvas artifacts | PARTIAL | Canvas `"Document"` (`text`/`code`/`sheet`; `image` transient only); HTML/ECharts dashboards live outside Canvas in `visual-studio.ts` |
| 10 | Image / video generation | PARTIAL | Imagen works via Vertex WIF / key; **Veo never calls upstream in prod** (only when `opts.fetchImpl` supplied) & has no poller |
| 11 | Voice memos + live voice | WORKING | 10 MB STT (Vertex Hydrogen / OpenAI fallback bug) + Gemini Live `3.8` PCM WebSocket + 24 tools + `handOffToTextAgent` |
| 12 | Channels | PARTIAL | Hardened Telegram webhook (`TELEGRAM_WEBHOOK_ENABLED`, signed callbacks -> `"BackgroundTask"`); Slack/WhatsApp outbound is dry-run stub |
| 13 | Approvals / auto-review | WORKING | `OwnerAssistantSettings`, `ToolApprovalRule`, SHA-256 digest, crash-safe `"ToolExecutionJournal"`; `draftOutboundMessage` dry-run only |
| 14 | Vault for secrets | WORKING | PG `"VaultSecret"`, HKDF-SHA256 + AES-256-GCM; no dedicated `/vault` page (embedded on `/routines?tab=vault`) |
| 15 | Multi-agent teammates | PARTIAL | 3 built-ins + PG `"BotProfile"` + `/teammates`; `ChatBotBinding` table is unused; `/api/bots` misses `isOwnerIdentity`; UI drops `skillSlugs` |

---

## 1. Chat with tools — **WORKING**

- **Key files**:
  - Main endpoint: [app/(chat)/api/chat/route.ts](../../../app/(chat)/api/chat/route.ts#L174-L1439)
  - Body validation: [app/(chat)/api/chat/schema.ts](../../../app/(chat)/api/chat/schema.ts#L1-L55)
  - Tool ranking & selection (44 tools in `AVAILABLE_CHAT_TOOLS`): [lib/ai/context/select-tools.ts](../../../lib/ai/context/select-tools.ts#L13-L60) and [select-tools.ts:702-1227](../../../lib/ai/context/select-tools.ts#L702-L1227)
  - Shared tool builder (reused by Voice handoff & Chat): [lib/ai/tools/shared-registry.ts](../../../lib/ai/tools/shared-registry.ts#L77-L170)
  - Context/budget/errors/summary/search recovery: [lib/ai/context/budget.ts](../../../lib/ai/context/budget.ts#L18-L60), [lib/ai/context/thread-summary.ts](../../../lib/ai/context/thread-summary.ts#L17-L60), [lib/ai/multi-search-fallback.ts](../../../lib/ai/multi-search-fallback.ts#L370-L466), [lib/ai/prompts.ts](../../../lib/ai/prompts.ts#L180-L211)
  - Advisory chat lock: [lib/db/chat-lock.ts](../../../lib/db/chat-lock.ts#L37-L73)
  - Attachment parsing (CSV/PDF/images): [lib/files/parse-attachment.ts](../../../lib/files/parse-attachment.ts#L12-L80)
- **API routes**: `POST` / `DELETE` [/app/(chat)/api/chat/route.ts](../../../app/(chat)/api/chat/route.ts#L174-L1439); sibling routes [/app/(chat)/api/chat/[id]/stream/route.ts](../../../app/(chat)/api/chat/[id]/stream/route.ts#L17-L100), [/history, /messages, /vote] (`UNKNOWN` exact lines — uninspected in full).
- **DB tables**: `"Chat"` ([schema.ts:37-47](../../../lib/db/schema.ts#L37-L47)), `"Message_v2"` ([51-60](../../../lib/db/schema.ts#L51-L60)), `"Vote_v2"` ([64-78](../../../lib/db/schema.ts#L64-L78)), `"Stream"` ([161-175](../../../lib/db/schema.ts#L161-L175)), `"ChatThreadSummary"` ([ensure-parity-schema.ts](../../../lib/db/ensure-parity-schema.ts#L75-L324)).
- **Env vars**: `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `DATABASE_URL_UNPOOLED`, `REDIS_URL`, `APP_OWNER_NAME`, `APP_OWNER_EMAIL`, `FOOTBALL_DATA_API_KEY`, `NEXT_PUBLIC_BASE_PATH`, plus model/connector env vars (Section A & Cap 7).
- **Hard limits**:
  - `maxDuration = 180`s ([chat/route.ts:174](../../../app/(chat)/api/chat/route.ts#L174)); `AbortSignal.timeout(140_000)` on primary `streamText` ([1182-1185](../../../app/(chat)/api/chat/route.ts#L1182-L1185)); `AbortSignal.timeout(25_000)` on search-recovery synthesis ([1293-1296](../../../app/(chat)/api/chat/route.ts#L1293-L1296)); `checkBotId()` 200ms race ([270-273](../../../app/(chat)/api/chat/route.ts#L270-L273)).
  - Step caps (`stopWhen`): `1` (no tools), `3` (single tool), `8` (operator tool, `>1` tool, or `webSearch`) ([1161-1169](../../../app/(chat)/api/chat/route.ts#L1161-L1169)).
  - Schema limits: user text `<= 50_000` chars, `filePart` URL `<= 2048` chars (`image/jpeg|image/png|application/pdf|text/csv`), `timeZone <= 64` ([schema.ts:5-45](../../../app/(chat)/api/chat/schema.ts#L5-L45)); extracted attachment text `16_000` chars, CSV `120` rows x `40` cols, PDF inflate `16 MB` / `250` streams ([parse-attachment.ts:12-16](../../../lib/files/parse-attachment.ts#L12-L16)).
  - Concurrency: Postgres advisory lock per `chatId` via dedicated unpooled pool (`max: 4`, `connect_timeout: 10`s, `idle_timeout: 3`s) ([chat-lock.ts:11-68](../../../lib/db/chat-lock.ts#L11-L68)).
- **UI**: [app/(chat)/layout.tsx](../../../app/(chat)/layout.tsx#L29-L64) mounts `ActiveChatProvider` + [components/chat/route-slot.tsx](../../../components/chat/route-slot.tsx#L17-L32) (`ChatShell`), while [app/(chat)/page.tsx](../../../app/(chat)/page.tsx#L1-L3) and [app/(chat)/chat/[id]/page.tsx](../../../app/(chat)/chat/[id]/page.tsx#L1-L3) return `null`; input/model selector in [components/chat/multimodal-input.tsx](../../../components/chat/multimodal-input.tsx#L716-L804).
- **Tests**: [tests/e2e/chat.test.ts](../../../tests/e2e/chat.test.ts#L1-L61), [tests/e2e/api.test.ts](../../../tests/e2e/api.test.ts#L1-L50), [scripts/test-sdk7-integration.sh](../../../scripts/test-sdk7-integration.sh#L1-L58), `tests/security/*.test.ts` ([package.json:19](../../../package.json#L19), filenames `UNKNOWN`).
- **Gaps / Bugs**:
  - `containsRestrictedWorkData(latest)` wipes `activeTools` to `[]` ([select-tools.ts:717-719](../../../lib/ai/context/select-tools.ts#L717-L719)), and both Vertex and Copilot still throw `ModelFailure("work_boundary")`, blocking legitimate owner queries containing employer keywords.
  - `request` to open-web search (`cloudBrowseUrl`) strips ALL `STATE_CHANGING_TOOLS` for the entire turn ([select-tools.ts:692-697, 1130-1148](../../../lib/ai/context/select-tools.ts#L692-L697)), even if the user asked to browse and save/build something.
  - `createDocument`, `editDocument`, `updateDocument`, `listMySchedules`, `cancelSchedule` are constructed for guest sessions too ([chat/route.ts:926-945](../../../app/(chat)/api/chat/route.ts#L926-L945)) rather than gated inside the non-guest branch ([946](../../../app/(chat)/api/chat/route.ts#L946)).

---

## 2. Background subagents / executors — **PARTIAL**

- **Key files**:
  - Chat delegation tool: [lib/ai/tools/delegate-task.ts](../../../lib/ai/tools/delegate-task.ts#L38-L290)
  - Worktree coding subagent: [lib/subagents/worktree-coder.ts](../../../lib/subagents/worktree-coder.ts#L32-L212)
  - Browser subagent: [lib/subagents/browser-agent.ts](../../../lib/subagents/browser-agent.ts#L175-L249)
  - Mac local queue worker daemon + policy/logs/health: [scripts/mac-worker.ts](../../../scripts/mac-worker.ts#L18-L139), [lib/worker/queue-worker.ts](../../../lib/worker/queue-worker.ts#L24-L760), [lib/worker/workload-policy.ts](../../../lib/worker/workload-policy.ts#L32-L76), [lib/worker/health-server.ts](../../../lib/worker/health-server.ts#L38-L80), [lib/worker/log-rotator.ts](../../../lib/worker/log-rotator.ts#L20-L100)
  - Launchd installer & plist: [ops/launchd/install-launchd.sh](../../../ops/launchd/install-launchd.sh#L1-L44), [ops/launchd/com.assistant.queue-worker.plist](../../../ops/launchd/com.assistant.queue-worker.plist#L1-L67)
- **API routes**:
  - `POST` [/app/api/subagents/browser/route.ts](../../../app/api/subagents/browser/route.ts#L34-L67)
  - `POST` [/app/api/subagents/coder/route.ts](../../../app/api/subagents/coder/route.ts#L18-L53)
  - `GET` [/app/api/worker/health/route.ts](../../../app/api/worker/health/route.ts#L8-L66)
- **DB tables**: `"BackgroundTask"` ([ensure-parity-schema.ts](../../../lib/db/ensure-parity-schema.ts#L75-L324)).
- **Env vars**: `POSTGRES_URL`, `WORKER_POLL_INTERVAL_MS`, `WORKER_HEALTH_PORT`, `WORKER_MAX_RSS_MB`, `WORKER_MAX_HEAP_MB`, `WORKER_LOG_DIR`, `WORKER_HEARTBEAT_FILE`, `CLOUD_RUN_WORKER_URL`.
- **Hard limits**:
  - Mac worker daemon (`node --jitless --max-old-space-size=24 --max-semi-space-size=1`, [package.json:23-24](../../../package.json#L23-L24), [plist:11-13](../../../ops/launchd/com.assistant.queue-worker.plist#L11-L13)): RSS cap `40 MB`, private heap cap `24 MB` ([queue-worker.ts:24-25](../../../lib/worker/queue-worker.ts#L24-L25)), poll interval min `2000ms` / default `15_000ms` ([mac-worker.ts:18-21](../../../scripts/mac-worker.ts#L18-L21)), strictly `1` task/tick ([queue-worker.ts:671-672](../../../lib/worker/queue-worker.ts#L671-L672)), `5` due routines/tick (`maxBatch: 5`, [661](../../../lib/worker/queue-worker.ts#L661)), stale recovery `5 min` ([637](../../../lib/worker/queue-worker.ts#L637)), rotating log `2 MB x 3` ([mac-worker.ts:48-49](../../../scripts/mac-worker.ts#L48-L49)), health HTTP `127.0.0.1:4319` with `800ms` timeout & `120_000ms` staleness ([health/route.ts:6,23,47](../../../app/api/worker/health/route.ts#L6-L47)).
  - Coder subagent: serialized verification mutex (`runSerializedVerification`, [worktree-coder.ts:76-83](../../../lib/subagents/worktree-coder.ts#L76-L83)), branch must match `^(?:agent|draft)/[a-z0-9][a-z0-9._-]{1,60}$` ([18-19](../../../lib/subagents/worktree-coder.ts#L18-L19)). Browser API: `<= 10` allowedDomains, `<= 15` steps ([browser/route.ts:12,31](../../../app/api/subagents/browser/route.ts#L12-L31)).
- **UI**: No dedicated subagents page (`UNKNOWN` any chat component beyond `/routines?tab=tasks`).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **Unwired dispatcher**: `registeredDispatcher` starts `null` ([delegate-task.ts:45-52](../../../lib/ai/tools/delegate-task.ts#L45-L52)); zero files observed call `registerDelegatedTaskDispatcher`. Without it, `delegateTask` marks tasks `succeeded` immediately (`stepMessage: "Plan recorded and ready in Tasks hub"`, [270-278](../../../lib/ai/tools/delegate-task.ts#L270-L278)) instead of leaving them `queued` for a worker.
  - **Worker execution is synthetic**: `QueueWorkerEngine.runPollTick` does not invoke an LLM, Cloud VM, or Mac CLI — lightweight tasks finish with hardcoded string `"[Local Mac mini worker] Executed ..."` ([queue-worker.ts:718-725](../../../lib/worker/queue-worker.ts#L718-L725)), and heavy tasks just write a `"Deferred from 8 GB Mac mini"` note ([702-712](../../../lib/worker/queue-worker.ts#L702-L712)).
  - **Stubbed subagent routes**: `/api/subagents/coder` calls `runWorktreeCoderTask` without `verifyWorkspace` (`dry-run-head`, zero `git worktree` commands, [worktree-coder.ts:145-154](../../../lib/subagents/worktree-coder.ts#L145-L154)), and `/api/subagents/browser` runs step policy simulation (`[allowlist:...]`) without opening any browser ([browser-agent.ts:175-249](../../../lib/subagents/browser-agent.ts#L175-L249)).
  - **Auth gap**: `/api/subagents/browser` ([36](../../../app/api/subagents/browser/route.ts#L36)), `/api/subagents/coder` ([20](../../../app/api/subagents/coder/route.ts#L20)), and `/api/worker/health` ([10](../../../app/api/worker/health/route.ts#L10)) check `session.user.type === "guest"` instead of `isOwnerIdentity(session.user)`.

---

## 3. Task tracking — **PARTIAL**

- **Key files**: [lib/tasks/runner.ts](../../../lib/tasks/runner.ts#L5-L420) (statuses `queued | running | awaiting_approval | succeeded | failed | cancelled`; 8 kinds `routine | research | executor | draft_review | browser_agent | coding_worktree | media_gen | meeting_copilot`), [lib/meetings/meeting-copilot.ts](../../../lib/meetings/meeting-copilot.ts) (`commitApprovedMeetingReview` line `UNKNOWN`).
- **API routes**: `GET` / `POST` / `PATCH` (`cancel` / `approve`) [/app/api/tasks/route.ts](../../../app/api/tasks/route.ts#L35-L151) (gated by `isOwnerIdentity`).
- **DB tables**: `"BackgroundTask"` (`ensure-parity-schema.ts`, `parity-schema.sql`).
- **Env vars**: `POSTGRES_URL`.
- **Hard limits**: `GET` lists `limit: 30` ([tasks/route.ts:45](../../../app/api/tasks/route.ts#L45)), in-memory default `limit = 25` ([runner.ts:132](../../../lib/tasks/runner.ts#L132)); `POST` `title` 2–200, `prompt` 2–4000 ([tasks/route.ts:25-26](../../../app/api/tasks/route.ts#L25-L26)).
- **UI**: Embedded in [app/(chat)/routines/page.tsx](../../../app/(chat)/routines/page.tsx#L133-L144) (`tab === "tasks"`); standalone `/tasks` page (`app/(chat)/tasks/page.tsx`) does **not** exist.
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - `POST /api/tasks` unconditionally calls `executeDryRunTask` immediately instead of leaving tasks `queued` for a background worker ([tasks/route.ts:78-82](../../../app/api/tasks/route.ts#L78-L82), [runner.ts:384-419](../../../lib/tasks/runner.ts#L384-L419)).
  - Approving non-`meeting_copilot` tasks via `PATCH /api/tasks` calls `executeApprovedTask`, which completes synchronously with synthetic text unless `registeredDispatcher` is registered ([tasks/route.ts:132-137](../../../app/api/tasks/route.ts#L132-L137), [delegate-task.ts:82-99](../../../lib/ai/tools/delegate-task.ts#L82-L99)).

---

## 4. Routines: schedules and event triggers — **PARTIAL**

> **How cron tick actually fires without `vercel.json` crons**: [vercel.json](../../../vercel.json#L1-L3) contains only `{"framework": "nextjs"}` (no `crons` array), and [/app/api/cron/tick/route.ts](../../../app/api/cron/tick/route.ts#L14-L21) checks `CRON_SECRET` and **hardcodes HTTP `503`** (`"Schedules are disabled pending security review"`). Due cron schedules are instead polled directly from Postgres `"CronJob"` (`SELECT ... FOR UPDATE SKIP LOCKED`) every `15s` by the **Mac mini `launchd` worker** ([scripts/mac-worker.ts:116](../../../scripts/mac-worker.ts#L116) -> `claimDueRoutinesAndEnqueue` at [lib/worker/queue-worker.ts:396-478, 659-663](../../../lib/worker/queue-worker.ts#L396-L478)), which inserts `'routine'` rows into `"BackgroundTask"`. Users can also click manual run via `POST /api/schedules/[id]`.

- **Key files**: [lib/cron/cron-utils.ts](../../../lib/cron/cron-utils.ts#L3-L28), [lib/cron/routine-presets.ts](../../../lib/cron/routine-presets.ts#L13-L100), [lib/cron/smart-checkin.ts](../../../lib/cron/smart-checkin.ts#L5-L100), [lib/routines/event-routines.ts](../../../lib/routines/event-routines.ts#L17-L100) & [585-684](../../../lib/routines/event-routines.ts#L585-L684), [lib/webhooks/event-triggers.ts](../../../lib/webhooks/event-triggers.ts#L19-L100); chat tools `scheduleTask`, `listMySchedules`, `cancelSchedule` (`UNKNOWN` exact lines in tool files).
- **API routes**: `GET` [/app/api/cron/tick/route.ts](../../../app/api/cron/tick/route.ts#L3-L22); `GET`/`POST` [/app/api/schedules/route.ts](../../../app/api/schedules/route.ts#L17-L85); `PATCH`/`POST`(/`DELETE`? lines 191-215 unread) [/app/api/schedules/[id]/route.ts](../../../app/api/schedules/[id]/route.ts#L31-L190); `GET`/`POST`/`PATCH`/`DELETE` [/app/api/routines/triggers/route.ts](../../../app/api/routines/triggers/route.ts#L23-L147); `POST` [/app/api/webhooks/[source]/route.ts](../../../app/api/webhooks/[source]/route.ts#L7-L70).
- **DB tables**: `"CronJob"` ([schema.ts:129-145](../../../lib/db/schema.ts#L129-L145)), `"BackgroundTask"`, `"RoutineTrigger"`, `"RoutineCheckInState"`, `"RoutineTriggerCursor"`, `"RoutineTriggerProcessedEvent"` ([parity-schema.sql](../../../lib/db/parity-schema.sql#L5-L213), [ensure-parity-schema.ts](../../../lib/db/ensure-parity-schema.ts#L75-L324)).
- **Env vars**: `ROUTINES_ENABLED`, `CRON_SECRET`, `WEBHOOK_TRIGGERS_ENABLED`, `WEBHOOK_HMAC_SECRET`, `WEBHOOK_OWNER_USER_ID`, `POSTGRES_URL`.
- **Hard limits**:
  - Schedules: `cronExpression` 5–64 chars (strictly 5 fields), `prompt <= 4000` ([schedules/route.ts:12-14](../../../app/api/schedules/route.ts#L12-L14)); manual run `generateText(DEFAULT_CHAT_MODEL)` capped at `maxOutputTokens: 900`, `maxRetries: 0`, `AbortSignal.timeout(35_000)`, `lastOutput.slice(0, 4000)` ([schedules/[id]/route.ts:127-150](../../../app/api/schedules/[id]/route.ts#L127-L150)).
  - Smart check-in backoff constants: `ACTIVE_CHAT_SKIP_WINDOW_MS = 20 min`, `SILENT_RUNS_BACKOFF_THRESHOLD = 3`, `MAX_BACKOFF_MULTIPLIER = 8` ([smart-checkin.ts:5-7](../../../lib/cron/smart-checkin.ts#L5-L7)).
  - Webhooks: HMAC secret `>= 16` chars (`timingSafeEqual`, [event-triggers.ts:28-48](../../../lib/webhooks/event-triggers.ts#L28-L48)), body limit `256 KB` (`256 * 1024`, [webhooks/[source]/route.ts:29](../../../app/api/webhooks/[source]/route.ts#L29)), fenced `<= 4000` chars ([event-triggers.ts:83](../../../lib/webhooks/event-triggers.ts#L83)); event trigger `title` 2–180, `promptTemplate` 2–4000 ([routines/triggers/route.ts:14-15](../../../app/api/routines/triggers/route.ts#L14-L15)).
- **UI**: [app/(chat)/routines/page.tsx](../../../app/(chat)/routines/page.tsx#L121-L600) (`routines`, `tasks`, and `vault` tabs).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **Cloud/Vercel cron is dead** (`503`), and when Mac mini worker claims a cron job, it completes with synthetic string output instead of calling the AI model (unlike manual `POST /api/schedules/[id]`).
  - **Webhook rules are hardcoded in the route**: `POST /api/webhooks/[source]` passes a single hardcoded catch-all rule (`eventFilter: "*"`, [webhooks/[source]/route.ts:48-59](../../../app/api/webhooks/[source]/route.ts#L48-L59)) and **never queries `"RoutineTrigger"`** in Postgres; similarly, nothing automatically polls Gmail triggers except manual `action: "poll_now"` on `POST /api/routines/triggers` ([54-64](../../../app/api/routines/triggers/route.ts#L54-L64)).
  - **Security milestone mismatch**: `isRoutinesEnabled()` (`ROUTINES_ENABLED !== "false"`, [routine-presets.ts:52-54](../../../lib/cron/routine-presets.ts#L52-L54)) enables scheduling tools while `/api/cron/tick` still blocks cloud ticks.

---

## 5. Durable memory — **WORKING**

> **Store / vendor & scopes**: Primary store is **Neon Postgres** (`POSTGRES_URL`, [lib/memory/store.ts:526-950](../../../lib/memory/store.ts#L526-L950)) plus an in-memory store for unit tests (`createInMemoryMemoryStore`, [173-242](../../../lib/memory/store.ts#L173-L242)); **no vector DB, embeddings, or Mem0/Zep vendor**. Retrieval uses bilingual EN/TR stem/keyword ranking + pinned-first budgeting. **`behaviour` and `workstream` scopes do NOT exist (`MISSING`)**; instead `"MemoryProfileFact"` stores `category` (`rules | preferences | about_me | family | work | projects`, legacy aliases normalized, [21-36](../../../lib/memory/store.ts#L21-L36)) and teammate visibility (`sharedAcrossBots`, `botSlug`), alongside episodic `"MemoryJournalEntry"` notes.

- **Key files**: [lib/memory/store.ts](../../../lib/memory/store.ts#L1-L950), [lib/memory/bulk-import.ts](../../../lib/memory/bulk-import.ts#L31-L1550), [lib/ai/tools/memory-tools.ts](../../../lib/ai/tools/memory-tools.ts#L1-L80) (`saveProfileFact`, `addJournalEntry`, `recallMemories`), `lib/memory/multi-source-merge.ts` (exact lines `UNKNOWN`).
- **API routes**: `GET`/`POST`/`PUT`/`PATCH`/`DELETE` [/app/api/memory/route.ts](../../../app/api/memory/route.ts#L1-L90); `/api/memory/merge` (`UNKNOWN` exact lines).
- **DB tables**: `"MemoryProfileFact"`, `"MemoryJournalEntry"` ([parity-schema.sql:5-14](../../../lib/db/parity-schema.sql#L5-L14), [ensure-parity-schema.ts:97-120](../../../lib/db/ensure-parity-schema.ts#L97-L120)).
- **Env vars**: `POSTGRES_URL`, `MEMORY_TOOLS_ENABLED` (`!== "false"`, [store.ts:150-152](../../../lib/memory/store.ts#L150-L152)).
- **Hard limits**:
  - Prompt injection caps (`chat/route.ts:355, 665-668`): up to `80` profile facts / `6000` chars via `buildGroupedMemoryPromptBlock` (calls `selectRelevantFactsForPrompt`), and up to `25` fetched / `5` injected / `1600` chars journal notes via `selectRelevantJournalNotesForPrompt` (helper exact lines `UNKNOWN`).
  - Import/API caps: `/api/memory` `maxDuration = 60` ([memory/route.ts:45](../../../app/api/memory/route.ts#L45)), `value <= 2000`, `profile_batch` `1..1000` items ([38, 63-64](../../../app/api/memory/route.ts#L38-L64)), journal `title <= 200`, `body <= 8000` (API, [69-70](../../../app/api/memory/route.ts#L69-L70)) or `<= 4000` (tool), `<= 8` tags ([store.ts:806](../../../lib/memory/store.ts#L806)); parser defaults `maxItems = 250`, sentence `1500` chars ([bulk-import.ts:734-796](../../../lib/memory/bulk-import.ts#L734-L796)).
  - Sensitive filter (`store.ts:547-550, 797-800`): blocks passwords/keys/cards/addresses and Korn Ferry content unless short `10–180` char role/region line (`isAllowedShortKornFerryContextFact`, [bulk-import.ts:507-532](../../../lib/memory/bulk-import.ts#L507-L532)).
- **UI**: [app/(chat)/memory/page.tsx](../../../app/(chat)/memory/page.tsx#L1-L100) (multi-source import/merge UI for ChatGPT/Claude/Gemini/Grok exports, pin/edit/delete, Markdown export).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - `UNIQUE ("userId", "key")` in `"MemoryProfileFact"` omits `"botSlug"` ([ensure-parity-schema.ts:109](../../../lib/db/ensure-parity-schema.ts#L109)), and `upsertProfileFact` only fetches `LIMIT 120` recent rows for semantic dedupe ([store.ts:559-564](../../../lib/memory/store.ts#L559-L564)) and matches on `key` across bots ([570](../../../lib/memory/store.ts#L570)).
  - Explicit `"remember this: ..."` in [chat/route.ts:394-402, 596-604](../../../app/(chat)/api/chat/route.ts#L394-L402) and voice transcript [live-transcript/route.ts:132-140](../../../app/api/voice/live-transcript/route.ts#L132-L140) always sets `sharedAcrossBots: true`, ignoring active scoped teammates.
  - `parity-schema.sql:5-14, 83-84` lacks `"source"`, `"pinned"`, `"learnedAt"` columns that `ensure-parity-schema.ts:97-120` adds (schema drift if parity SQL is run alone).

---

## 6. Skills library — **WORKING**

- **Key files**: [lib/skills/library.ts](../../../lib/skills/library.ts#L15-L120) (`BUILT_IN_SKILLS`: `month-end-close`, `ksa-eosb-audit`, `variance-commentary`, `vibecode-audit`, `firecrawl`); injected into chat system prompt at [app/(chat)/api/chat/route.ts:638-651, 764-766](../../../app/(chat)/api/chat/route.ts#L638-L651).
- **API routes**: `GET` / `POST` / `DELETE` [/app/api/skills/route.ts](../../../app/api/skills/route.ts#L25-L92) (`isOwnerIdentity`).
- **DB tables**: `"SkillEntry"` (`UNIQUE ("userId", "slug")`, [ensure-parity-schema.ts](../../../lib/db/ensure-parity-schema.ts#L75-L324)).
- **Env vars**: `POSTGRES_URL`.
- **Hard limits**: `slug` 2–64 (`[a-z0-9-]+`), `name` 2–120, `description` 4–280, `instructions` 10–2000 ([api/skills/route.ts:12-22](../../../app/api/skills/route.ts#L12-L22)); injected instruction sliced to `2000` chars ([library.ts:108](../../../lib/skills/library.ts#L108)).
- **UI**: [app/(chat)/skills/page.tsx](../../../app/(chat)/skills/page.tsx#L11-L100).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - Chat route loads **at most ONE skill per turn** (`requestedSkillSlug = extractRequestedSkillSlug(...) ?? activeTeammate?.skillSlugs[0]`, [chat/route.ts:638-651](../../../app/(chat)/api/chat/route.ts#L638-L651)), silently ignoring `skillSlugs[1..]` (e.g., built-in `finance-controller` declares `["month-end-close", "variance-commentary"]`, [roster.ts:44](../../../lib/bots/roster.ts#L44)).
  - UI copy only documents `@skill:name` ([skills/page.tsx:87](../../../app/(chat)/skills/page.tsx#L87)) even though `EXPLICIT_SKILL_REGEX` also matches `/skill:<slug>` ([library.ts:100](../../../lib/skills/library.ts#L100)).

---

## 7. Connectors / MCP / plugin install — **PARTIAL**

> **Is there ANY MCP client code?** **No (`MISSING`)**. Neither [package.json:26-118](../../../package.json#L26-L118) nor `lib/` contains `@modelcontextprotocol/sdk`, `@ai-sdk/mcp`, or any plugin loader, and [lib/composio/server.ts:4-6](../../../lib/composio/server.ts#L4-L6) is a stub returning `null`. All connectors are custom `fetch` clients.

- **Key files**:
  - Google Vault auth & health: [lib/connectors/google-vault-auth.ts](../../../lib/connectors/google-vault-auth.ts#L15-L100), [lib/connectors/google-workspace.ts](../../../lib/connectors/google-workspace.ts) (exact lines `UNKNOWN`), [lib/connectors/google-health.ts](../../../lib/connectors/google-health.ts) (`READY_TTL_MS=10m`, `DISABLED_TTL_MS=30s`, `TRANSIENT_TTL_MS=30s`), [lib/ai/tools/google-connectors.ts](../../../lib/ai/tools/google-connectors.ts#L1-L90)
  - Calendar + GitHub: [lib/connectors/calendar-and-github.ts](../../../lib/connectors/calendar-and-github.ts) (`createGithubPendingDraftReview` `430-434`), [lib/ai/tools/calendar-github-connectors.ts](../../../lib/ai/tools/calendar-github-connectors.ts#L29-L128)
  - Firecrawl: [lib/connectors/firecrawl.ts](../../../lib/connectors/firecrawl.ts#L1-L90), `lib/ai/tools/firecrawl.ts` (exact lines `UNKNOWN`)
  - OAuth token capture: `app/(auth)/auth.ts:113-180`, [lib/composio/server.ts](../../../lib/composio/server.ts#L1-L6)
- **API routes**: `GET`/`DELETE` [/app/api/connectors/route.ts](../../../app/api/connectors/route.ts#L24-L100) (lines 101-175 `DELETE`); `/connect/google/start`, `/setup` (`actions.ts` `connectGithubAccount`).
- **DB tables**: `"VaultSecret"` (stores `GOOGLE_CONNECTOR_ACCESS_TOKEN`, `_REFRESH_TOKEN`, `_CLIENT_ID`, `_CLIENT_SECRET`, `GITHUB_CONNECTOR_PAT`).
- **Env vars**: `GOOGLE_CONNECTORS_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CONNECTOR_ENABLED`, `GITHUB_CONNECTOR_PAT`, `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` (`UNKNOWN` exact OAuth var name), `FIRECRAWL_API_KEY`, `SECRET_VAULT_KEY`, `AUTH_SECRET`, `APP_OWNER_EMAIL`.
- **Hard limits**:
  - Health probe cache: ready `10m`, disabled/transient `30s` (`google-health.ts:38-40`).
  - GitHub `maxResults` 1–10, PR review body `1–4000` ([calendar-github-connectors.ts:75, 95](../../../lib/ai/tools/calendar-github-connectors.ts#L75-L95)); Firecrawl search `limit<=10`, `15s`, `6000` chars, scrape `18s` / `14000` chars, map `limit<=40` / `15s`, crawl `limit<=8` / `15s` + 4 polls; Google Workspace mutating endpoints (`/send`, `/trash`, `/delete`, `/merge`) blocked (`sendUpdates=none` enforced on Calendar POST).
- **UI**: [app/(chat)/setup/page.tsx](../../../app/(chat)/setup/page.tsx#L1-L90), `/connect/google` (exact lines `UNKNOWN`); [app/admin/page.tsx](../../../app/admin/page.tsx#L9-L15) is a static stub stating *"External integrations, including Gmail, are disconnected pending security review."*
- **Tests**: [scripts/google-connector-selfcheck.ts](../../../scripts/google-connector-selfcheck.ts), `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **Missing-PAT silent success**: `createGithubPendingDraftReview` returns synthetic `{ status: "approved_dry_run_draft" }` when GitHub PAT is absent instead of `"setup_required"` (`calendar-and-github.ts:430-434`).
  - **Hardcoded personal allowlist**: `OWNER_GOOGLE_TEST_USER_EMAILS = ["<owner address>", "<second address>"]` is hardcoded in [google-vault-auth.ts:22-25](../../../lib/connectors/google-vault-auth.ts#L22-L25).
  - **Firecrawl Vault omission**: `getFirecrawlApiKey` reads `process.env.FIRECRAWL_API_KEY` only ([firecrawl.ts:14-17](../../../lib/connectors/firecrawl.ts#L14-L17)); no Vault fallback or in-app setup input.
  - `/api/connectors` only checks `session.user.type === "guest"` ([connectors/route.ts:26](../../../app/api/connectors/route.ts#L26)), not `isOwnerIdentity`.

---

## 8. Browser + desktop computer use — **PARTIAL**

- **Key files**:
  - Cloud Computer HMAC client & path/SSRF firewall: [lib/cloud-computer/client.ts](../../../lib/cloud-computer/client.ts#L6-L90) (`/workspace` jail, metadata/sudo/tunnel block, RFC1918/link-local/`.ts.net` block)
  - Idle sleep/wake lifecycle: [lib/cloud-computer/lifecycle.ts](../../../lib/cloud-computer/lifecycle.ts#L4-L80)
  - Cloud Computer tools: [lib/ai/tools/cloud-computer.ts](../../../lib/ai/tools/cloud-computer.ts#L100-L175) (`cloudExec`, `cloudWriteFile`, `cloudReadFile`, `cloudExportFileToChat`, `cloudBrowseUrl`, `requestScreenHandoff`)
  - Mac Tailscale `tmux` bridge & policy: [lib/mac-bridge/client.ts](../../../lib/mac-bridge/client.ts#L18-L86), [lib/ai/tools/mac-bridge.ts](../../../lib/ai/tools/mac-bridge.ts#L70-L250) (`macExec`, `macRunAgentCli`), `lib/mac-bridge/policy.ts`
  - Browser subagent simulator: [lib/subagents/browser-agent.ts](../../../lib/subagents/browser-agent.ts#L175-L249)
  - `ops/cloud-computer/*` & `ops/mac-bridge/*` runtime relay/setup files: `UNKNOWN` (probed `relay.ts`, `setup.sh`, `server.mjs`, `deploy.sh`, `install-launchd.sh` do not exist; Code Map notes `ops/mac-bridge/setup-mac-bridge.sh` in UI/error messages at [mac-bridge/client.ts:44](../../../lib/mac-bridge/client.ts#L44)).
- **API routes**: `POST` [/app/api/subagents/browser/route.ts](../../../app/api/subagents/browser/route.ts#L34-L67), `/api/cloud-computer/files`, `/api/cloud-computer/handoff`.
- **DB tables**: `"CloudComputerSession"`, `"PrivateFile"`, `"BackgroundTask"`.
- **Env vars**: `CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET`, `AUTH_SECRET`, `CLOUD_COMPUTER_IDLE_SLEEP_MS`, `MAC_TAILSCALE_HOST`, `POSTGRES_URL`, `SECRET_VAULT_KEY`.
- **Hard limits**:
  - `cloudExec`: `timeoutSec` 2–90s (default 30, fetch `(timeoutSec+25)*1000`ms), stdout `8000` / stderr `4000` chars ([tools/cloud-computer.ts:148-149](../../../lib/ai/tools/cloud-computer.ts#L148-L149)); `cloudWriteFile <= 250_000`; `cloudReadFile <= 16_000`; `cloudExportFileToChat` preview `<= 24_000`; `cloudBrowseUrl` `45_000ms` / `6000` chars.
  - Cloud lifecycle idle timeout: `DEFAULT_CLOUD_IDLE_TIMEOUT_MS = 15 min` (min override `5000ms`, [lifecycle.ts:4, 28-35](../../../lib/cloud-computer/lifecycle.ts#L4-L35)).
  - Mac bridge: `timeoutSec` clamped `3–120` in client / `3–90` in tool ([mac-bridge/client.ts:68](../../../lib/mac-bridge/client.ts#L68), [tools/mac-bridge.ts:73](../../../lib/ai/tools/mac-bridge.ts#L73)), CLI hardcoded `90s` ([241](../../../lib/ai/tools/mac-bridge.ts#L241)), relay fetch timeout `95_000ms` ([mac-bridge/client.ts:70](../../../lib/mac-bridge/client.ts#L70)), stdout `8000` / stderr `4000` ([82-83](../../../lib/mac-bridge/client.ts#L82-L83)).
- **UI**: [components/chat/cloud-computer-card.tsx](../../../components/chat/cloud-computer-card.tsx#L180-L300) (file preview/fullscreen/download, exec/browse/handoff cards).
- **Tests**: [scripts/cloud-computer-selfcheck.ts](../../../scripts/cloud-computer-selfcheck.ts), `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **Fake browser subagent**: `runBrowserSubagentTask` validates domain/CAPTCHA/password policies without executing Playwright or Cloud `/browse` ([browser-agent.ts:175-249](../../../lib/subagents/browser-agent.ts#L175-L249)).
  - **Half-wired sleep/wake**: `cloudExec` calls `ensureAwakeForTask` with NO `onWake` callback ([tools/cloud-computer.ts:131-133](../../../lib/ai/tools/cloud-computer.ts#L131-L133)) and `sleepIdleSessions` is ONLY called by the Mac `launchd` worker (`runPollTick`, [queue-worker.ts:653-657](../../../lib/worker/queue-worker.ts#L653-L657)) — never on Vercel serverless alone.
  - **Asymmetric Mac approval**: `macExec` creates an `"awaiting_approval"` `"BackgroundTask"` without AI SDK `needsApproval: true`, while `macRunAgentCli` on untrusted context returns `{ status: "awaiting_approval" }` without creating any `"BackgroundTask"` ([tools/mac-bridge.ts:86-110, 217-233](../../../lib/ai/tools/mac-bridge.ts#L86-L110)).

---

## 9. Pages / canvas artifacts — **PARTIAL**

> **Exact kinds, enum locations, token cap, and HTML/iframe/download behavior**:
> - **Artifact kind enums**:
>   - DB `"Document"` ([lib/db/schema.ts:89](../../../lib/db/schema.ts#L89)): `["text", "code", "image", "sheet"]` (SQL column physically named `"text"`).
>   - Document API ([app/(chat)/api/document/route.ts:15](../../../app/(chat)/api/document/route.ts#L15)) & Canvas UI registry ([components/chat/artifact.tsx:32-38](../../../components/chat/artifact.tsx#L32-L38)): `["text", "code", "image", "sheet"]`.
>   - Canvas creation handlers ([lib/artifacts/server.ts:99-105](../../../lib/artifacts/server.ts#L99-L105), [create-document.ts:28](../../../lib/ai/tools/create-document.ts#L28)): **`["text", "code", "sheet"]` ONLY** (`image` is excluded; [artifacts/image/server.ts:8-44](../../../artifacts/image/server.ts#L8-L44) only streams `data-imageDelta` without persisting a `"Document"` row).
> - **Artifact generation output token cap**: [lib/ai/artifact-settings.ts:10-32](../../../lib/ai/artifact-settings.ts#L10-L32) sets `maxOutputTokens = premium ? 2048 : 768` (plus `30_000ms` abort timeout, `maxRetries: 0`, `reasoningEffort: "low"`, preflight budget `> (premium ? 32_768 : 3400)` throwing `"chat_context_budget"`).
> - **HTML kind / iframe preview / download**: Canvas `"Document"` has **NO `html` kind**. Single-file HTML + Apache ECharts dashboards are produced separately by `buildHtmlPageOrDashboard` ([lib/ai/tools/visual-studio.ts:478-532](../../../lib/ai/tools/visual-studio.ts#L478-L532)), saved encrypted in `"PrivateFile"` (`/api/files/<token>?disposition=inline|attachment`) + Cloud VM `/workspace/*.html`, and rendered inside [components/chat/cloud-computer-card.tsx:229-299](../../../components/chat/cloud-computer-card.tsx#L229-L299) with an **inline & fullscreen `<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox">`** and **Download link** (`?disposition=attachment`). Public read-only sharing uses `"PublishedPage"` ([lib/share/published-pages.ts:6-46](../../../lib/share/published-pages.ts#L6-L46), [app/share/[token]/page.tsx:5-81](../../../app/share/[token]/page.tsx#L5-L81)) supporting `["openui","fixture","weather","document","summary"]` (`14d` TTL, strips `<script>` & `<iframe>`). Interactive diagrams use `createExcalidrawDiagram` ([lib/ai/tools/excalidraw-diagram.ts:34-80](../../../lib/ai/tools/excalidraw-diagram.ts#L34-L80), exports PNG/SVG/`.excalidraw`), and structured cards use OpenUI ([lib/openui/attach.ts](../../../lib/openui/attach.ts)).

- **Key files**: [lib/artifacts/server.ts](../../../lib/artifacts/server.ts#L15-L105), [artifacts/text/server.ts](../../../artifacts/text/server.ts), [artifacts/code/server.ts](../../../artifacts/code/server.ts), [artifacts/sheet/server.ts](../../../artifacts/sheet/server.ts), [artifacts/image/server.ts](../../../artifacts/image/server.ts#L8-L44), [lib/ai/artifact-settings.ts](../../../lib/ai/artifact-settings.ts#L5-L33), [lib/ai/tools/create-document.ts](../../../lib/ai/tools/create-document.ts#L17-L90), [edit-document.ts](../../../lib/ai/tools/edit-document.ts#L12-L100), [update-document.ts](../../../lib/ai/tools/update-document.ts#L14-L78), `requestSuggestions`, [visual-studio.ts](../../../lib/ai/tools/visual-studio.ts#L478-L565), [excalidraw-diagram.ts](../../../lib/ai/tools/excalidraw-diagram.ts#L34-L80), [lib/files/store.ts](../../../lib/files/store.ts#L38-L80).
- **API routes**: `GET`/`POST`/`DELETE` [/app/(chat)/api/document/route.ts](../../../app/(chat)/api/document/route.ts#L19-L160), `/api/suggestions`, `/api/share`, [/app/share/[token]/page.tsx](../../../app/share/[token]/page.tsx#L1-L81), `/api/files/[token]`.
- **DB tables**: `"Document"`, `"Suggestion"`, `"PublishedPage"`, `"PrivateFile"`.
- **Env vars**: `SECRET_VAULT_KEY`, `AUTH_SECRET`, `APP_OWNER_EMAIL`, `CLOUD_COMPUTER_RELAY_URL`, `POSTGRES_URL`, plus active model env vars.
- **Hard limits**: Canvas output `2048` (`premium`) / `768`, timeout `30s` ([artifact-settings.ts:11, 27](../../../lib/ai/artifact-settings.ts#L11-L27)); `buildHtmlPageOrDashboard` `bodyHtml<=80_000`, `fullHtml<=120_000`, `optionJson<=64_000`, `<=10` charts, `<=16` KPIs ([visual-studio.ts:500-529](../../../lib/ai/tools/visual-studio.ts#L500-L529)); Excalidraw `elementsJson<=64_000`, `mermaidFallback<=16_000` ([excalidraw-diagram.ts:50, 58](../../../lib/ai/tools/excalidraw-diagram.ts#L50-L58)); `PublishedPage` `ttl = 14d`, text `<=8000` chars ([published-pages.ts:46, 78](../../../lib/share/published-pages.ts#L46-L78)).
- **UI**: [components/chat/artifact.tsx](../../../components/chat/artifact.tsx#L32-L60), [artifacts/code/client.tsx](../../../artifacts/code/client.tsx#L19-L100) (Pyodide v0.23.4 execution loaded in [layout.tsx:16-19](../../../app/(chat)/layout.tsx#L16-L19)), [artifacts/image/client.tsx](../../../artifacts/image/client.tsx#L6-L76), [cloud-computer-card.tsx](../../../components/chat/cloud-computer-card.tsx#L214-L300).
- **Tests**: `tests/e2e/api.test.ts` (partial read), `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - `Document` DB schema uses physical SQL column name `"text"` for `kind` ([schema.ts:89](../../../lib/db/schema.ts#L89)).
  - `POST /api/document` throws `not_found:document` instead of `unauthorized:document` when unauthenticated ([document/route.ts:64-66](../../../app/(chat)/api/document/route.ts#L64-L66)); `DELETE /api/document` crashes with `TypeError` on missing doc before checking `if (!document)` ([139-141](../../../app/(chat)/api/document/route.ts#L139-L141)).
  - Canvas `text`/`code`/`sheet` artifacts cannot render HTML previews; `image` has no `"Document"` server save handler and `2048` max output tokens truncates long documents/scripts.

---

## 10. Image / video generation — **PARTIAL**

- **Key files**: [lib/media/media-studio.ts](../../../lib/media/media-studio.ts#L25-L88) & [400-494](../../../lib/media/media-studio.ts#L400-L494), [lib/ai/tools/generate-media.ts](../../../lib/ai/tools/generate-media.ts#L46-L90) (`generateImageAsset`, `generateVideoClip` with `needsApproval: true`), [artifacts/image/server.ts](../../../artifacts/image/server.ts#L8-L44).
- **API routes**: `POST` [/app/api/media/generate/route.ts](../../../app/api/media/generate/route.ts#L16-L88) (note auth checks `type === "guest"` only, not `isOwnerIdentity`).
- **DB tables**: `"ModelUsage"`, `"BackgroundTask"`, `"PrivateFile"`, `"VaultSecret"`.
- **Env vars**: `MEDIA_STUDIO_ENABLED` (`!== "false"`), `GEMINI_IMAGEN_MODEL` (default `imagen-4.0-generate-001`), `GEMINI_VEO_MODEL` (default `veo-2.0-generate-001`), `GEMINI_API_KEY`, `GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, `SECRET_VAULT_KEY`, `AUTH_SECRET`, `POSTGRES_URL`.
- **Hard limits**: Prompt `3..1600` chars ([api/media/generate/route.ts:12](../../../app/api/media/generate/route.ts#L12)); rejects `3.x`/`3.8` model names ([media-studio.ts:46-63](../../../lib/media/media-studio.ts#L46-L63)); `IMAGE_RESERVE_USD = 0.04` ($0 on Vertex), `VIDEO_RESERVE_USD = 0.35` ([32-33](../../../lib/media/media-studio.ts#L32-L33)); aspect ratios `1:1|16:9|9:16|4:3` (video normalized to `9:16|16:9`, [generate/route.ts:70-71](../../../app/api/media/generate/route.ts#L70-L71)).
- **UI**: `imageArtifact` side panel ([artifacts/image/client.tsx](../../../artifacts/image/client.tsx#L6-L76)) + signed `/api/files/<token>` URL.
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **Veo never runs live in production**: `generateVideoWithVeo` ignores `vertexEnabled()`, requires `GEMINI_API_KEY`, and **only calls `predictLongRunning` inside `if (opts.fetchImpl)`** ([media-studio.ts:421](../../../lib/media/media-studio.ts#L421))! Real callers omit `fetchImpl`, get fake `operations/veo-staged-*` ([419](../../../lib/media/media-studio.ts#L419)), leave `"BackgroundTask"` stuck `"running"` forever (`"routed ... to Google API / Cloud Run poller"`, [466-467](../../../lib/media/media-studio.ts#L466-L467)) with zero poller implemented.
  - **Ledger misattribution**: Media reserves as `HYDROGEN` ([412](../../../lib/media/media-studio.ts#L412)) and settles fallback Imagen / all Veo calls under `LUNA` (`gpt-6-luna`) ([441, 482](../../../lib/media/media-studio.ts#L441-L482)).

---

## 11. Voice memos + live voice — **WORKING**

- **Key files**:
  - STT memo transcription: [lib/voice/voice-service.ts](../../../lib/voice/voice-service.ts#L15-L210)
  - Live Voice protocol & 24 tool declarations + `handOffToTextAgent`: [lib/voice/live-protocol.ts](../../../lib/voice/live-protocol.ts#L8-L85) & [694-742](../../../lib/voice/live-protocol.ts#L694-L742)
  - Token minting, context hydration, text-agent handoff: [lib/voice/live-session.ts](../../../lib/voice/live-session.ts#L40-L100) & [527-626](../../../lib/voice/live-session.ts#L527-L626), [lib/voice/text-agent-handoff.ts](../../../lib/voice/text-agent-handoff.ts#L55-L100)
- **API routes**: `POST` [/app/api/voice/transcribe/route.ts](../../../app/api/voice/transcribe/route.ts#L101-L116), `POST` [/app/api/voice/live-session/route.ts](../../../app/api/voice/live-session/route.ts#L101-L178), `POST` [/app/api/voice/live-tool/route.ts](../../../app/api/voice/live-tool/route.ts#L101-L161), `POST` [/app/api/voice/live-transcript/route.ts](../../../app/api/voice/live-transcript/route.ts#L101-L216).
- **DB tables**: `"Chat"`, `"Message_v2"`, `"MemoryProfileFact"`, `"MemoryJournalEntry"`, `"VaultSecret"`, `"User"`, `"BotProfile"`, `"OwnerAssistantSettings"`, `"ToolApprovalRule"`.
- **Env vars**: `VOICE_ENABLED`, `GEMINI_LIVE_MODEL` (default `gemini-3.8-live`), `GEMINI_LIVE_VOICE` (default `Kore`), `GEMINI_API_KEY`, `OPENAI_VOICE_API_KEY`, `GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, `APP_OWNER_NAME`.
- **Hard limits**:
  - STT memo: `MAX_VOICE_MEMO_BYTES = 10 MB` ([voice-service.ts:15](../../../lib/voice/voice-service.ts#L15)), MIME `audio/{webm,ogg,mp4,mpeg,wav,x-m4a}` (`mp3`/`m4a` normalized, [80-85](../../../lib/voice/voice-service.ts#L80-L85)), `25_000ms` timeout, Vertex `gemini-4-hydrogen` (`locations/global`, `maxOutputTokens: 2048`, `thinkingLevel: "LOW"`).
  - Live Voice: `16 kHz` PCM in / `24 kHz` out, `40ms` (`640`-sample / `1280`-byte) frames, `LIVE_VAD` (`START_SENSITIVITY_LOW`, `END_SENSITIVITY_HIGH`, `prefixPaddingMs: 300`, `silenceDurationMs: 550`, [live-protocol.ts:8-12, 735-741](../../../lib/voice/live-protocol.ts#L8-L12)), ephemeral token TTL `30 min` (`newSessionExpireTime` `90s`, `uses: 1`, [live-session.ts:536, 580-588](../../../lib/voice/live-session.ts#L536-L588)); hydrated with `20` recent turns / `6000` chars + `80` memory facts / `6000` chars ([live-session/route.ts:123-141](../../../app/api/voice/live-session/route.ts#L123-L141)).
- **UI**: Integrated voice controls in chat composer/components (`components/chat/*`, exact client file lines `UNKNOWN`).
- **Tests**: [scripts/live-voice-selfcheck.ts](../../../scripts/live-voice-selfcheck.ts), `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - `transcribeVoiceMemo` skips Vault key resolution completely whenever `!opts.vaultStore && vertexEnabled()` ([voice-service.ts:153-194](../../../lib/voice/voice-service.ts#L153-L194)), so it **never falls back** to `GEMINI_API_KEY` or `OPENAI_VOICE_API_KEY` (`gpt-4o-mini-transcribe`) when Vertex fails.
  - Vertex Live WebSocket omits `behavior: "NON_BLOCKING"` on tool declarations ([live-protocol.ts:706](../../../lib/voice/live-protocol.ts#L706)).

---

## 12. Channels — **PARTIAL**

- **Key files**: [lib/telegram.ts](../../../lib/telegram.ts#L3-L75) (`sendMessage`, `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getBotInfo`), [lib/telegram-hardened.ts](../../../lib/telegram-hardened.ts#L9-L95) & [160-251](../../../lib/telegram-hardened.ts#L160-L251); `draftOutboundMessage` ([lib/ai/tools/draft-outbound.ts](../../../lib/ai/tools/draft-outbound.ts#L5-L64)) for Slack/Telegram/Webhook/email preview only.
- **API routes**: `POST` [/app/api/telegram-webhook/route.ts](../../../app/api/telegram-webhook/route.ts), `POST` [/app/api/telegram/link/route.ts](../../../app/api/telegram/link/route.ts#L4-L26), `GET` [/app/api/telegram/status/route.ts](../../../app/api/telegram/status/route.ts#L4-L18), `POST` [/app/api/telegram/unlink/route.ts](../../../app/api/telegram/unlink/route.ts#L4-L12).
- **DB tables**: `"User"` (`telegramChatId`, `telegramLinkToken`, `telegramLinkTokenExpiresAt`, [schema.ts:25-27](../../../lib/db/schema.ts#L25-L27)), `"TelegramTurn"` ([149-157](../../../lib/db/schema.ts#L149-L157)), `"BackgroundTask"`.
- **Env vars**: `TELEGRAM_WEBHOOK_ENABLED` (`=== "true"`), `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`.
- **Hard limits**: Webhook secret `>= 16` chars timing-safe check ([telegram-hardened.ts:19-25](../../../lib/telegram-hardened.ts#L19-L25)); signed `callback_data` `<= 60` bytes (`tg-approval-v1:{a|d}:{uuid32}:{digest8}:{sig16}`, [44-59](../../../lib/telegram-hardened.ts#L44-L59)); inbound text fenced `<= 2000` chars ([236](../../../lib/telegram-hardened.ts#L236)); deep-link token `expiresInMinutes: 10` ([telegram/link/route.ts:24](../../../app/api/telegram/link/route.ts#L24)).
- **UI**: Account settings / Usage page (`app/(chat)/usage/page.tsx`, exact Telegram card line numbers `UNKNOWN`).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **No Slack, WhatsApp, or Discord inbound/outbound delivery**: `draftOutboundMessage` has `deliveryMode: "dry_run_no_live_connector"` ([draft-outbound.ts:10](../../../lib/ai/tools/draft-outbound.ts#L10)).
  - **Signed approval buttons enqueue rather than execute**: Telegram approval transitions `"awaiting_approval"` -> `"queued"` ([telegram-hardened.ts:196-201](../../../lib/telegram-hardened.ts#L196-L201)), relying on the local worker (which only writes synthetic output). `telegram/link` checks `type === "guest"` instead of `isOwnerIdentity` ([telegram/link/route.ts:6](../../../app/api/telegram/link/route.ts#L6)).

---

## 13. Approvals / auto-review for sends and spends — **WORKING**

- **Key files**: [lib/safety/action-review.ts](../../../lib/safety/action-review.ts#L4-L100) (`reviewActionRisk`, canonical SHA-256 `computeActionDigest`), [lib/safety/approval-preferences.ts](../../../lib/safety/approval-preferences.ts#L7-L90) & [690-784](../../../lib/safety/approval-preferences.ts#L690-L784) (`applyOwnerPoliciesToToolSet`, `ToolExecutionJournal` idempotency across server restarts), [lib/safety/untrusted-content.ts](../../../lib/safety/untrusted-content.ts#L22-L100), [lib/ai/tools/draft-outbound.ts](../../../lib/ai/tools/draft-outbound.ts#L22-L75).
- **API routes**: `GET`/`PUT`/`POST`/`DELETE` [/app/api/settings/approvals/route.ts](../../../app/api/settings/approvals/route.ts#L16-L100) (`type !== "guest"`).
- **DB tables**: `"OwnerAssistantSettings"`, `"ToolApprovalRule"` (`always_allow | never_allow`), `"ToolExecutionJournal"` (`UNIQUE ("chatId", "toolCallId")`), `"BackgroundTask"`.
- **Env vars**: `POSTGRES_URL`.
- **Hard limits**: Modes `ask_every_time | draft_without_asking`; prompt-injection check overrides auto-allow on suspicious args ([approval-preferences.ts:87-90](../../../lib/safety/approval-preferences.ts#L87-L90)); `UNSENT_DRAFT_TOOLS` limited to 4 draft-only tools ([33-38](../../../lib/safety/approval-preferences.ts#L33-L38)); `SIDE_EFFECT_GUARDED_TOOLS` covers 12 tools ([40-53](../../../lib/safety/approval-preferences.ts#L40-L53)).
- **UI**: Embedded in [app/(chat)/usage/page.tsx](../../../app/(chat)/usage/page.tsx#L155-L200) (controls `approvalMode`, per-tool rules, `uiLocale`); interactive approval cards in chat (`editedDraftApprovalSchema`, [chat/schema.ts:29-34](../../../app/(chat)/api/chat/schema.ts#L29-L34)).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - `always_allow` on `cloudExec` / `macExec` removes the AI SDK prompt (`needsApproval: false`), yet their internal `execute` functions still run `classifyCloudCommand`/`classifyMacCommand` and return `{ status: "awaiting_approval" }` ([tools/cloud-computer.ts:111-128](../../../lib/ai/tools/cloud-computer.ts#L111-L128), [tools/mac-bridge.ts:86-110](../../../lib/ai/tools/mac-bridge.ts#L86-L110)).
  - **No automatic financial spend blocking**: `ModelUsage` ledger is informational-only (`reserveUsd = 0` for active models, see Section A).

---

## 14. Vault for secrets — **WORKING**

- **Key files**: [lib/vault/secret-vault.ts](../../../lib/vault/secret-vault.ts#L11-L95) (HKDF-SHA256 key derivation with `"assistant-parity-vault-v1"`, AES-256-GCM 12-byte IV, AAD `${userId}:${NORMALIZED_NAME}`, fallback decryption across `SECRET_VAULT_KEY` / `AUTH_SECRET`).
- **API routes**: `GET` / `POST` / `DELETE` [/app/api/vault/route.ts](../../../app/api/vault/route.ts#L21-L100) (`isOwnerIdentity`).
- **DB tables**: `"VaultSecret"` (`UNIQUE ("userId", "name")`, [ensure-parity-schema.ts](../../../lib/db/ensure-parity-schema.ts#L75-L324)).
- **Env vars**: `SECRET_VAULT_KEY`, `AUTH_SECRET`, `POSTGRES_URL`, `APP_OWNER_EMAIL`.
- **Hard limits**: Master key `>= 32` chars ([secret-vault.ts:59-61](../../../lib/vault/secret-vault.ts#L59-L61)); `POST` `name` 2–120 (`/^[A-Za-z0-9._-]+$/`), `provider` 1–64, `plaintext` 1–8192 chars ([api/vault/route.ts:11-18](../../../app/api/vault/route.ts#L11-L18)).
- **UI**: No standalone `/vault` page; managed inside [app/(chat)/routines/page.tsx](../../../app/(chat)/routines/page.tsx#L133-L144) (`tab === "vault"`).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - `POST /api/vault` error message mentions `"SECRET_VAULT_KEY is not configured"` even though `isVaultConfigured()` also accepts `AUTH_SECRET` ([api/vault/route.ts:52-55](../../../app/api/vault/route.ts#L52-L55), [secret-vault.ts:50-55](../../../lib/vault/secret-vault.ts#L50-L55)).

---

## 15. Multi-agent teammates — **PARTIAL**

- **Key files**: [lib/bots/roster.ts](../../../lib/bots/roster.ts#L22-L100) & [256-355](../../../lib/bots/roster.ts#L256-L355) (3 built-ins: `chief-of-staff` -> `gemini-4-hydrogen`, `finance-controller` -> `gemini-4-neon`, `vibecoder` -> `gemini-4-neon`); wired into chat via `@bot:<slug>` / `selectedBotSlug` ([chat/route.ts:309-313, 572-574, 583-591, 634-657](../../../app/(chat)/api/chat/route.ts#L572-L591)) and Live Voice (`live-session/route.ts:130-150`).
- **API routes**: `GET` / `POST` / `DELETE` [/app/api/bots/route.ts](../../../app/api/bots/route.ts#L22-L74).
- **DB tables**: `"BotProfile"` (`DEFAULT 'gpt-6-luna'` on `"defaultModel"` column, [parity-schema.sql:93](../../../lib/db/parity-schema.sql#L93), [ensure-parity-schema.ts:191](../../../lib/db/ensure-parity-schema.ts#L191)), `"ChatBotBinding"` (`chatId` PK — orphaned in code), `"MemoryProfileFact"`.
- **Env vars**: `POSTGRES_URL`.
- **Hard limits**: `slug` 2–64, `name` 1–80, `description` 0–240, `soul` 4–4000, `skillSlugs <= 8` items, `defaultModel` enum `["gemini-4-hydrogen", "gemini-4-neon"]` ([api/bots/route.ts:8-20](../../../app/api/bots/route.ts#L8-L20)).
- **UI**: [app/(chat)/teammates/page.tsx](../../../app/(chat)/teammates/page.tsx#L25-L120) (`localStorage` key `assistant-active-bot`, syncs `document.cookie` `chat-model-manual-v2`).
- **Tests**: `tests/security/*.test.ts` (`UNKNOWN` filenames).
- **Gaps / Bugs**:
  - **`ChatBotBinding` table is dead code**: Created in DB schema, never queried or updated by [chat/route.ts](../../../app/(chat)/api/chat/route.ts) or [roster.ts](../../../lib/bots/roster.ts); per-chat binding relies purely on client `selectedBotSlug` or inline `@bot:<slug>`.
  - **UI drops skills**: [teammates/page.tsx:102](../../../app/(chat)/teammates/page.tsx#L102) hardcodes `skillSlugs: []` on create, and `/api/bots` checks `type === "guest"` ([api/bots/route.ts:24, 34, 59](../../../app/api/bots/route.ts#L24-L59)) instead of `isOwnerIdentity`. `"BotProfile"` DB default `'gpt-6-luna'` is stale.

---

## Section A. Model routing as implemented

### Registered Models, Transports, and Required Env Vars

| Model ID | Transport / Lane | Status in Prod | Env Var Names Required | Sources |
|---|---|---|---|---|
| `gemini-4-hydrogen` | Vertex AI SSE (`:streamGenerateContent?alt=sse`, `global`/`us`/`eu`) | Default (`low` effort) | `GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, `VERCEL_OIDC_TOKEN` (or `x-vercel-oidc-token` header), `GOOGLE_VERTEX_LOCATION`, `VERTEX_UPSTREAM_TIMEOUT_MS` (`35_000`) | [models.ts:1, 31-37](../../../lib/ai/models.ts#L31-L37), [vertex-auth.ts:35-88](../../../lib/ai/vertex-auth.ts#L35-L88), [vertex-model.ts:653-693](../../../lib/ai/vertex-model.ts#L653-L693) |
| `gemini-4-neon` | Vertex AI SSE (`:streamGenerateContent?alt=sse`, `global`) | Auto-escalated & selectable (`high` / tool `medium`) | Same as above; `VERTEX_UPSTREAM_TIMEOUT_MS` default `55_000` | [models.ts:2, 39-45](../../../lib/ai/models.ts#L39-L45), [vertex-model.ts:685](../../../lib/ai/vertex-model.ts#L685) |
| `claude-haiku-5.5` | Cloud VM Bridge -> GitHub Copilot SDK (`/copilot/chat`) | Fallback only (after Vertex fails) | `CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET` or `AUTH_SECRET`, `COPILOT_GITHUB_TOKEN` or `GH_TOKEN` | [models.ts:3, 84](../../../lib/ai/models.ts#L3-L84), [catalog.ts:79, 115-117](../../../lib/ai/routing/catalog.ts#L115-L117), [copilot-vm-model.ts:495-558](../../../lib/ai/copilot-vm-model.ts#L495-L558) |
| `gpt-6-luna`, `gpt-6.1-terra` | OpenAI Responses API / Gateway | Synthetic CI fixture only (`isSyntheticSdk7FixtureMode`) | `OPENAI_API_USAGE_ENABLED`, `OPENAI_API_KEY`, `AI_GATEWAY_USAGE_ENABLED`, `GROQ_API_KEY` | [models.ts:50-64](../../../lib/ai/models.ts#L50-L64), [providers.ts:22-36](../../../lib/ai/providers.ts#L22-L36), [catalog.ts:102-127](../../../lib/ai/routing/catalog.ts#L102-L127) |
| `openai/gpt-oss-20b`, `openai/gpt-oss-120b` | Legacy Groq (`lib/ai/groq-model.ts`) | Synthetic CI fixture only | `CHAT_PROVIDER`, `ENABLE_LEGACY_GROQ`, `GROQ_API_KEY`, `VERIFIED_GROQ_MODELS` | [models.ts:65-79](../../../lib/ai/models.ts#L65-L79), [providers.ts:37-49](../../../lib/ai/providers.ts#L37-L49), [catalog.ts:106-111](../../../lib/ai/routing/catalog.ts#L106-L111) |
| `claude-haiku-4.5` | Display alias only | Unused alias | None (`MODEL_DISPLAY_NAMES` map only) | [models.ts:81-86](../../../lib/ai/models.ts#L81-L86) |
| `imagen-4.0-generate-001`, `veo-2.0-generate-001`, `gemini-3.8-live` | Media / Live Voice | Active media & voice lanes | `GEMINI_IMAGEN_MODEL`, `GEMINI_VEO_MODEL`, `GEMINI_LIVE_MODEL`, `GEMINI_API_KEY` / Vertex WIF | [media-studio.ts:25-65](../../../lib/media/media-studio.ts#L25-L65), [live-protocol.ts:18](../../../lib/voice/live-protocol.ts#L18) |

*(Internal details of `lib/ai/groq-model.ts` (14 lines), `lib/ai/routing/gateway.ts`, and `lib/ai/model-runtime.ts:91-258` not quoted verbatim before compaction are `UNKNOWN` here.)*

- **Default, Escalation & Fallbacks**:
  - `getModelAvailability()` ([app/(chat)/api/models/route.ts:9](../../../app/(chat)/api/models/route.ts#L9)) resolves `DEFAULT_CHAT_MODEL` (`gemini-4-hydrogen`) + `ESCALATED_RESEARCH_MODEL` (`gemini-4-neon`). When `selectedChatModel === "auto"`, [chat/route.ts:285-290](../../../app/(chat)/api/chat/route.ts#L285-L290) sets `availability.defaultModelId ?? availability.models[0].id` (Hydrogen).
  - Auto-escalation ([escalation.ts:40-164](../../../lib/ai/escalation.ts#L40-L164)): promotes `gemini-4-hydrogen -> gemini-4-neon` when `delegateTask`/`cloudExec`/`macRunAgentCli` is matched, visual creation (`buildHtmlPageOrDashboard`, `createExcalidrawDiagram`, `generateInfographic`) is detected, or `HARD_OR_RESEARCH_PATTERN` matches (`research`, `compare`, `analyze`, `architecture`, Turkish equivalents) — never solely for `webSearch`.
  - Fallback chain (`fallbackTargetFor` in [routing/model.ts:133-176](../../../lib/ai/routing/model.ts#L133-L176)): `HYDROGEN` -> on `rate` (429) switches to `NEON` (separate quota pool), else `COPILOT_HAIKU` (`claude-haiku-5.5`); `NEON` -> `COPILOT_HAIKU` (or `HYDROGEN` on `rate` if Copilot unavailable). Same-model retry (`mayRetryVertexSameModel`, [policy.ts:367-391](../../../lib/ai/routing/policy.ts#L367-L391)) allows `1` retry on `transient`/`rate` if not timeout (`VertexTimeoutError`), permanent error, `exposed`, or `toolBoundary`. Copilot fallback (`mayFallbackFromVertexToCopilot`, [policy.ts:442-469](../../../lib/ai/routing/policy.ts#L442-L469)) fires pre-exposure on any error except `cancelled | work_boundary | context | tool | spend`.
  - **Concrete bugs in routing**:
    1. **False context error above 272k**: [routing/model.ts:355-363](../../../lib/ai/routing/model.ts#L355-L363) throws `ModelFailure("context")` whenever `inputTokenBound(...) > 272_000`, despite `catalog.ts:23, 32` declaring `contextWindow: 1_000_000` for Hydrogen/Neon (and `200_000` for Haiku).
    2. **Work-boundary deadlock on fallback**: Copilot adapter calls `assertNoKornFerryDataForGoogle(params.prompt)` ([copilot-vm-model.ts:511](../../../lib/ai/copilot-vm-model.ts#L511)), and `work_boundary` forbids fallback anyway.
    3. **Direct Copilot blocked + slow Vertex-down fallback**: [providers.ts:55-58](../../../lib/ai/providers.ts#L55-L58) rejects `!isVertexModel(modelId)` upfront; if Vertex is unconfigured (`!vertexEnabled() && copilotFallbackEnabled()`), `createRoutedModel` starts on Vertex, fails, retries once (`120ms`), and only then falls back to Copilot.
- **Per-Chat Model & Reasoning Effort Selection**:
  - Model picker ([multimodal-input.tsx:716-804](../../../components/chat/multimodal-input.tsx#L716-L804), [model-picker.ts:33-90](../../../lib/ai/model-picker.ts#L33-L90)) lets user pick Auto/Hydrogen vs Neon per turn (`chat-model-manual-v2` cookie).
  - **Reasoning effort has NO UI control**: Resolved server-side in `resolveTurnModelAndEffort` (`hydrogen` -> `low`; `neon` -> `high`, or `medium` on tool turns unless `prove|theorem|root cause` matches without `webSearch`, [escalation.ts:110-157](../../../lib/ai/escalation.ts#L110-L157)). Vertex maps effort to `LOW|MEDIUM|HIGH|XHIGH` + adds thinking headroom `1024|4096|8192` capped at `32_768`, omitting `thinkingConfig` if any historical `functionCall` lacks `thoughtSignature` ([vertex-model.ts:540-581](../../../lib/ai/vertex-model.ts#L540-L581)).
- **Internal Budgets, Ledgers & Rate Limits**:
  - `createUsageLedger` ([ledger.ts:51-92](../../../lib/ai/routing/ledger.ts#L51-L92)): **never blocks**, logs `reservedUsd = 0` & `input: 0, output: 0` catalog prices ([catalog.ts:17-44](../../../lib/ai/routing/catalog.ts#L17-L44)) to `"ModelUsage"` (`"App token logs"` + the GCP Cloud Billing/BigQuery read cached 1h in [vertex-cloud-usage.ts:8-60](../../../lib/billing/vertex-cloud-usage.ts#L8-L60) & `/app/(chat)/usage/page.tsx`).
  - Prompt/response budgets: `inferenceBudget: 65_536`, `outputLimit: 8192` (`catalog.ts:24-43`); fallback Groq budgets `GROQ_REQUEST_BUDGET = 7200`, `GROQ_TOOL_TURN_BUDGET = 3600`, `DEFAULT_REPLY_TOKENS = 768` ([budget.ts:40-56](../../../lib/ai/context/budget.ts#L40-L56)); `WEB_SEARCH_MAX_CALLS = 8` ([catalog.ts:74](../../../lib/ai/routing/catalog.ts#L74), [model.ts:584](../../../lib/ai/routing/model.ts#L584)); `entitlements.ts:8-13` defines `maxMessagesPerHour: 10` (both `guest` & `regular`); Redis IP rate limit `MAX_MESSAGES = 100 / 1h` in production (`rl:ip:*`, [ratelimit.ts:13-17](../../../lib/ratelimit.ts#L13-L17)). *(Whether `entitlements.ts` is enforced in `chat/route.ts` lines `175-269` is `UNKNOWN` without re-reading that unread-in-window slice.)*

---

## Section B. Error handling and limits in the chat route

### 1. Generic Fallback Message & Error Classes Mapped to It

Exact code in [lib/ai/context/errors.ts:120-134](../../../lib/ai/context/errors.ts#L120-L134):

```ts
120:   const code = classifyModelError(error);
121:   if (code === "size") { ... }
126:   if (code === "rate") { ... }
131:   return tr
132:     ? "Yanıt şu anda tamamlanamadı. Mesajın kayıtlı — yeniden denemek için aşağıdaki düğmeye dokun."
133:     : "Couldn't finish this reply right now. Your message is saved — tap Retry response below to try again.";
134: }
```

Every error reaches lines `131–133` **unless** `safeModelError` matches one of: `ModelFailure` / regex `work_boundary | billing | auth | context | rate` ([errors.ts:74-119](../../../lib/ai/context/errors.ts#L74-L119)), HTTP `413` / size message ([30-35](../../../lib/ai/context/errors.ts#L30-L35)), or HTTP `429` / rate-limit message ([38-43](../../../lib/ai/context/errors.ts#L38-L43)). Thus all of these map to `"Couldn't finish this reply right now..."`:
- `ModelFailure("transient" | "structured" | "cancelled" | "tool" | "unavailable" | "spend")` ([policy.ts:1-12](../../../lib/ai/routing/policy.ts#L1-L12)).
- `TimeoutError`, `VertexTimeoutError` (`vertex_timeout`), `AbortError`, HTTP `408`, HTTP `500–599`, `finish_error`, `finish_length` ([policy.ts:251-284](../../../lib/ai/routing/policy.ts#L251-L284), [model.ts:590-605](../../../lib/ai/routing/model.ts#L590-L605)).
- Network/stream errors: `ECONNRESET`, `ECONNREFUSED`, `ETIMEDOUT`, `EPIPE`, `ENOTFOUND`, `EAI_AGAIN`, `UND_ERR_*`, `vertex_empty_stream`, `empty_stream`, `stream_ended_without_finish`, `copilot_empty_stream`, `copilot_bridge_unreachable`, `TypeError`/`FetchError` fetch failures ([policy.ts:96-114, 153-169](../../../lib/ai/routing/policy.ts#L96-L169)), `CopilotHttpError` (when non-413/429, [copilot-vm-model.ts:548-552](../../../lib/ai/copilot-vm-model.ts#L548-L552)).
- HTTP `400`, `404`, `422`, `INVALID_ARGUMENT`/`SAFETY`/etc., AND **bug**: non-`ModelFailure` raw `401`/`403`/`402` errors whose messages lack `model_auth`/`model_billing` keywords (since `classifyModelError` only separates `"size"` and `"rate"`).

### 2. Stream-Resume Path (`REDIS_URL`, `resumable-stream`)

- Write side ([chat/route.ts:1372-1396](../../../app/(chat)/api/chat/route.ts#L1372-L1396)): when `REDIS_URL` is non-empty, `consumeSseStream` calls `createStreamId({ streamId, chatId })` (PG `"Stream"` table) and `streamContext.createNewResumableStream(streamId, () => sseStream)` (`resumable-stream`, `keyPrefix: "eph-stream"` at [224-240]).
- Resume side ([app/(chat)/api/chat/[id]/stream/route.ts:17-100](../../../app/(chat)/api/chat/[id]/stream/route.ts#L17-L100)): checks `getStreamContext()`, auth/chat ownership, takes `streamIds.at(-1)`, and calls `await streamContext.resumeExistingStream(recentStreamId)` ([52](../../../app/(chat)/api/chat/[id]/stream/route.ts#L52)). If Redis already finished/evicted, falls back to DB `"Message_v2"` ONLY when `mostRecentMessage.role === "assistant"` AND `ageSeconds <= 15` ([62-74](../../../app/(chat)/api/chat/[id]/stream/route.ts#L62-L74)).
- **Bug**: Line `52` has no `try/catch` around `resumeExistingStream` (a transient Redis error crashes resume with `500`), and streams older than `15s` at fallback receive `204` empty response.

### 3. Timeouts, Step Caps, and `safeModelError` Call Sites in `chat/route.ts`

- **Timeouts**: `maxDuration = 180`s ([chat/route.ts:174](../../../app/(chat)/api/chat/route.ts#L174)); `checkBotId()` `200ms` race ([270-273](../../../app/(chat)/api/chat/route.ts#L270-L273)); primary `streamText` `AbortSignal.timeout(140_000)` ([1182-1185](../../../app/(chat)/api/chat/route.ts#L1182-L1185)); search recovery synthesis `AbortSignal.timeout(25_000)` ([1293-1296](../../../app/(chat)/api/chat/route.ts#L1293-L1296)).
- **Step caps**: `stopWhen: isStepCount(activeTools.length === 0 ? 1 : hasOperatorToolOnTurn || activeTools.length > 1 || activeTools.includes("webSearch") ? 8 : 3)` ([1161-1169](../../../app/(chat)/api/chat/route.ts#L1161-L1169)).
- **`safeModelError` call sites**:
  - Direct in `chat/route.ts`: `handleUiStreamError` at [chat/route.ts:810](../../../app/(chat)/api/chat/route.ts#L810), passed to `toUIMessageStream` (`onError` at `1261`) and `createUIMessageStream` ([onError at 1368](../../../app/(chat)/api/chat/route.ts#L1368)).
  - Piped stream transforms invoked at [chat/route.ts:1310](../../../app/(chat)/api/chat/route.ts#L1310) & `createMultiSearchRecoveryStream`: [conversation-state.ts:315, 328](../../../lib/ai/conversation-state.ts#L315-L328) (`safeUIStream` sanitizing `error` and `tool-output-error` chunks) and [multi-search-fallback.ts:405, 435](../../../lib/ai/multi-search-fallback.ts#L405-L435) (sanitizing unrecovered `tool-output-error` and `error` chunks).

---

## Section C. Setup / connection status & i18n

- **Checked items (`11` total)** in [app/api/setup-status/route.ts:160-386](../../../app/api/setup-status/route.ts#L160-L386) (probes cached `10m` via `SETUP_STATUS_PROBES_TTL_MS`, [setup-status.ts:57](../../../lib/setup-status.ts#L57); live capability manifest in `lib/ai/capability-manifest.ts`, exact internal line map `UNKNOWN`):

| # | Item ID | Condition Checked | `actionKind` (Connect?) | Source |
|---|---|---|---|---|
| 1 | `core_ai` | Vertex WIF or AI availability ready | `none` / `external_link` | [setup-status/route.ts:162-171](../../../app/api/setup-status/route.ts#L162-L171) |
| 2 | `gcp_billing` | GCP Cloud Billing / BigQuery reachability | `external_link` | [173-201](../../../app/api/setup-status/route.ts#L173-L201) |
| 3 | `copilot_fallback` | `COPILOT_GITHUB_TOKEN` + Cloud VM relay | `external_link` | [203-219](../../../app/api/setup-status/route.ts#L203-L219) |
| 4 | `database_vault` | `POSTGRES_URL` + `isVaultConfigured()` (`>=32` chars) | `none` / `external_link` | [221-234](../../../app/api/setup-status/route.ts#L221-L234) |
| 5 | `google_workspace` | Vault creds + `googleHealth` API check | **`connect_google`** (`/connect/google/start`), `none`, or `external_link` | [236-282](../../../app/api/setup-status/route.ts#L236-L282) |
| 6 | `github` | `GITHUB_CONNECTOR_PAT` env or Vault + `githubOAuthReady` | **`connect_github`** (`connectGithubAccount`), `none`, or `external_link` | [284-306](../../../app/api/setup-status/route.ts#L284-L306) |
| 7 | `firecrawl` | `FIRECRAWL_API_KEY` env (`isFirecrawlConfigured`) | `external_link` (`firecrawl.dev` + Vercel env) | [308-323](../../../app/api/setup-status/route.ts#L308-L323) |
| 8 | `gemini_live` | `vertexReady` or Vault `GEMINI_API_KEY` | `none` / `external_link` | [325-343](../../../app/api/setup-status/route.ts#L325-L343) |
| 9 | `cloud_computer` | `CLOUD_COMPUTER_RELAY_URL` + HMAC secret | `none` | [345-352](../../../app/api/setup-status/route.ts#L345-L352) |
| 10 | `mac_bridge` | `MAC_TAILSCALE_HOST` + Cloud Computer relay | `none` | [354-361](../../../app/api/setup-status/route.ts#L354-L361) |
| 11 | `redis_store` | `REDIS_URL` ping | `none` / `external_link` | [363-385](../../../app/api/setup-status/route.ts#L363-L385) |

- **UI & Build Selfchecks**: [app/(chat)/setup/page.tsx](../../../app/(chat)/setup/page.tsx#L32-L90); build pipeline ([package.json:7](../../../package.json#L7)) runs `redis-selfcheck.ts`, `vertex-selfcheck.ts`, `live-voice-selfcheck.ts`, `cloud-computer-selfcheck.ts`, `google-connector-selfcheck.ts`, plus [scripts/test-model-readiness-ui.ts](../../../scripts/test-model-readiness-ui.ts). Only **`google_workspace`** (`connect_google`) and **`github`** (`connect_github`) offer an in-app Connect flow ([app/(chat)/setup/page.tsx:7](../../../app/(chat)/setup/page.tsx#L7)). Note language inconsistency: `gcp_billing` server summary returns hardcoded Turkish regardless of locale ([setup-status/route.ts:177-180](../../../app/api/setup-status/route.ts#L177-L180)).
- **i18n / Turkish Support**:
  - [hooks/use-ui-locale.ts:25-85](../../../hooks/use-ui-locale.ts#L25-L85): Supports `"auto" | "en" | "tr"`, persisted in `localStorage` (`"assistant-ui-locale"`) and synced with `/api/settings/approvals` (`uiLocale`, [approvals/route.ts:8](../../../app/api/settings/approvals/route.ts#L8)). `"auto"` picks `"tr"` on `navigator.language`/`navigator.languages` matching `tr*`, `Europe/Istanbul` timezone, or Turkish message detection (`textLocale`).
  - `lib/ui-copy.ts` provides parity `en`/`tr` dictionaries and `formatSetupChecklistItemCopy` (rendered by [setup/page.tsx:12](../../../app/(chat)/setup/page.tsx#L12) and [cloud-computer-card.tsx:19](../../../components/chat/cloud-computer-card.tsx#L19)), whereas some subpages (e.g., [app/(chat)/skills/page.tsx](../../../app/(chat)/skills/page.tsx#L82-L89) and [app/(chat)/routines/page.tsx:525-572](../../../app/(chat)/routines/page.tsx#L525-L572)) contain hardcoded English strings rather than `getCopy(locale)`.
