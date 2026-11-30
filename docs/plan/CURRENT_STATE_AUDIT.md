# Current-state audit

**Baseline:** `origin/main` at `12d6452` (30 Nov 2026). **Method:** the orchestrating session read the chat route, model routing, artifacts, task, worker, bridge, memory, vault and Telegram code directly; a delegated read-only audit ([research/01-repo-capability-audit.md](research/01-repo-capability-audit.md), engine: Gemini 4 Hydrogen) produced the line-level inventory. Claims marked ✔ were checked by hand against the source; unmarked claims come from the delegated audit and were not individually re-read.

A second delegated job inventoried tests, CI, the build pipeline and the ops scripts: [research/03-tests-and-ops-inventory.md](research/03-tests-and-ops-inventory.md).

**Not checked:** which feature flags and keys are set in production (no access to Vercel settings in this session), production logs, and whether the Mac worker is loaded under the `botrunner` account.

Trust this file and the code over anything under `docs/` outside `docs/plan/`. See the last section for what the older docs get wrong.

---

## 1. Headline findings

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| F1 | **Background tasks never execute.** No dispatcher is registered, so an approved task is marked `succeeded` with the text "Approved and completed…". `delegateTask` itself marks a task `succeeded` with "Plan recorded and ready in Tasks hub". | ✔ `lib/ai/tools/delegate-task.ts:45-52, 82-99, 270-278`; no caller of `registerDelegatedTaskDispatcher` anywhere | Subagents, executors and task tracking are a state machine with nothing behind it. Phase 2. |
| F2 | **The Mac worker's "run" is a canned sentence.** `runPollTick` claims a task and writes `[Local Mac mini worker] Executed "…"`. No model, no tool, no CLI. Heavy tasks are marked `succeeded` with a "Deferred…" note. | ✔ `lib/worker/queue-worker.ts:702-725` | Same. Also: a "succeeded" row is not evidence of work. |
| F3 | **Schedules do not fire in the cloud.** `/api/cron/tick` checks the secret and then returns 503 unconditionally. `vercel.json` has no cron entry. The only real routine execution is the **Run now** button, which makes one text-only model call (900 tokens, 35 s, no tools). | ✔ `app/api/cron/tick/route.ts:14-21`; ✔ `vercel.json`; ✔ `app/api/schedules/[id]/route.ts:110-140` | Routines are saved reminders, not automations. Phase 2. |
| F4 | **Every Gemini call is cut off by a total-time timer.** `withUpstreamTimeout` attaches `AbortSignal.timeout(35 s Hydrogen / 55 s Neon)` to the streaming request; the signal stays on the response body, so a reply still streaming at that point is aborted and raised as `vertex_timeout`. | ✔ `lib/ai/vertex-model.ts:685-693, 719-741, 920, 1767-1772` | Long answers and whole HTML pages fail mid-stream. Most likely root cause of the known chat failure. Phase 1. |
| F5 | **No fallback after text is shown, and the error has no name.** Fallback to Copilot Haiku is pre-output only. A timeout is classified `transient`; `safeModelError` has branches only for work-boundary, billing, auth, context, rate and size, so everything else returns the generic sentence. | ✔ `lib/ai/routing/policy.ts:242-290, 439-469`; ✔ `lib/ai/context/errors.ts:57-134` | The owner sees "Couldn't finish this reply" for timeouts, 5xx, tool failures, truncation, empty streams, 400s and unrecognised 401/403. Phase 1. |
| F6 | **HTML goes through the narrowest path.** There is no `html` document kind. `buildHtmlPageOrDashboard` receives the page as a tool-call argument, inside the 8,192-token reply allowance, which Gemini also charges thinking against (headroom is added, capped at 32,768 total). Document artifacts are capped at 2,048 tokens and 30 s. | ✔ `lib/ai/tools/visual-studio.ts:478-532`; ✔ `lib/ai/routing/catalog.ts` (`outputLimit: 8192`); ✔ `lib/ai/vertex-model.ts:553-573`; ✔ `lib/ai/artifact-settings.ts:10-32` | Real pages truncate. Phase 1. |
| F7 | **Model choice is global and binary.** Two pickable models (Auto/Hydrogen, Neon). The choice is a browser cookie, not a property of the chat; `Chat` has no model or effort column. Effort has no control; it is derived by pattern rules. | ✔ `lib/ai/models.ts`; ✔ `lib/db/schema.ts:37-48`; ✔ `app/(chat)/actions.ts:20-21`; `lib/ai/escalation.ts` | Phase 3. |
| F8 | **No MCP code.** No client, no server, no SDK dependency. | ✔ repo-wide search; ✔ `package.json` | Phase 7 starts from zero. |
| F9 | **Telegram cannot converse.** With the flag on, an incoming text is fenced and stored as a queued task (which F1/F2 never run); nothing is sent back. Signed approve/deny buttons work but only move a task to `queued`. | ✔ `lib/telegram-hardened.ts:214-251, 186-212`; ✔ `app/api/telegram-webhook/route.ts` | Phase 2. |
| F10 | **The browser subagent drives no browser.** `runBrowserSubagentTask` validates proposed steps against safety gates and records a trace. The only real browsing is `cloudBrowseUrl`: one page rendered in headless Chromium on the cloud computer, text plus optional screenshot, no clicking, typing or session. The worktree coder runs no git commands by default. | ✔ `lib/subagents/browser-agent.ts:175-249`; `ops/cloud-computer/sandboxd.mjs` `/browse` (inventory); `lib/subagents/worktree-coder.ts:145-154` | Phase 8a starts from a working Chromium on the VM. |
| F11 | **The Mac path is four hops and SSH.** Vercel → Cloud Run relay → Google Cloud VM → Tailscale SSH → `botrunner` in `tmux`. 120 s per command, 90 s for a CLI run. The governor allows three agents; the owner's rule is two. | ✔ `lib/mac-bridge/client.ts`; ✔ `lib/mac-bridge/policy.ts:7`; ✔ `ops/mac-bridge/mac-bridge-exec` | Works, but not a base for a desktop companion. Phase 5. |
| F12 | **The vault key can silently be the session secret.** `resolveMasterSecret` uses `SECRET_VAULT_KEY`, else `AUTH_SECRET`. | ✔ `lib/vault/secret-vault.ts:49-61` | One leaked secret would expose both sessions and stored tokens. Phase 4 requires a dedicated key. |
| F13 | **Video generation is not wired.** `generateVideoWithVeo` only calls Google when a test `fetchImpl` is injected; real callers get a made-up operation name and a task left `running`. | ✔ `lib/media/media-studio.ts:418-424` | Phase 8c. |
| F14 | **Remaining app-side limits.** 100 messages an hour per IP in production, applied to the owner too; `WEB_SEARCH_MAX_CALLS = 8`; media cost "reservations" of $0.04 / $0.35; an unused `maxMessagesPerHour: 10`; a hard `context` failure above 272,000 input tokens although the models are declared at 1,000,000. | ✔ `lib/ratelimit.ts:15-16, 135-160`; ✔ `lib/ai/routing/catalog.ts:74`; ✔ `lib/media/media-studio.ts:32-33`; ✔ `lib/ai/entitlements.ts`; ✔ `lib/ai/routing/model.ts:355-363` | D8. Phases 1 and 3. |

## 2. Capability by capability

Status words: **Built** (reaches a real provider end to end), **Partly built**, **Shell** (surface without action), **Missing**.

### 2.1 Chat with tools — Built, with reliability faults

- Route `app/(chat)/api/chat/route.ts` (1,439 lines). AI SDK 7 `streamText` inside `createUIMessageStream`; Postgres advisory lock per chat; partial replies saved; single-turn retry.
- Steps: 1 with no tools, 3 for a single lookup, 8 when web search, an operator tool or more than one tool is active ✔ (`:1161-1169`).
- Limits ✔: `maxDuration = 180` (`:174`); turn abort 140 s (`:1184`); search-recovery pass 2,048 tokens and 25 s (`:1282-1295`); reply allowance `outputLimit` 8,192.
- About 30 tool modules under `lib/ai/tools/`, registered through `shared-registry.ts` (937 lines) so text chat and live voice share them. Tool choice per turn is pattern-based in `lib/ai/context/select-tools.ts`.
- Resume: `app/(chat)/api/chat/[id]/stream/route.ts` resumes through Redis when `REDIS_URL` is set, else 204. Delegated audit notes there is no error handling around `resumeExistingStream` and the database fallback only applies within 15 s.
- Untrusted content: web-search results are dropped from history; `lib/safety/untrusted-content.ts` fences and scans; state-changing tools are excluded on web-search turns.

### 2.2 Background subagents and executors — Shell

See F1, F2, F10. What is real and reusable: the `BackgroundTask` table and store (`lib/tasks/runner.ts`), the status set `queued → running → awaiting_approval → succeeded | failed | cancelled`, the task card (`components/chat/task-card.tsx`), the risk check that pauses sends and deletes (`isApprovalRequiredTaskPrompt`), the dispatcher hook, and the workload policy that keeps heavy jobs off the Mac (`lib/worker/workload-policy.ts`).

### 2.3 Task tracking — Partly built

API `app/api/tasks/route.ts` and `[id]/route.ts`; UI is a tab inside `/routines`. No dedicated page, no live step stream, no model or effort per task, cancel changes a status but there is nothing running to stop.

### 2.4 Routines — schedule Shell, events Partly built

- Storage: Drizzle table `CronJob`; presets in `lib/cron/routine-presets.ts`; quiet check-in and back-off logic in `lib/cron/smart-checkin.ts`; `scheduleTask`, `listMySchedules`, `cancelSchedule` tools.
- Firing: see F3.
- Events: `app/api/webhooks/[source]/route.ts` verifies an HMAC and passes one hardcoded catch-all rule; it does not read `RoutineTrigger` rows. Gmail trigger polling (`lib/routines/event-routines.ts`) has cursor and processed-event tables and only runs on `poll_now` from the Routines page ✔ (`app/api/routines/triggers/route.ts:55, 95`).

### 2.5 Durable memory — Built, two scopes

`lib/memory/store.ts` (950 lines): profile facts with categories `rules, preferences, about_me, family, work, projects`, pinning, per-bot scoping, a `sharedAcrossBots` flag; journal entries; auto-recall each turn; explicit "remember this" handled deterministically; sensitive-data and Korn Ferry blocks ✔. Bulk import and multi-source merge exist (`lib/memory/bulk-import.ts`, `multi-source-merge.ts`). Retrieval is keyword and pinned-based, no vectors. **No behaviour scope as a first-class thing and no workstreams.** Delegated audit notes the unique key ignores `botSlug`, and explicit remembers are always shared across bots.

### 2.6 Skills — Built, basic

`lib/skills/library.ts`: five built-in playbooks plus `SkillEntry` rows; invoked with `@skill:slug` or `/skill:slug`; at most one skill per turn. No "save from chat", no required-connector or approval metadata, no import/export.

### 2.7 Connectors — Built for Google ×3, GitHub, Firecrawl. MCP Missing

- Google: OAuth through `/connect/google/start`, tokens in the vault (`lib/connectors/google-vault-auth.ts`), health probe (`google-health.ts`), Gmail / Drive read and **unsent draft only**, Calendar private tentative draft events; URL guard blocks send, trash, delete, permissions.
- GitHub: PR read and pending (unpublished) review. Delegated audit: with no token the review call returns a dry-run "approved" object instead of "setup required".
- Firecrawl: search, scrape, map, crawl through `FIRECRAWL_API_KEY` (environment only).
- Composio: `lib/composio/server.ts` returns `null` ✔.
- A test-user allowlist of personal addresses is hardcoded in `google-vault-auth.ts`; move it to configuration.

### 2.8 Browser and computer use — cloud computer Built, the rest Shell or Partly built

- Cloud computer: `lib/cloud-computer/client.ts` (HMAC-signed relay calls, `/workspace` jail, blocked metadata and tunnels), `lifecycle.ts` (app-side session bookkeeping, only swept by the Mac worker; the VM itself powers off after 20 idle minutes through a watchdog in `sandboxd.mjs`), tools `cloudExec`, `cloudWriteFile`, `cloudReadFile`, `cloudExportFileToChat`, `cloudBrowseUrl`, `requestScreenHandoff`; ops in `ops/cloud-computer/`.
- Mac: see F11. `macExec`, `macRunAgentCli` (CLIs `claude`, `codex`, `agy`, `t3`, opt-in `copilot`, `cursor`). Tailscale is up between the Mac mini and the cloud VM, and the `botrunner` account exists (checked on the machine).
- No desktop app, no screen capture, no accessibility control.

### 2.9 Artifacts and pages — Built for three kinds

- Registered handlers: `text`, `code`, `sheet` ✔ (`lib/artifacts/server.ts:99-105`). Database and UI enums also list `image`, but `artifacts/image/server.ts` is not registered and does not save a document.
- HTML: tool-built card rendered in `components/chat/cloud-computer-card.tsx` with a sandboxed frame (`allow-scripts allow-popups allow-popups-to-escape-sandbox`, no same-origin) and a download link through the signed file route. Not versioned, not editable as a document.
- Published pages: `lib/share/published-pages.ts`, `app/share/[token]`; hashed tokens, 14-day life, scrubbed text.
- Also present: OpenUI structured cards (`lib/openui/`), Excalidraw diagrams, infographic PNGs rendered on the cloud computer.

### 2.10 Image and video — image Built, video not wired

Imagen through Vertex or `GEMINI_API_KEY`; tools need approval. Video: F13. Delegated audit: usage is recorded against the wrong model names.

### 2.11 Voice — Built

Memos: `lib/voice/voice-service.ts`, 10 MB, transcribed on Gemini 4 Hydrogen. Live: `lib/voice/live-protocol.ts` (1,763 lines), `live-session.ts`; model `gemini-3.8-live` ✔ (`live-protocol.ts:18`), overridable by `GEMINI_LIVE_MODEL`; short-lived tokens; 24 tools shared with chat; hand-off to the text agent. This is the most recently worked-on area (last two merged changes).

### 2.12 Channels — Partly built

Telegram only: F9. Linking by deep-link token, unlink, status routes exist. `draftOutboundMessage` for Slack, Telegram, webhook and email is preview-only (`deliveryMode: "dry_run_no_live_connector"`).

### 2.13 Approvals — Partly built

Real: `reviewActionRisk` with four levels and a SHA-256 action digest (`lib/safety/action-review.ts`); owner modes `ask_every_time | draft_without_asking`; per-tool rules `always_allow | never_allow` (`ToolApprovalRule`); crash-safe execution journal (`ToolExecutionJournal`); approval, outbound-draft and question cards; inline edit of a draft invalidating the old approval; Telegram signed buttons. Missing: model-based review, action classes with a non-overridable floor, one approval object across surfaces, expiry for unattended origins, and any real send. Delegated audit: an `always_allow` rule on `cloudExec` or `macExec` removes the SDK prompt but the tool's own classifier still returns "awaiting approval", so the two layers disagree.

### 2.14 Vault — Built

`lib/vault/secret-vault.ts`: HKDF-SHA256 → AES-256-GCM, 12-byte IV, AAD `userId:NAME`, masked hints; `app/api/vault/route.ts` owner-only. UI is the "Connections" tab on `/routines`. Issues: F12; no rotation; no use log.

### 2.15 Teammates — Partly built

`lib/bots/roster.ts`: three built-in bots plus `BotProfile` rows; `@bot:slug` or a selected bot; bot-specific instructions, default model, skill list, memory scoping. Delegated audit: `ChatBotBinding` table is never used; the create form drops skills; the `defaultModel` column default is a retired model name. No hand-off, no group chat.

## 3. Model routing as built

| Model | Transport | Role | Needs |
|---|---|---|---|
| `gemini-4-hydrogen` | Vertex streaming, keyless workload identity | Default, low effort | `GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, `GOOGLE_VERTEX_LOCATION`, platform identity token |
| `gemini-4-neon` | Same | Escalation and explicit choice, high effort (medium on tool turns) | Same |
| `claude-haiku-5.5` | Cloud VM relay → GitHub Copilot SDK | Fallback before output only | `CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET`, `COPILOT_GITHUB_TOKEN` |
| `gpt-6-luna`, `gpt-6.1-terra`, two Groq models | OpenAI / Gateway / Groq | Synthetic test fixture only; never selectable in production ✔ | fixture values |
| `gemini-3.8-live`, Imagen, Veo | Live WebSocket / media endpoints | Voice and media | `GEMINI_API_KEY` or Vertex |

- Escalation Hydrogen → Neon by pattern: heavy operator tools, visual creation, research and analysis words in English and Turkish ✔ (`lib/ai/escalation.ts`).
- Fallback: one same-model retry on transient errors that are not timeouts; Hydrogen → Neon on rate limit; either → Copilot Haiku; never after output or a tool boundary.
- Ledger: informational, never blocks ✔ (`lib/ai/routing/ledger.ts:44-60`). Google Cloud spend is read from a billing export for the Usage page (`lib/billing/vertex-cloud-usage.ts`).
- Work-data block at the model boundary: `assertNoKornFerryDataForGoogle` in the Vertex and Copilot adapters.

## 4. Setup and language

- `/api/setup-status` reports 11 items: core AI, Google Cloud billing, Copilot fallback, database + vault, Google Workspace, GitHub, Firecrawl, live voice, cloud computer, Mac bridge, Redis. Only Google Workspace and GitHub have an in-app Connect; the rest link out or have no action. No rows for models other than "core AI", devices, channels, routines firing, or media.
- `lib/ai/capability-manifest.ts` (1,064 lines) builds a per-turn description of what is connected (Gmail, Calendar, Drive, GitHub, Firecrawl, Mac bridge, cloud computer, voice, image, web search, memory, routines, three model entries) for the system prompt.
- Language: `lib/ui-copy.ts` holds parallel English and Turkish dictionaries with a key-parity check; `hooks/use-ui-locale.ts` supports auto / en / tr, stored locally and in `OwnerAssistantSettings`. Gaps: the Skills and Routines pages contain hardcoded English; the billing row's summary is hardcoded Turkish; error language is inferred from the message text ✔ (`isTurkishMessage`).

## 5. Security posture today

Good and worth keeping: owner-only sign-in; guest sign-in disabled ✔; advisory locks; signed private file URLs; fenced untrusted content with an English and Turkish injection scanner; digest-bound approvals; draft-only connectors; command policy with hard blocks on both cloud and Mac; dedicated non-admin Mac user; redacted logs; secret-shaped strings stripped from diagnostics.

To fix:

| Issue | Where | Phase |
|---|---|---|
| Several routes check "not a guest" instead of the owner identity (`/api/bots`, `/api/connectors`, `/api/media/generate`, `/api/subagents/*`, `/api/worker/health`, `/api/telegram/link`, `/api/settings/approvals`). Harmless while guest sign-in is off, but one helper should be used everywhere | delegated audit | 4 |
| Vault key falls back to `AUTH_SECRET` | F12 | 4 |
| The Mac worker reads `POSTGRES_URL` from a local file | ✔ `scripts/mac-worker.ts:16, 52-56` | 5 |
| Two layers of approval that can disagree | 2.13 | 4 |
| Personal addresses hardcoded in source | 2.7 | 4 |
| Billing account and project identifiers appear in source comments | ✔ `lib/ai/models.ts`, `lib/ai/routing/catalog.ts` | 3 (remove when the catalogue is rewritten) |

## 6. Two schema systems

Drizzle migrations (`lib/db/migrations/0000`–`0006`) create `User`, `Chat`, `Message_v2`, `Vote`, `Document`, `Suggestion`, `CronJob`, `TelegramTurn`, `Stream`. Nineteen further tables (`MemoryProfileFact`, `MemoryJournalEntry`, `VaultSecret`, `BackgroundTask`, `SkillEntry`, `BotProfile`, `ChatBotBinding`, `RoutineTrigger`, `PublishedPage`, `OwnerAssistantSettings`, `ToolApprovalRule`, `ToolExecutionJournal`, `ChatThreadSummary`, `CloudComputerSession`, `RoutineCheckInState`, `RoutineTriggerCursor`, `RoutineTriggerProcessedEvent`, `PrivateFile`, `ModelUsage`) are created by raw SQL at first use ✔ (`lib/db/ensure-parity-schema.ts`). The checked-in `parity-schema.sql` has already drifted from what the run-time code creates. D11 folds them together.

## 7. What the older documents get wrong

| Document | Says | Reality at `12d6452` |
|---|---|---|
| `docs/CURRENT_STATE.md` (8 Nov) | Default model is `gpt-6-luna` via OpenAI; $10 spend allowance; chat `maxDuration` 60 | Default is Gemini 4 Hydrogen on Vertex; no allowance; 180 |
| `docs/MODEL_ROUTING.md` | OpenAI premium routing | OpenAI path is test-fixture only |
| `docs/parity/STATUS.md` (17 Nov) | Every phase "DONE"; schema must be applied by hand; all flags default off | "Done" often means the safe shell (F1, F2, F10, F13); schema is created at run time; six flags default **on** ✔ (`ROUTINES_ENABLED`, `MEDIA_STUDIO_ENABLED`, `MEMORY_TOOLS_ENABLED`, `VOICE_ENABLED`, `GOOGLE_CONNECTORS_ENABLED`, `GITHUB_CONNECTOR_ENABLED` are all `!== "false"`); only `WEBHOOK_TRIGGERS_ENABLED` and `TELEGRAM_WEBHOOK_ENABLED` default off |
| `docs/parity/GAP_ANALYSIS.md` | No voice, no memory, cron 503 | Voice and memory are built; cron is still 503 |
| `README.md`, numbered tutorial files, `SPEC_*.md` | Composio, Supermemory, open multi-user tutorial | All removed |
| Root `STATUS.md` | — | Not reviewed; treat as historical |

## 8. Tests, CI and build

From [research/03-tests-and-ops-inventory.md](research/03-tests-and-ops-inventory.md); not individually re-read.

- **CI**: one workflow, `.github/workflows/security.yml`, on every pull request: type check, lint, `pnpm test:security` (60 files, offline), dependency audit, a credential-free build, a mocked mobile UI check, and two integration runs against a real local Postgres with a **synthetic** provider fixture (Groq-shaped and OpenAI-shaped). It uses no secrets, so it never touches a real provider.
- **Real-call scripts that exist**: `scripts/smoke-prod.ts` (deployed app: sign-in guard, usage, three real chat turns including a web search and the HTML tool; target set by `SMOKE_BASE_URL`, session by `SMOKE_COOKIE`), `scripts/test-cloud-computer-e2e.ts` (live relay and VM), `scripts/test-mac-bridge-smoke.ts` (live SSH leg), the build-time self-checks, and one live search test that skips in CI.
- **Mocked despite the name**: `scripts/test-live-voice-e2e.ts` (in-process fake WebSocket), the 390-pixel UI scripts, `scripts/test-copilot-fallback-e2e.ts` (UI half), and `audit/run.ts` with its 89 scenarios (pure functions, no model).
- **Stale**: `tests/e2e/*` expects email and password forms and old model names; it is not run in CI.
- **Nothing tests for real**: background task execution, schedule firing, Telegram conversation, artifact length, the content of a generated HTML page (the smoke test only checks the tool returned "ok"), or fallback during a real outage. These are exactly the areas where this audit found shells.
- **Build**: `pnpm build` runs, in order, database migration plus run-time schema creation, then Redis, Vertex, live-voice, cloud-relay and Gmail self-checks, then the Next.js build. Migration, Redis, Vertex and cloud-relay failures fail the build; the others warn. Each step is skipped when its variables are absent. A preview build therefore migrates whichever database its `POSTGRES_URL` points at.
