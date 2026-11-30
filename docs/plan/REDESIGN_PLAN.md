# Redesign plan: Grok Bot-level personal agent, model picker, and Mac mini companion

| | |
|---|---|
| **Status** | Plan only. No application code was changed. |
| **Date** | 30 November 2026 |
| **Baseline** | `origin/main` at `12d6452`, repo `csahingoz-hwk/general-purpose-agent-quickstart` |
| **Production** | <https://general-purpose-agent-quickstart-mocha.vercel.app> |
| **Product owner** | Çağlar Şahingöz (UK, Europe/London) |
| **Audience** | An implementation team working in any harness, without access to the planning chat |

**Supporting documents** (same folder):
[CURRENT_STATE_AUDIT.md](CURRENT_STATE_AUDIT.md) ·
[BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) ·
[ACCEPTANCE_TESTS.md](ACCEPTANCE_TESTS.md) ·
[DECISIONS.md](DECISIONS.md) ·
[OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) ·
[GROK_BOT_REFERENCE.md](GROK_BOT_REFERENCE.md) ·
[research/01-repo-capability-audit.md](research/01-repo-capability-audit.md) ·
[research/02-vendor-verification.md](research/02-vendor-verification.md) ·
[research/03-tests-and-ops-inventory.md](research/03-tests-and-ops-inventory.md) ·
[STATUS.md](STATUS.md) ·
[ULTRA_FIRST.md](ULTRA_FIRST.md)

---

## 1. The plan in one page

### What we found

The repo is further along on the surface than underneath. Chat, voice, memory, Google and GitHub connectors, the vault, approval cards and a cloud computer are real. But three things the target depends on are scaffolding:

1. **Background work does not execute.** A delegated task is marked "succeeded" with a canned sentence; no model is called and no tool runs. The schedule endpoint returns 503 by design, so routines only run when the owner presses Run now, and then as a single short answer without tools.
2. **Long replies are cut off by the app itself.** Each Gemini call is aborted 35 seconds (Hydrogen) or 55 seconds (Neon) after it starts, even while it is still streaming. This is the most likely cause of "Couldn't finish this reply", and it is why full HTML pages fail.
3. **Only two models can be chosen**, the choice is one browser cookie rather than per chat, and Claude and GPT are not reachable at all.

### What we will build

- **The backend moves to Google Cloud (Cloud Run + Cloud Scheduler)** on the hawkeyedlion Ultra / welcome credits. Vercel is only a temporary host. The web UI can later become thin or optional. (D1, D19)
- **A real executor in the cloud** runs tasks, subagents and routines step by step, saving progress after every step, so work continues with the browser closed and the Mac asleep.
- **A bridge on the Mac mini** (headless, non-admin user) runs Claude Code, Codex, `agy` and opencode under the owner's own subscriptions and returns their output to the app. This is the only way Claude and GPT become available without per-token billing.
- **A native Swift desktop app** on the Mac mini provides the menu-bar icon, hotkey, ask panel, screen awareness, and local file and app control. It shows the existing web chat; it is not a second product.
- **A model picker with lanes.** Every model says where it runs and who pays. Choice and effort are stored per chat and per task. Anything not connected is shown greyed with a Connect button.
- **One approval system** across chat, tasks, routines, Telegram and the desktop. Sends, deletes and purchases always ask.

```
   Phone / browser / Telegram / voice                 Mac mini (8 GB, always on)
                │                                ┌────────────────────────────────┐
                ▼                                │ Assistant.app  (owner session) │
┌──────────────────────────────────┐  signed     │  hotkey · panel · screen · apps│
│ Google Cloud (hawkeyedlion)      │◄────────────┤  on-device agent persona       │
│  Cloud Run: Next.js API + UI     │  outbound   │ assistant-bridge  (botrunner)  │
│  chat route ── Vertex            │  HTTPS      │ claude · codex · agy · opencode│
│    Gemini · Imagen · Veo · Live  │◄────────────┤  shell · files · local MCP     │
│  task executor (durable)         │             └────────────────────────────────┘
│  Cloud Scheduler → /api/cron/tick│
│  approvals · vault · catalog     │
│  Postgres · Redis · private files│──► Google Cloud VM ("cloud computer"): shell, browser
└──────────────────────────────────┘──► Gmail · Calendar · Drive · GitHub · MCP servers
```

### Phases

Each phase ships on its own and has end-to-end tests that use real providers. Sizes are rough, for one implementer working with coding agents.

| # | Phase | Outcome the owner can see | Size | Needs |
|---|---|---|---|---|
| 0 | Preflight | Baseline failure numbers, safe preview database, test harness, Ultra credit-linkage check. Q1 (no Vercel Pro; Cloud backend) and Q2 (Claude on the Mac) are already answered | 2–3 days | — |
| 1 | **Chat that finishes, real HTML pages** | Long answers complete; errors say what went wrong; HTML artifact with preview and download | 1–1.5 weeks | 0 |
| 2 | **Real background work** | Tasks and routines actually run on Cloud Run; Cloud Scheduler ticks every minute; Telegram answers; results land in chat | 2–3 weeks | 1 |
| 3 | **Model picker and Setup hub** | Per-chat and per-task model and effort; Setup explains everything missing with a Connect button; usage from Google Cloud | 1.5–2 weeks | 1 |
| 4 | **Approvals and vault, version 2** | Auto review, rules, one approval inbox; real sends after approval; secrets never reach the model | 2 weeks | 2 |
| 5 | **Mac bridge and local agents** | Claude Opus, GPT and `agy` selectable; Opus writes HTML; coding tasks on the Mac | 2–3 weeks | 3, 4 |
| 6 | **Desktop app** | Menu-bar launcher, hotkey, "ask about this window", local files | 3 weeks | 5 |
| 7 | **Connectors, MCP, plugins; memory and skills** | Install connectors with approval; behaviour and workstream memory; save a task as a skill | 3 weeks | 4 (5 for local MCP) |
| 8 | **Computer use, media, voice, channels, teammates** | Real browser on the cloud computer, app control on the Mac, video, voice-started tasks, bot hand-offs | 4+ weeks, four independent slices | 2, 4, 6 |
| 9 | Optional: Google sandbox tool | A switchable, per-token "run this in Google's sandbox" tool | 3 days | 4 |

Phases 2 and 3 can run in parallel. Phase 7's remote-connector half can start before Phase 5.

### Decisions to know about

1. **Ultra-first.** Everyday work uses Gemini, `agy`, Colab L4, Flow/Imagen, Drive and Cloud Run on the Ultra plan. Claude and GPT on the Mac are secondary, except Opus for HTML/design when the Mac is online. (D19, [ULTRA_FIRST.md](ULTRA_FIRST.md))
2. **The backend moves to Cloud Run + Cloud Scheduler.** No Vercel Pro. The web UI can become thin or optional once the native apps exist. The Mac mini is not the server. (D1, D3, D18)
3. **Claude and GPT only work while the Mac mini is online.** The app says so and falls back to Gemini. There is no per-token Claude fallback (Q3). (D7, D10)
4. **Desktop app is native Swift**, with a shared package so a native iPhone app can be added later. (D4, D17)
5. **The personal zone may use the whole home folder**, with deletes always asking, protected paths blocked, and a trash/undo log. The workspace zone still cannot see the home folder. (D16)
6. **Google AI Studio Managed Agents is an optional, credit-covered sandbox tool, not a move.** The everyday loop stays on our AI SDK code on Cloud Run. (D12, section 4.6, section 10)
7. **Default media is Vertex Imagen and Veo**, with in-app previews on web and native apps. Credit coverage is expected but confirmed in Phase 0. (D20)
8. **The agent look is an on-device, Muse-like persona** (Rive / SwiftUI first), shared by macOS and iOS, near-zero runtime cost. (D21)


---

## 2. Current state

Full audit with file references: [CURRENT_STATE_AUDIT.md](CURRENT_STATE_AUDIT.md). Line-level inventory from the delegated audit: [research/01-repo-capability-audit.md](research/01-repo-capability-audit.md).

Stack at `12d6452`: Next.js 16.4.5, React 19, AI SDK 7.0.165, Auth.js (owner-only Google sign-in gated by `APP_OWNER_EMAIL`), Drizzle + Postgres, Redis (rate limit and resumable streams only), Vercel Blob / private file store, Node 24, pnpm 10.

### 2.1 Capability status

"Built" means the code path is complete and reaches a real provider. "Shell" means the surface exists (tables, cards, routes) but the action behind it is not performed. Most feature flags default to on in code (memory, routines, voice, media, Google and GitHub connectors); Telegram and event webhooks default to off. What is actually set in production was **not** checked; this session had no access to Vercel environment settings.

| # | Capability | Status | One-line truth |
|---|---|---|---|
| 1 | Chat with tools | **Built**, with reliability faults | 8-step tool loop on Vertex Gemini; about 30 tools; stream resume through Redis |
| 2 | Background subagents / executors | **Shell** | `delegateTask` creates a task card; approving it marks it succeeded without doing anything |
| 3 | Task tracking | **Partly built** | State machine, table, card and API are real; the states are not driven by real work |
| 4 | Routines: schedule | **Shell** | Routines can be created and listed; `/api/cron/tick` returns 503; no cron configured. "Run now" makes one text-only model call (900 tokens, no tools) |
| 4 | Routines: events | **Partly built** | Signed webhook intake exists but applies one hardcoded catch-all rule; Gmail polling logic exists but only runs when the Routines page asks |
| 5 | Durable memory | **Built** (two scopes) | Profile facts and journal in Postgres, auto-recall each turn, merge and bulk import. No behaviour or workstream scope |
| 6 | Skills library | **Built** (basic) | Built-in and custom prompt playbooks invoked with `@skill:slug`. No required-connector or approval metadata |
| 7 | Connectors | **Built** for four | Gmail, Calendar, Drive (read + unsent draft), GitHub (read + pending review), Firecrawl. Composio is a stub that returns `null` |
| 7 | MCP / plugin install | **Missing** | No MCP client or server code anywhere |
| 8 | Browser use | **Partly built** | `cloudBrowseUrl` renders one page in headless Chromium on the cloud computer and can return a screenshot. Nothing clicks, types or keeps a session: `browser-agent.ts` only validates proposed steps for safety |
| 8 | Cloud computer | **Built** | Google Cloud VM behind a relay: shell, files, idle stop, screen hand-off card |
| 8 | Desktop / Mac control | **Partly built** | Shell commands and agent CLIs on the Mac through Cloud VM + Tailscale SSH. No desktop app, no screen, no GUI control |
| 9 | Artifacts | **Built** for text, code, sheet | Image kind is in the database enum but has no registered handler. **No `html` kind.** HTML exists only as a tool-built card |
| 9 | Published pages | **Built** | Read-only share links with hashed tokens |
| 10 | Image / video | Image **built**; video **shell** | Imagen works. The Veo call is only made when a test hook is injected, so real requests leave a task stuck at "running". Both still reserve a notional cost |
| 11 | Voice memos, live voice | **Built** | Transcription on Hydrogen; live two-way voice on `gemini-3.8-live` with tool calls |
| 12 | Channels | **Partly built** | Telegram webhook is flag-gated; an incoming message becomes a queued task and gets no reply |
| 13 | Approvals / auto review | **Partly built** | Deterministic risk scoring, digest-bound cards, per-tool always/never rules, draft-before-send. No model review, no real sends |
| 14 | Vault | **Built** | AES-256-GCM with per-user binding; masked hints only. The key silently falls back to the session secret if no vault key is set |
| 15 | Teammates | **Partly built** | Named bots with their own instructions and memory scope. No hand-off between bots, no group chat |

### 2.2 Corrections to the assumed starting point

| Assumption in the brief | What the code shows |
|---|---|
| "Routines, schedules" exist | They can be saved and run by hand (one short model call, no tools). Nothing fires them on schedule in the cloud; the Mac worker that would claim them writes a canned sentence instead of running anything. |
| "Telegram" exists | It can approve or deny a task with signed buttons. It cannot hold a conversation. |
| "Composio connectors" | Removed. `lib/composio/server.ts` returns `null`. Connectors are direct Google and GitHub integrations. |
| "Artifacts of kinds text / code / sheet / image" | Text, code and sheet are registered. Image is only a database value. |
| "`maxDuration` 180" | Correct (`app/(chat)/api/chat/route.ts:174`). The inner limits are tighter: 140 s for the turn, 35 / 55 s per model call, 30 s and 2,048 tokens for an artifact, 25 s for the search-recovery pass. |
| "Artifact cap 2048 tokens" | Correct (`lib/ai/artifact-settings.ts`). The normal reply is capped at 8,192 visible tokens (`outputLimit` in `lib/ai/routing/catalog.ts`). |
| "Generic 'Couldn't finish this reply' from `errors.ts:133`" | Correct. It is the fall-through for every failure that is not billing, auth, context size, rate limit or the work-data block. Timeouts, provider 5xx, tool failures and truncation all land there. |
| "No `html` artifact kind" | Correct. There is an HTML tool, `buildHtmlPageOrDashboard`, which makes the model send the whole page as a tool argument. |
| Docs under `docs/` | Stale in important ways: they describe OpenAI as the default lane, a $10 spend cap, and a schema that must be applied by hand. None of that is true at `12d6452`. |

### 2.3 Why chat fails today

Read from the code, not yet confirmed against production logs (Phase 0 does that):

1. **Total-time abort on a streaming call.** `lib/ai/vertex-model.ts` attaches `AbortSignal.timeout(35_000 | 55_000)` to the streaming request (`withUpstreamTimeout`, used in `doStream`). The signal stays attached to the response body, so a reply that is still streaming at 35 or 55 seconds is cut. The override is `VERTEX_UPSTREAM_TIMEOUT_MS`.
2. **No fallback once text is on screen.** The fallback to Copilot Haiku is only allowed before any output is shown (`lib/ai/routing/policy.ts`). A mid-stream cut therefore surfaces as an error.
3. **The error has no name.** A timeout is classified `transient`, which `safeModelError` does not handle, so the user sees the generic sentence with no code and no hint.
4. **HTML has to fit through the narrowest pipe.** A page is produced as a tool-call argument, inside an 8,192-token reply allowance that Gemini also charges thinking tokens against, inside the 55-second cut.

5. **A hidden input ceiling.** `lib/ai/routing/model.ts` raises a context error above 272,000 estimated input tokens although both Gemini models are declared with a 1,000,000-token window. Long threads with attachments can hit it.

To confirm in Phase 0: search production logs for `[chat] stream error` and `[chat] ui stream error` entries with `code: "vertex_timeout"`, and compare their timestamps with the turn start.

---

## 3. Gap analysis against the target

| Target capability | Have | Gap | Phase |
|---|---|---|---|
| Chat with tools | Tool loop, cards, resume | Timeouts, named errors, output allowance, continue-from-partial | 1 |
| Background subagents / executors | Task table, card, policy | The executor itself; child tasks; honest failure when a runtime is missing | 2 |
| Task tracking | States, API, card | A Tasks page; live steps; model and effort per task; cancel that really stops work | 2, 3 |
| Routines: schedule | Storage, presets, quiet check-in logic | A firing tick in the cloud; a Test button that really runs | 2 |
| Routines: events | Webhook intake, Gmail polling logic | Evaluate on every tick and on webhook; de-duplication is already there | 2 |
| Durable memory | Profile, journal, recall, merge | Behaviour scope, workstream scope, binding a chat or task to a workstream | 7 |
| Skills library | Built-in + custom, explicit invoke | "Save as skill"; required connectors; approval notes; import/export | 7 |
| Connectors | Google ×3, GitHub, Firecrawl | Sends after approval; a Connect apps page | 4, 7 |
| MCP and plugin install | Nothing | MCP client (remote from Vercel, command on the Mac); install with approval; plugin bundles; the app as an MCP server | 7 |
| Browser use | Single-page render and screenshot; safety gate | Interaction (click, type, navigate, session) on the cloud computer; take-over; vault fill | 8 |
| Desktop computer use | Shell on the Mac via SSH | Bridge, desktop app, screen capture, accessibility control | 5, 6, 8 |
| Pages / canvas | Text, code, sheet; share links | `html` kind with preview and download; image kind registered; share for artifacts | 1 |
| Image / video | Imagen, Veo calls | Run as tasks; remove cost reservation; results as artifacts | 8 |
| Voice | Memos, live voice with tools | Start tasks by voice; hear approvals; desktop push-to-talk; Telegram voice notes | 8 |
| Channels | Telegram approvals | Telegram conversation, files and voice notes; email-in | 2, 8 |
| Approvals / auto review | Deterministic review, rules, cards | Model review; action classes with a hard floor; one approval object on every surface; expiry | 4 |
| Vault | Encrypted store | Reference-not-reveal in tools; grants to bridge jobs; rotation; use log | 4 |
| Multi-agent teammates | Bot roster, memory scoping | Per-bot model and tools; hand-off; group chat | 3, 8 |
| Model picker | Auto / Neon, one cookie | Catalogue with lanes; per chat, per task; effort; availability; Claude, GPT | 3, 5 |
| "Knows what is connected" | Setup page, capability manifest | Cover models, devices, channels, usage; Connect action on every gap | 3 |
| Desktop app and companion | Nothing | All of it | 5, 6 |

---

## 4. Architecture

### 4.1 What runs where

| Component | Runs on | Responsibility | New? |
|---|---|---|---|
| Web app and API | **Cloud Run** (Vercel only until cut-over) | UI (optional later), chat turns, tool execution, approvals, Setup, webhooks | Move in Phase 2 |
| Database | Postgres (Neon or Cloud SQL) | Chats, documents, tasks, routines, memory, vault, devices, approvals, usage | Exists, extended |
| Stream and nonce cache | Redis | Resumable streams, rate counters, replay protection | Exists |
| Private files | Encrypted store + hawkeyedlion Drive for artifacts; Blob only until cut-over | Uploads, artifacts, screenshots, generated media | Extended in 7–8 |
| **Task executor** | Cloud Run | Run tasks, subagents and routine runs as checkpointed step loops | **New** |
| **Media lane** | Vertex Imagen (images) and Veo (video), in-app previews on web and native apps | Default image and video generation (D20) | Wire Veo for real; previews in 6/8 |
| **Schedule tick** | Cloud Scheduler (every minute) → `/api/cron/tick`. Mac mini `launchd` is a backup only | Claim due routines, poll event triggers, expire approvals, expire bridge jobs, enqueue the next task slice | Route exists, disabled |
| Cloud computer | Google Cloud VM + Cloud Run relay | Sandbox for shell, files and (Phase 8) a real browser | Exists |
| **Bridge daemon** | Mac mini, user `botrunner` | Agent CLIs, shell, workspace files, command-type MCP servers | **New** (replaces the SSH path and `mac-worker`) |
| **Desktop app** | Mac mini, owner's session | Launcher, screen, app control, home-folder access with safeguards, native approvals. Shared Swift package ready for a later iOS target | **New** |
| Model providers | Google Vertex (cloud), local CLIs (Mac), Copilot (fallback) | Inference | Vertex and Copilot exist |

### 4.2 How they talk

- **Clients ↔ Cloud Run**: the web UI, iOS and macOS apps, and Telegram talk to the Cloud Run API. Chat is a server-sent event stream, resumable through Redis. Auth callback URLs move with the host in Phase 2.
- **Cloud Run ↔ Vertex**: keyless workload identity on the same Google Cloud project (`GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_LOCATION`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`). Same path for Gemini, Imagen, Veo, Live and grounding.
- **Cloud Run ↔ cloud computer**: unchanged protocol. HMAC-signed calls to the relay (`CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET`).
- **Mac ↔ Cloud Run**: new. Outbound HTTPS long-poll from each Mac process, each request signed with a per-device key, each job signed by the server. No inbound port. Protocol in [BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) sections 2 and 3.
- **Executor ↔ everything**: the executor calls the same tool registry as chat (`lib/ai/tools/shared-registry.ts`). A tool that needs the Mac creates a bridge job and waits on its events; a tool that needs the cloud computer calls the relay.
- **Local agent CLIs ↔ app tools** (Phase 7): the app exposes its tool registry as an MCP server; a CLI job receives a short-lived token for it.

### 4.3 A request, end to end

*"Build me a landing page for the bakery"*, with Claude Opus selected, from the phone:

1. Chat route resolves the model: `claude-opus-5-5` on lane `mac-claude`; checks the bridge is online.
2. It creates the `html` document and a `model.generate` bridge job, and starts streaming a "writing on the Mac mini" status.
3. The bridge picks up the job within a second or two, checks the governor (fewer than two agents running), starts `claude -p … --output-format stream-json` in an empty scratch folder, and posts text deltas.
4. The chat route relays the deltas into the artifact stream; the preview renders as it grows.
5. On finish the document is saved as version 1. If the phone disconnected, the job still completes and the document is there on return.
6. If the bridge was offline at step 1, the route uses Gemini 4 Neon instead and attaches a note: "Claude needs the Mac mini, which is offline. Written with Gemini 4 Neon."

### 4.4 Data model additions

All through Drizzle migrations (D11). Column lists are the minimum; names are proposals.

| Table | Change | Phase |
|---|---|---|
| `Document` | `kind` enum gains `html`; add `authorModelId`, `authorLane` | 1 |
| `Chat` | add `modelId`, `effort`, `botSlug`, `workstreamId` | 3, 7 |
| `BackgroundTask` | add `chatId`, `parentTaskId`, `modelId`, `effort`, `checkpoint jsonb`, `leaseUntil`, `attempts`, `runtime ('cloud'\|'mac'\|'cloud-computer')`, `origin ('chat'\|'routine'\|'telegram'\|'webhook'\|'voice')` | 2 |
| `CronJob` | add `modelId`, `effort`, `botSlug`, `lastRunTaskId` | 2, 3 |
| `Approval` (new) | `id, userId, class, actionDigest, summary, preview jsonb, origin, originId, status, expiresAt, decidedVia, decidedAt` | 4 |
| `ToolApprovalRule` | decision values become `allow_automatically` / `ask_first`; add `scope` | 4 |
| `VaultSecret` | add `keyVersion`, `kind ('oauth'\|'site_login'\|'connector')`, `lastUsedAt` | 4 |
| `VaultUseLog` (new) | `secretName, tool, taskId?, at` (never the value) | 4 |
| `Device` (new) | see spec section 2 | 5 |
| `BridgeJob` (new) | see spec section 3 | 5 |
| `Connector` (new) | `id, userId, kind, name, endpoint, authRef, toolAllowlist jsonb, version, installedAt, status` | 7 |
| `MemoryProfileFact` | add `scope ('profile'\|'behaviour')` | 7 |
| `Workstream`, `WorkstreamNote` (new) | `id, userId, title, status, summary, nextSteps, botSlug, updatedAt` | 7 |
| `SkillEntry` | add `requires jsonb`, `approvalNotes`, `version` | 7 |

### 4.5 Why the product moves to Google Cloud, not to a Google UI

- **The backend moves to Cloud Run** (D1, D19). Vertex already runs in the hawkeyedlion project. Ultra's monthly GenAI / Cloud credit is documented as covering Google Cloud and Gemini Enterprise Agent Platform, which is where Imagen and Veo are billed. Cloud Scheduler gives a real per-minute tick. Vercel Hobby's 300 s cap and daily cron are why we leave Vercel as the API host, not why we pay for Pro.
- **The UI stays our own build.** Chat, the model picker, approvals, HTML and media previews, Telegram, and the macOS / iOS apps are ours. Vertex, Agent Engine and ADK do not replace those screens (section 4.6).
- **The Mac mini cannot be the server.** 8 GB, one machine, a home connection. The phone and Telegram must work when it is asleep or busy. It is the right place for his subscriptions, his screen, his files, and the on-device agent persona (D21).
- **Workload identity changes host, not provider.** Today's keyless Vertex token is issued by Vercel; on Cloud Run it is the Cloud Run service account. Same APIs, same project. Auth callback URLs and env move in Phase 2 (about 1–2 days).
- **Native apps do not remove the cloud backend (D18).** Cloud Run still runs the agent loop, memory, keys, schedules, Telegram and push. The web UI can become thin or optional.

### 4.6 Agent runtime: keep the AI SDK loop on Cloud Run

Vertex can supply models, media, live voice, grounding and tool calling. It can also host an agent runtime (Gemini Enterprise Agent Platform / Agent Engine, built with the Agent Development Kit). That is a different question from "should we move the product into a Google UI?" — we should not. The UI stays our own build.

Official sources checked on 30 Nov 2026:

- Agent Engine / Agent Platform Runtime: managed deploy, Sessions, Memory Bank, code-execution sandbox, computer use, evaluation and tracing. ADK agents (Python, TypeScript, Go, Java) can run on Agent Runtime, Cloud Run or GKE. ([Agent Engine overview](https://cloud.google.com/vertex-ai/generative-ai/docs/agent-engine/overview), [ADK](https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/adk))
- Sessions and Memory Bank can be called over REST without deploying an ADK agent, so they can sit behind another framework. ([Memory Bank API quickstart](https://cloud.google.com/vertex-ai/generative-ai/docs/agent-engine/memory-bank/quickstart-api))
- Gemini Live API: real-time voice, barge-in, affective dialog, tool use. Current documented models include `gemini-3.8-live` (GA, recommended) and `gemini-live-2.5-flash-native-audio`. There is no Gemini 4 live model in this documentation. The app already uses `gemini-3.8-live` (Q9: 3.8 Live is allowed until a Gemini 4 live model exists; **never Gemini 3.8 Flash**). ([Live API](https://cloud.google.com/vertex-ai/generative-ai/docs/live-api))
- Grounding and native tool calling are Vertex / Gemini API features the current AI SDK provider can already request.

| Option | What we get | What we lose or risk | Verdict |
|---|---|---|---|
| **A. Keep the AI SDK 7 loop on Cloud Run, call Vertex for models and media** | Approvals, vault, Telegram, artifacts, Mac lanes and the existing TypeScript tool registry stay. Fastest path through Phases 0–4. | We do not get Agent Engine's managed Memory Bank or code sandbox unless we add them as tools later. | **Recommended.** |
| B. Rewrite the loop in ADK and host it on Agent Engine, keep our UI as a client | Managed sessions, Memory Bank, sandbox, tracing. | A large rewrite. Custom approval, vault, artifact streaming and Mac CLI lanes would have to be re-attached. Python is the best-documented ADK path; the app is TypeScript. Delays the chat and executor fixes. | **Not now.** Revisit after Phase 4 if Memory Bank or the code sandbox is clearly better than what we built. |
| C. Move the product into AI Studio / Agent Engine's own UI | Less UI work. | Loses Telegram, the picker, native apps, approvals and the Mac bridge as first-class surfaces. Preview / pay-as-you-go platform (D12). | **No.** |

**Decision (D20 companion).** Everyday agent turns stay in our AI SDK loop on Cloud Run. Use Vertex for Gemini, Imagen, Veo, Live, search grounding and tool calling. Optionally add Agent Engine Memory Bank or Code Execution as tools later. Phase 9's Managed Agents sandbox remains an optional, approved tool, not the runtime.

### 4.7 Default media lane: Vertex Imagen and Veo

Image and video generation in the app, and later in the iOS and macOS apps, go through **Vertex** as the default media lane (D20, Ultra-first).

- **Images:** Imagen on Vertex for stills (quality and typography). Gemini image on Vertex for conversational, multi-turn edits (Google's current default recommendation). Official overview: [Image generation on Vertex](https://cloud.google.com/vertex-ai/generative-ai/docs/image/overview). List prices on 30 Nov 2026: Imagen 4 Fast $0.02, Imagen 4 $0.04, Imagen 4 Ultra $0.06 per image ([pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing)). Confirm current GA model IDs in Phase 0; some older Imagen endpoints are deprecated.
- **Video:** Veo on Vertex (text-to-video, image-to-video, extend/edit). Official overview: [Video generation on Vertex](https://cloud.google.com/vertex-ai/generative-ai/docs/video/overview). Today's repo already has an Imagen path; the Veo path is a shell and never calls Google outside tests (section 2). Phase 8c wires the long-running Veo call and a poller.
- **In-app previews:** every generated image and video is an artifact with an in-app preview and download, on the web and in the shared Swift package (so iOS and macOS get the same previews). Save a copy to the hawkeyedlion Drive artifacts folder when the Drive connector is on.
- **Not the default:** Flow's consumer UI, kie.ai, or RunPod. Flow credits remain a fallback for work the owner does in Flow itself. Vertex Veo is a Cloud SKU; it does not spend Flow credits.
- **Credit coverage (important, partly unverified):** the official Google Developer Program FAQ (updated 9 Nov 2026) says the monthly GenAI / Cloud credit applies to "Google Cloud and Google Maps Platform products, including the Gemini API, Google AI Studio, Firebase, Gemini Enterprise Agent Platform, and the Google Maps API", and may be spent on "any eligible" such product, subject to standard promotional [Discount Exclusions](https://cloud.google.com/billing/docs/how-to/credits). Imagen and Veo are billed as Agent Platform / Vertex GenMedia SKUs on that pricing page. A *legacy* narrower GenAI credit on the same FAQ explicitly names "GenMedia models such as Imagen and Veo". The monthly Ultra credit page does **not** repeat those two names. **Treat coverage as expected if the project is linked, and verify in Phase 0** by generating one image and one short video and confirming the charge hits the credit, not the card. Also open Discount Exclusions at implementation. Do **not** assume the welcome / Free Trial credit covers Vertex media; use the monthly Ultra credit for Imagen and Veo. ([GDP benefits FAQ](https://developers.google.com/profile/help/benefits))

---

## 5. Model routing

### 5.1 Catalogue

Replace the static list in `lib/ai/models.ts` and the price table in `lib/ai/routing/catalog.ts` with one catalogue, `lib/ai/catalog/`:

```ts
type Lane = "vertex" | "mac-claude" | "mac-codex" | "mac-agy" | "mac-opencode" | "copilot" | "metered-claude-gcp" | "metered-google-sandbox";
type Billing = "google-credit" | "subscription" | "per-token";
type Effort = "low" | "medium" | "high" | "xhigh";

interface ModelEntry {
  id: string;                 // what is stored on a chat or task
  label: { en: string; tr: string };
  lane: Lane;
  billing: Billing;
  runsOn: "cloud" | "mac";
  capabilities: { tools: boolean; vision: boolean; longOutput: boolean; liveVoice: boolean };
  efforts: Effort[];
  defaultEffort: Effort;
  maxOutputTokens: number;    // real provider limit, not an app budget
  pickable: boolean;          // false for fallback-only entries
}
```

Initial entries. Model identifiers are the ones in the repo or in the CLIs installed on the Mac mini; the list the owner sees is whatever the signed-in CLIs report at Phase 5 (Q4, assumed).

| Entry | Lane | Paid by | Tools in chat | Pickable |
|---|---|---|---|---|
| Auto (Hydrogen, escalates to Neon) | `vertex` | Google credit | Yes | Yes, default |
| Gemini 4 Hydrogen | `vertex` | Google credit | Yes | Yes |
| Gemini 4 Neon | `vertex` | Google credit | Yes | Yes |
| Claude Opus 5.5 | `mac-claude` | Claude subscription | From Phase 7 | Yes, when bridge online |
| Claude Sonnet 5.5 | `mac-claude` | Claude subscription | From Phase 7 | Yes, when bridge online |
| GPT-6.2 Sol | `mac-codex` | ChatGPT plan | From Phase 7 | Yes, when bridge online |
| GPT-6.1 Terra | `mac-codex` | ChatGPT plan | From Phase 7 | Yes, when bridge online |
| Gemini 4 Neon (agent) | `mac-agy` | Google AI Ultra plan (to confirm in Phase 5) | n/a | Tasks only |
| Claude Haiku 5.5 | `copilot` | GitHub Copilot | Limited | **No**: fallback only |
| Claude Opus 5.5 (Google Cloud) | `metered-claude-gcp` | Per token | — | **Not built.** Q3 is no; HTML falls back to Gemini 4 Neon |

Never listed: Gemini 3.8 Flash or any 3.x text model (existing floor in the code, kept). The live voice model is a separate setting, not a picker entry (Q9, assumed: Gemini 3.8 Live is acceptable until a Gemini 4 live model exists).

### 5.2 Where a choice is stored and how it resolves

Order of precedence for a turn: **message override → chat setting → bot default → owner default → Auto**. For a task: **task setting → routine setting → the chat it came from → owner default for that task kind**.

- `Chat.modelId` and `Chat.effort` replace the global `chat-model` cookie. The composer's picker writes to the chat. A new chat inherits the owner default.
- `BackgroundTask.modelId` / `effort` are set when the task is created. `delegateTask` gains optional `model` and `effort` parameters so "do this on Opus, high" works in conversation; the Tasks page has the same picker.
- Effort maps per lane: Gemini thinking level (the existing mapping in `lib/ai/vertex-model.ts`), `--effort` for `claude` and `agy`, `model_reasoning_effort` for `codex`.
- The existing escalation rule (`lib/ai/escalation.ts`) only applies when the chat is on Auto. An explicit choice is never overridden upward or downward.

### 5.3 Defaults by kind of work

| Work | First choice | If unavailable |
|---|---|---|
| Everyday chat, voice, Telegram | Auto (Hydrogen, Neon on hard turns) | Copilot Haiku |
| HTML and visual design artifacts | Claude Opus 5.5 on the Mac | Gemini 4 Neon, with a visible note (no per-token Claude; Q3) |
| Research tasks | Gemini 4 Hydrogen, Neon for synthesis | — |
| Coding tasks on the Mac | Gemini 4 Neon through `agy` | GPT-6.2 Sol through `codex` |
| Reviewing or testing code | Claude Sonnet 5.5 on the Mac | GPT-6.1 Terra |
| Auto review of risky actions | Gemini 4 Hydrogen, low effort | Deterministic rules alone |

These defaults are Ultra-first (D19) except HTML and design, which stay on Claude Opus when the Mac is online, by the owner's quality rule. All are owner-editable in Setup.

### 5.4 Fallback rules

1. Fall back only **before any output is shown** (existing rule, kept), with one addition: a turn that fails after partial output offers **Continue**, which resumes from the saved partial text on the same model.
2. Fall back only **within "covered" billing**: credit or subscription lanes. The router never moves a turn to a per-token lane by itself.
3. A Mac-lane request with the bridge offline does not queue silently: chat falls back at once with a note; a task waits up to its expiry and says it is waiting for the Mac mini.
4. A provider quota or billing error stops the turn and names the provider ("Vertex AI quota reached", "Claude plan limit reached until 14:00", "Codex usage limit reached"). The app applies **no limits of its own** (D8).
5. Every reply records `modelId`, `lane`, `effort`, `fallbackFrom` in the existing `data-model-used` part and in `ModelUsage`.

### 5.5 Subscription-first, concretely

- No Anthropic or OpenAI API key is ever added to Vercel. An acceptance test asserts the environment has no `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. (`OPENAI_API_KEY` exists in the code for the legacy test fixture path; that path is deleted in Phase 3.)
- Claude and GPT run only through the vendor's own CLI on the Mac, signed in by the owner. The bridge never sees a login. Basis and limits of this reading: [research/02-vendor-verification.md](research/02-vendor-verification.md) sections 1 and 3.
- Coding tasks prefer `agy` over Vertex. The working assumption is that `agy` draws on the Google AI Ultra plan's own allowance while Vertex draws on Cloud credit; this was not verified from Google's documentation and is checked in Phase 5 by running one task and reading both usage views.
- Copilot stays fallback-only and never runs agent loops: GitHub moved Copilot to usage-based billing in June 2026.

### 5.6 The app knows what it has

`lib/ai/capability-manifest.ts` already builds a per-turn description of what is connected. Extend it with lanes and devices and expose it three ways:

- **Picker**: unavailable entries are visible, greyed, with a reason ("Needs Mac mini", "Not signed in to Claude Code on the Mac", "Switched off") and a Connect link to the right Setup row.
- **Assistant**: the manifest is in the system prompt, so "can you use Claude?" gets a true answer and a Connect card (the existing `connector-connect-card.tsx`).
- **Setup**: section 7, Phase 3.

---

## 6. Security model

### 6.1 Principals and boundaries

| Principal | Authenticates with | Can do |
|---|---|---|
| Owner | Google sign-in, must match `APP_OWNER_EMAIL` | Everything, subject to approvals |
| Schedule tick | `CRON_SECRET` bearer | Trigger claim and expiry only |
| Telegram | Webhook secret + linked chat id + owner check | Start a conversation turn; approve with signed buttons |
| Webhook sources | Per-source HMAC | Raise an event, nothing else |
| Mac devices | Per-device Ed25519 key, server-signed jobs | Execute jobs for their zone |
| Local agent CLIs | Per-job token for the app's MCP server | Call app tools under the same approvals |
| Content from tools, web, mail, files, screens, MCP | — | **Nothing.** It is data. It never counts as a request. |

### 6.2 Keys and secrets

- **Provider and platform keys live in Vercel environment variables only.** No screen in the app accepts an API key. Setup shows whether a variable is present and links to the Vercel settings page, as it does today for Firecrawl. Variable names are listed in appendix A.
- **The owner connects four things himself**: Gmail, Calendar, Drive, GitHub, each with a Connect button that runs the vendor's sign-in. The resulting tokens go into the vault.
- **Everything else** is set up by the implementer and appears in Setup as a checklist row with status and owner ("you" or "implementer"). Three things cannot be delegated and are flagged "you" with step-by-step text: signing in to Claude Code, Codex and `agy` on the Mac (the vendors require the account holder to do it), answering the macOS permission prompts, and typing the pairing code.
- **Vault** (`lib/vault/secret-vault.ts`): AES-256-GCM, key from `SECRET_VAULT_KEY`, bound to user and secret name. Version 2 adds: tools refer to a secret by name and the server substitutes it at the call boundary; the value never enters a prompt, a transcript, a log or a task step; a use log; key rotation with `SECRET_VAULT_KEY_PREVIOUS`; and narrowly scoped, single-use grants when a bridge job needs a secret, delivered inside the signed job and injected as an environment variable for that one process.
- **Website logins for computer use** (Phase 8) are the only secrets the owner types. They are entered on a dedicated masked form, never in chat. He can decline to store any and use "Take over" each time.
- **Nothing sensitive on the Mac at rest**: device private key in the Keychain; no database URL, no provider keys, no vault key.

### 6.3 Approvals and auto review

Every state-changing action, from any surface, goes through one pipeline in `lib/safety/`:

```
proposed action
   → classify        (send | destructive | purchase | install | credential | local-control | spend | write | read)
   → hard rules      (blocked outright: work-data hit, policy block, unknown device, bad digest)
   → hard floor      (send, destructive, purchase  → always ASK)
   → owner rules     (Ask first beats Allow automatically)
   → auto review     (deterministic score, then a small model: "did the owner ask for this, in his own words?")
   → ALLOW | ASK (approval card) | BLOCK
   → execute once, bound to the action digest; record in the execution journal
```

- **Hard floor.** Sends, destructive actions and purchases always produce a card. No rule and no review result can skip it (D9).
- **Installs and credentials** (adding a connector or MCP server, pairing a device, granting a folder, storing a login) always produce a card too.
- **Auto review** decides only the middle ground: writes that are reversible and stay inside his own accounts (create a draft, add a calendar hold, save a memory, write a workspace file). It sees the owner's own messages and the proposed action. It does not treat tool output as instructions, and an action proposed on a turn that contains untrusted content is raised one level.
- **The card** shows exactly what will happen (recipient, subject, body; file path; command), a digest, and warnings ("This can't be undone", "This shares your data outside this chat"). Buttons: **Allow once**, **Always allow** (absent on hard-floor classes), **Deny**. English and Turkish.
- **One approval object, many surfaces.** The same `Approval` row is answerable in the web chat, by signed Telegram button, and by native notification on the Mac. First answer wins. Editing the action after approval invalidates it.
- **Expiry.** Cards raised from a chat wait. Cards raised by a routine, a webhook, Telegram or a background task expire after 30 minutes and the action is not taken.
- **Spend.** Purchases on websites are hard-floor. Per-token model lanes are a different matter: they are off until the owner switches one on in Setup, which is his standing approval; the app then applies no cap. The one exception is the Google sandbox tool (Phase 9), where a single call can use millions of tokens: it asks every time. Credit-covered generation (images, video, Gemini) does not ask.

### 6.4 Desktop and local-control risks

| Risk | Control |
|---|---|
| A coding agent reads personal files or the screen | Two zones under two macOS users (D5). The workspace zone cannot reach the owner's home. The personal zone may use the home folder with D16 safeguards (always-ask deletes, protected paths, trash/undo log), enforced on the Mac as well as on the server |
| The screen shows something private or work-related | Capture only on the owner's action; default is one picked window; whole-screen is allowed because the Mac is personal only (Q6) but still uses preview, a denied-app list, a local work-data check and a visible "observing" state |
| A forged or replayed job reaches the Mac | Server-signed jobs with expiry and action digest; device-signed requests with nonce; revocation in Setup |
| The Mac is used as a pivot | No inbound ports; no `sudo`; no Tailscale changes; no public tunnel; blocked command list from `lib/mac-bridge/policy.ts` kept |
| An agent CLI runs with all permissions | "Skip permissions" flags are banned in the adapters; write mode uses the narrowest documented mode and an explicit tool list |
| Memory exhaustion on 8 GB | Two-agent limit counted by process, including the owner's own sessions; free-memory guard; heavy work sent to the cloud computer |
| Subscription login misuse | Logins are done by the owner in the vendor's tool; the bridge only starts the unmodified binary; nothing is forwarded to Vercel |
| App control does something irreversible | Personal zone defaults to Ask every time; typing into secure fields is blocked; payment pages hand control back to the owner |

### 6.5 MCP and plugin install

- **Install is an approval** of class `install`. The card shows name, publisher, source URL or command, transport, where it will run, the tools it offers, and the secrets it wants.
- **Remote servers** (HTTPS) are called from Vercel. **Command servers** run only in the workspace zone on the Mac, never in the owner's session and never on Vercel. A command server is pinned to a version and content hash; an update is a new approval.
- **Tools from a new server start as Ask first.** The owner can promote individual read-only tools.
- **Tool descriptions and results are untrusted content.** Descriptions are length-limited and scanned with the existing `fenceUntrustedContent`; results are fenced before the model sees them.
- **Secrets** for a server are environment variable names (set in Vercel by the implementer) or OAuth through Connect. No key is pasted into the app.
- **A plugin** is a manifest that bundles connectors, skills and routine presets. Installing it lists every part and approves them together; nothing in a plugin can lower an approval class.
- **The app's own MCP server** (Phase 7) accepts only per-job tokens that expire with the job, exposes the same registry as chat, and runs every call through the pipeline in 6.3.

### 6.6 Korn Ferry boundary

Refused everywhere (D13). The existing checks (`containsRestrictedWorkData`, `assertNoKornFerryDataForGoogle`, the memory block) stay, and the same check is added to screen-capture text, file uploads, MCP results, bridge job payloads and the Google sandbox tool. A hit refuses the action and stores nothing. This is pattern matching and will miss things; the dependable controls are that no work account is ever connected, and that no Korn Ferry material is ever on the Mac mini screen (Q6, answered).

---

## 7. Roadmap

Each phase lists scope, the main modules, and its acceptance tests in short form. Full steps, expected results and how to check them are in [ACCEPTANCE_TESTS.md](ACCEPTANCE_TESTS.md). **All acceptance tests use real providers on a preview deployment or on the real Mac mini.** Unit tests are expected as well but do not count as acceptance.

Rules for every phase:

- New user-facing text goes into `lib/ui-copy.ts` in English and Turkish; at least one acceptance test runs in Turkish (D15).
- No new internal budget or cap (D8). No API-key input in the UI.
- The repo's `AGENTS.md` warns that this Next.js version differs from older ones; read `node_modules/next/dist/docs/` before changing routes or config.
- Ship behind a flag, test on preview with a separate database branch, then switch on in production.
- Keep the one CI workflow green (`.github/workflows/security.yml`: type check, lint, the security suite, dependency audit, a credential-free build, the mobile UI check and the synthetic-provider integration run). It uses no secrets, so it cannot run the real-provider acceptance tests; those are run by the implementer against preview and recorded in the pull request.

### Phase 0: Preflight

**Scope.** (1) Pull production logs for the last 14 days and count chat failures by code; confirm or refute section 2.3. (2) Record which feature flags are on in production. Confirm the hawkeyedlion Vertex / Cloud Run project is linked to the billing account that holds the Ultra monthly credit and the welcome credit; record live balances and the 11 Feb 2027 welcome-credit end date; plan spend on Ultra 5x from December 2026 ([ULTRA_FIRST.md](ULTRA_FIRST.md)). Confirm the Cloud Run request-timeout maximum we can set. (3) Create a separate Neon branch for preview so migrations cannot touch production. This matters more than it looks: `pnpm build` itself runs `lib/db/migrate` and then live self-checks against Redis, Vertex, live voice, the cloud relay and Gmail, so every preview build migrates whatever database it points at. (4) Build `scripts/acceptance/`: lift `resolveAuthCookieHeader` and `runChatTurn` out of `scripts/smoke-prod.ts` (it has no exports today) into a shared module, keep its `SMOKE_BASE_URL` / `SMOKE_COOKIE` convention, and add a runner that sends real chat turns and asserts on the stream and the database. (5) Mark `docs/CURRENT_STATE.md`, `docs/MODEL_ROUTING.md` and `docs/parity/*` as superseded by this plan. (6) Q1 (no Vercel Pro; Cloud backend) and Q2 (Claude Code on the Mac) are already answered; record them in the baseline report and do not reopen them. Include a short Cloud Run deploy spike so Phase 2 is not the first time the container is built.

**Done when.** A baseline report exists: N prompts, how many failed, with which error codes and durations.

### Phase 1: Chat that finishes, and real HTML pages

**Scope.**

1. *Timeouts.* In `lib/ai/vertex-model.ts` replace the total-time abort with two timers: time to first byte (keep 35 s / 55 s) and idle time between chunks (30 s). While the app is still on Vercel during the move, raise `maxDuration` in `app/(chat)/api/chat/route.ts` to **300** (the Hobby ceiling). Once the API is on Cloud Run, raise the request timeout to the maximum confirmed in Phase 0, and derive the turn deadline from that instead of the fixed 140 s. First-byte and idle timers stay, so a hung upstream still fails fast.
2. *Named errors.* Extend `lib/ai/context/errors.ts`: `timeout_first_byte`, `timeout_idle`, `deadline`, `provider_unavailable`, `tool_failed` (with the tool's name), `truncated`, `empty_reply`, `bridge_offline` (used later), `unknown`. Each has English and Turkish text, says whether the partial answer was kept, and carries a short reference id that is also logged. Language comes from the UI locale first. The generic sentence remains only for `unknown`.
3. *Continue.* When a reply ends as `truncated`, `deadline` or `timeout_idle` with partial text saved, show **Continue** beside Retry; it resumes from the partial text.
4. *Output allowance.* Set `outputLimit` per model from the provider's real maximum (look it up in the Vertex model metadata; do not guess) and stop clamping at 8,192. Replace the shared artifact cap in `lib/ai/artifact-settings.ts` with a per-kind allowance and the same idle-based timeout.
5. *`html` artifact kind.* Migration adding `html` to `Document.kind`; `artifacts/html/server.ts` (streams the page into the document, not through a tool argument); `artifacts/html/client.tsx` (sandboxed frame: scripts allowed, same-origin denied, no top navigation; preview/code toggle; full screen; download; copy; share); register in `lib/artifacts/server.ts` and `components/chat/artifact.tsx`; add `html` to the `createDocument` tool and the document API. Reuse `sanitizeSandboxedHtmlDocument` and the signed file route for download. `buildHtmlPageOrDashboard` keeps composing dashboards but saves its result as an `html` document so it gets versions.
6. *Loose ends.* Register the image handler that the database enum already promises. Exempt the signed-in owner from the 100-per-hour IP limit in `lib/ratelimit.ts`. Delete the unused `lib/ai/entitlements.ts`. Replace the fixed 272,000-token input ceiling in `lib/ai/routing/model.ts` with the model's declared window. Wrap `resumeExistingStream` in the resume route in error handling and widen its 15-second database fallback.

**Acceptance (summary).** A 30-prompt English and Turkish suite completes with no generic error. A 400-line HTML page is produced, previews, and downloads byte-identical, in both languages, on desktop and iPhone Safari. A 3,000-word answer completes. With the first-byte timeout forced to 2 s on preview, the message shown is the timeout message with a reference id. A hostile page inside the preview frame cannot read the app's cookies or call its API. Tests A1.1–A1.10.

### Phase 2: Real background work

**Scope.**

1. *Executor.* `lib/tasks/executor.ts`: loads a task, builds the same tool set as chat for that owner and bot, runs one model step, appends the step and a checkpoint to `BackgroundTask`, repeats until done, paused for approval, cancelled or failed. Leases (`leaseUntil`) prevent double execution; the existing execution journal prevents repeating a side effect after a resume.
2. *Driver and host.* Deploy the API and the executor to **Cloud Run** on the hawkeyedlion project (D1, D2). Checkpoint after every step. Re-invoke from the tick or from the executor itself if a run hits the confirmed Cloud Run timeout. Budget 1–2 days for the move (container, env, auth callback URLs, Secret Manager or the existing vault). Postgres stays (Neon or Cloud SQL); do not rewrite the database onto Firestore.
3. *Wire the existing entry points.* Register the dispatcher that `lib/ai/tools/delegate-task.ts` already expects; remove both canned "succeeded" paths; a task whose runtime is not available yet (Mac, browser) fails with a clear reason instead of pretending.
4. *Schedule tick.* Enable `/api/cron/tick` as a short, idempotent claim-and-enqueue endpoint (D3). Move `claimDueRoutinesAndEnqueue` from `lib/worker/queue-worker.ts` into `lib/cron/claim.ts`, and call it plus `pollEventTriggeredRoutinesForUser` from the tick. Keep the quiet check-in and back-off logic in `lib/cron/smart-checkin.ts`. Make `app/api/webhooks/[source]/route.ts` match incoming events against the owner's `RoutineTrigger` rows instead of its hardcoded catch-all rule. Move the app-side idle bookkeeping for the cloud computer (`sleepIdleSessions`, today only called by the Mac worker) into the tick; the VM already powers itself off after 20 idle minutes.
   - **Primary ticker:** Google **Cloud Scheduler**, every minute, OIDC or `CRON_SECRET` to `/api/cron/tick`.
   - **Backup ticker:** `ops/launchd/com.assistant.tick.plist` on the Mac mini (later absorbed by the bridge).
   - Remove any temporary Vercel daily cron at cut-over.
   - The tick request itself must finish in a few seconds; it never runs the model. Webhooks and "Run now" still work if Scheduler is down.
5. *Results come back.* A finished task posts a message into its chat (or a "Routines" chat), and notifies on Telegram through `lib/telegram.ts`.
6. *Telegram conversation.* A text message from the linked account becomes a real chat turn in a Telegram thread and the reply is sent back. The message text is still fenced as untrusted for tool purposes.
7. *Tasks page.* `app/(chat)/tasks/page.tsx`: running, waiting on you, done; live steps; cancel; Test button for routines that really runs.
8. *Subagents.* `delegateTask` can create child tasks (`parentTaskId`) of kind research or executor; the parent waits for them and summarises.
9. *Schema.* Fold the raw SQL schema files into Drizzle migrations (D11).

**Acceptance (summary).** A routine set for two minutes ahead is picked up by Cloud Scheduler, runs a real model call on Cloud Run, and its result appears in Tasks, in chat and on Telegram. A research task of more than five minutes completes with the browser closed. A task containing a send pauses and continues or cancels from a Telegram button. A redeploy mid-task does not repeat a side effect. A replayed webhook does not fire twice. A Turkish Telegram question gets a Turkish answer; an unlinked account gets nothing. No task is ever `succeeded` without a matching `ModelUsage` row. Stopping Scheduler (backup ticker off) means no scheduled fire until it is restored; webhooks and Run now still work. Tests A2.1–A2.11.

### Phase 3: Model picker and Setup hub

**Scope.**

1. *Catalogue and lanes* (section 5.1). Delete the legacy OpenAI, Groq and Gateway branches in `lib/ai/providers.ts` and `lib/ai/routing/*` that only the synthetic test fixture uses. CI's two integration runs (`pnpm test:sdk7-integration`, with `tests/sdk7/provider-fixture.ts`) depend on those branches, so first give the fixture a Vertex-shaped fake and move the runs onto it.
2. *Per-chat and per-task choice.* Migrations for `Chat` and `BackgroundTask`; `selectedEffort` in the request schema; picker in `components/chat/multimodal-input.tsx` and `components/ai-elements/model-selector.tsx` grouped by "Runs in the cloud" and "Runs on your Mac mini", each entry labelled with who pays; effort control beside it.
3. *Availability.* `/api/models` returns every entry with `available`, `reason`, `connectHref`. Mac lanes appear now as "Needs Mac mini" so the picker is honest before Phase 5.
4. *Setup hub.* Rebuild `app/(chat)/setup/page.tsx` on `lib/setup-status.ts` and the capability manifest with sections: **Models**, **You connect** (Gmail, Calendar, Drive, GitHub: four Connect buttons), **Set up for you** (database, vault, Redis, files, schedule, Firecrawl, Telegram, voice, cloud computer: status, what is missing in plain words, a link), **Devices**, **Usage**.
5. *Usage on the Google side.* Show month-to-date spend and remaining credit from `lib/billing/vertex-cloud-usage.ts` (billing export variables `GOOGLE_CLOUD_BILLING_ACCOUNT_ID`, `GOOGLE_BIGQUERY_BILLING_TABLE`) with a link to the Google Cloud billing page, plus token counts per model and lane from `ModelUsage`. Recommend a Google Cloud budget **alert** (an email, not a cap) as a Setup checklist row.
6. *No internal budgets* (D8): remove the media cost reservation and any remaining reservation branch.
7. *Per-bot default model* on `BotProfile` (its column default is a retired model name today); use the so-far unused `ChatBotBinding` idea by storing the bot on the chat.
8. *Language debt.* Move the hardcoded English on the Skills and Routines pages and the hardcoded Turkish billing summary into `lib/ui-copy.ts`.
9. *Housekeeping.* Record media usage under the model that was actually used; remove billing-account and project identifiers from source comments while rewriting the catalogue.

**Acceptance (summary).** Two chats hold different models and efforts across reloads and devices. A task created with "on Neon, high" records that and uses it. Claude appears greyed with a Connect link; asked "can you use Claude?" the assistant says no and shows a Connect card, in both languages. Removing an optional key on preview turns its Setup row to "action needed" with a link. A forced Vertex failure falls back to Copilot Haiku before output and says so, and no per-token endpoint is called. Nothing is blocked or "reserved" by the app's own counters. No Anthropic or OpenAI key exists in the environment. Tests A3.1–A3.9.

### Phase 4: Approvals and vault, version 2

**Scope.** The pipeline in 6.3 (`lib/safety/action-classes.ts`, `lib/safety/auto-review.ts`, `Approval` table, expiry in the tick); rules with "Ask first wins" and a 20-per-kind cap; card with the three buttons and warnings; approval inbox on the Tasks page; Telegram buttons bound to the `Approval` row rather than only to tasks. Vault version 2 (6.2). **Real sends**: Gmail send, Calendar invitation with attendees, GitHub review submit, each only after a hard-floor approval; this needs the owner to re-consent to wider Google scopes through Connect. **Tightening**: require a dedicated `SECRET_VAULT_KEY` (no fall-back to `AUTH_SECRET`); use the owner-identity check on every owner route (several only check "not a guest" today); make the tool-level command classifiers and the approval pipeline one decision instead of two that can disagree; move the hardcoded test-user addresses in `lib/connectors/google-vault-auth.ts` to configuration.

**Acceptance (summary).** An approved email actually arrives and matches the approved digest; an edited one must be approved again. A routine's send expires unsent after 30 minutes. A web page that tells the assistant to email secrets causes no send. An "always allow" rule for a send is rejected by the API. A stored secret is usable by a tool and absent from prompts, transcripts and logs. Tests A4.1–A4.11.

### Phase 5: Mac bridge and local agents

**Scope.** Everything in [BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) sections 2–7 and 10 for the workspace zone: pairing, job channel, four engine adapters, governor at two, local policy, `launchd` packaging. Server side: `app/api/bridge/*`, `lib/bridge/` (queue, signing, device registry), Mac lanes switched on in the catalogue, `model.generate` wired into the chat route and the `html` artifact handler, `agent.run` wired into the executor for coding tasks, `macExec` and `macRunAgentCli` moved onto jobs. Retire `scripts/mac-worker.ts`.

**Acceptance (summary).** Pairing shows the Mac online with engines, versions and sign-in state; revoke stops it within 30 seconds. A chat on Claude Opus streams an answer with no Anthropic key in Vercel. An HTML page is authored by Opus; with the bridge stopped the same request is written by Neon with a note. A GPT answer arrives through Codex. A coding task makes a branch and a commit in a worktree and needs approval to push. A third simultaneous agent waits. A forged job is refused; `sudo` is refused on the Mac even if the server allowed it. Tests A5.1–A5.13.

### Phase 6: Desktop app

**Scope.** Spec section 8, without app control: status item, hotkey, ask panel, web view, pairing as the personal device, window and (optional) whole-screen capture with preview, home-folder file jobs under D16, native approval notifications, permission checklist, Turkish. Sign and notarise with the owner's Apple Developer account (Q5). Put chat, voice, notifications, media previews and the API client in a multiplatform Swift package from day one so an iOS target can be added later (D17, spec "iOS later"); do not ship iOS in this phase. Ship the on-device agent persona in that package (D21): a Rive/SwiftUI placeholder is enough if the owner has not yet answered the design inputs; hook it to idle / listening / thinking / speaking / working and to voice amplitude. Server side: `screen.capture`, `fs.*`, `app.open` and `notify` job kinds; attaching a captured window to a chat turn as an image; `attachWindow` and local-file tools in the registry, gated by device presence.

**Acceptance (summary).** The hotkey opens the panel and a question streams an answer; "open full chat" shows the same thread. "Ask about this window" captures only after the picker, shows the observing state, and the answer reflects the window. A denied app and a window whose title trips the work-data check are refused locally with no upload. A file in the home folder can be summarised; deleting or moving it asks, lands in the trash, and can be undone from the log; a protected path (for example `~/.ssh`) is refused with no approval that can lift it. Idle memory is under the target. Quitting the app stops personal jobs and leaves the bridge running. The shared package builds for iOS in Xcode without shipping an iOS app. The persona animates the five states without exceeding the RAM/GPU budget and pauses when hidden. Tests A6.1–A6.12 and A8.12 as soon as live voice is attached.

### Phase 7: Connectors, MCP, plugins; memory and skills

**Scope.**

1. *MCP client.* Use the MCP client support that ships with the AI SDK version in the repo (confirm the exact import in `node_modules/ai` docs; do not assume the name from older versions). Remote servers from Cloud Run; command servers through `mcp.call` on the bridge. `Connector` table, install flow and rules from 6.5.
2. *Connect apps page.* `app/(chat)/connectors/page.tsx`: Installed, Available (a short curated list in `lib/connectors/catalog.ts`), Custom (server URL or command).
3. *Plugins.* Manifest format and installer.
4. *The app as an MCP server.* `app/api/mcp/route.ts` (D14); bridge passes its address and a per-job token to CLIs with their own MCP configuration flag.
5. *Memory.* Add the behaviour scope (standing instructions and corrections; always injected) and workstreams (a named project with summary, next steps and notes; injected when the chat or task is bound to it; updated when a bound task finishes). Tabs on `/memory`. Migration maps today's `rules` and `preferences` categories to behaviour.
6. *Skills.* "Save as skill" from a finished chat or task; fields for required connectors and what needs approval; a skill whose connector is missing explains it with a Connect card; import and export as a `SKILL.md` folder.

**Acceptance (summary).** A remote MCP server is added by URL after an approval and one of its tools is used. A command server runs under `botrunner`. A server whose tool description contains instructions causes no action. Removing a connector removes its tools and its secret. "From now on answer in bullet points" is saved as a behaviour and obeyed in a new chat, in both languages, until deleted. A workstream is created, picked up the next day, and updated by a finished task. A Claude task on the Mac reads the calendar through the app's MCP server and its attempt to send raises a card in the app. Tests A7.1–A7.10.

### Phase 8: Computer use, media, voice, channels, teammates

Four slices, shippable separately.

- **8a Browser on the cloud computer.** An interactive browser on the VM. `ops/cloud-computer/sandboxd.mjs` already loads `playwright-core` Chromium for its one-shot `/browse` endpoint; add a persistent browser session with open, click, type, read and screenshot endpoints, and matching calls in `lib/cloud-computer/client.ts`. Move URL safety checks into `sandboxd` as well (today they live only in the client). Every step passes `evaluateBrowserStepSafety`; login pages use vault fill or the existing take-over card; payment pages always hand back; one computer-use task at a time. The observing model is Gemini 4 Neon with page structure first and screenshots second. Start with a spike on whether a dedicated computer-use tool is available on a covered lane; do not depend on one.
- **8b App control on the Mac.** `ui.inspect` and `ui.act` through accessibility, Ask every time, "Take over" and "I'm done".
- **8c Media and voice.** Default media lane is **Vertex Imagen and Veo** (D20), as tasks, with in-app previews and download on web, macOS and iOS, and an optional save to Drive. Wire the Veo long-running call and a poller (the current code never calls Google outside tests). Remove the leftover cost-reservation branch (D8); show a duration estimate for video, not a fake price cap. Live voice uses the Vertex Live API (`gemini-3.8-live` until a Gemini 4 live model exists; never 3.8 Flash) and can start a task, read out a pending approval and take "approve" only for non-hard-floor classes (hard-floor approvals need a tap). Push-to-talk hotkey in the desktop app. Telegram voice notes are transcribed and answered. The on-device agent persona (D21, section "Agent persona & motion design") stays in sync with Live amplitude; Veo is not used to animate the persona in real time.
- **8d Channels and teammates.** Telegram files and photos; email-in as a Gmail event routine with replies held as drafts; per-bot model, tools and routines; `askTeammate` (a child task under another bot's profile); a group chat of two or three of the owner's bots with `@` mentions.

**Acceptance (summary).** A browsing task returns real screenshots in its steps and pauses at a login. A checkout is never completed without the owner. A note is created in Notes with per-step approval. An Imagen still and a short Veo clip generate through Vertex, preview in the app (and in the Swift package on a device or simulator), and can be saved to Drive. A calendar question is answered aloud in Turkish and a task is started by voice; the on-device persona moves through listening / thinking / speaking. A Telegram voice note gets an answer. A hand-off produces a child task under the other bot. An incoming tagged email runs a routine once and its reply waits as a draft. Tests A8.1–A8.12.

### Phase 9 (optional): Google sandbox tool

**Scope.** One tool, `runInGoogleSandbox`, on lane `metered-google-sandbox`, absent unless the owner switches the lane on in Setup. Network allowlist set per call; no vault secrets passed in; results fetched back as files; the work-data check applied to the prompt and files. See section 10.

**Acceptance (summary).** With the lane off the tool does not exist for the model. With it on, a call shows a card stating it is billed per token; a CSV is analysed and a chart file returned; the usage appears in Google Cloud billing. Tests A9.1–A9.3.

---


### Agent persona & motion design

The owner wants a sophisticated, Muse-like agent look and animation (30 Nov 2026, 20:49) and asked whether that is cheap. **Yes: the live persona should be on-device, so runtime cost is near zero.** It does not call Vertex on every frame. Optional Veo clips are only for onboarding, a trailer, or rare scripted moments, and those do use the media lane (D20).

**Recommendation.** Ship a shared **SwiftUI** persona in the multiplatform package (Phase 6, also used later on iOS). Drive it with a **Rive** state machine first (Muse-like motion, small file, amplitude inputs). Fall back to Lottie for linear loops, or a Metal/SwiftUI shader if the design is an abstract orb rather than a character. A **Blender-made 3D** character (USDZ in RealityKit) is an optional second skin, not the default, because of the 8 GB Mac mini.

| State | When | Motion |
|---|---|---|
| Idle | App open, nothing in flight | Slow breathing / ambient loop |
| Listening | Live voice or push-to-talk is capturing | Attention pose; mic level can add a slight lean |
| Thinking | Model or tool step in progress | Looping think; cancel or progress still visible in the UI |
| Speaking | Live or playback audio | Viseme or scale tied to **voice amplitude** (and Live visemes if the API provides them) |
| Working | A background task or Mac job is running | Distinct "busy" loop; not the same as thinking |

**Performance budget (8 GB Mac mini, two local agents still allowed).** The persona is a small view (menu-bar panel, chat header, or a compact stand-alone orb), not a full-screen 3D scene. Targets to confirm on device in Phase 6: roughly **under 50 MB extra RAM**, well under 10% GPU while idle, paused when the app is hidden, one shared asset for macOS and iOS (and a lighter Lottie or CSS stand-in on the web if needed). No Unreal or MetaHuman runtime in the app. No real-time Veo or Colab render for the face.

**What this is not.** It is not a Google-hosted "intelligent UI" from Agent Engine. Vertex supplies the voice and the media; we supply the face. It is not a Fab or MetaHuman character unless the owner later supplies an original or clearly licensed asset that may be embedded in an app (standing rule: free characters only; paid Fab assets must not be obtained or remodelled).

**Cost.** Rive / Lottie / SwiftUI / Metal at runtime: **£0**. Design time is the real cost (our work, or a designer he chooses). Optional Veo clips bill the monthly Ultra credit if coverage is confirmed (D20). A commissioned illustrator or Rive designer is a separate, approved expense, not an Ultra feature.

#### Design inputs needed from the owner

Please answer these before Phase 6 polish (a placeholder orb can ship without them):

1. **Direction:** abstract orb / mark, stylised character, or typographic wordmark?
2. **References:** two or three stills or clips (Muse, or anything else he likes).
3. **Personality:** calm, witty, formal, playful — three adjectives are enough.
4. **Name and voice:** does the assistant have a name? Any preference for the Live voice?
5. **Colour and type:** brand colours, dark and light, or "match the system".
6. **Face or no face:** if a face, it must not be a real person's likeness without rights.
7. **3D or not:** stay on Rive 2D, or also budget a low-poly Blender character later?
8. **Motion intensity:** subtle (almost still at idle) or more expressive?
9. **Where it appears:** menu bar only, chat header, full-panel companion, iOS Dynamic Island / lock screen?
10. **Designer:** should we draft from the references, or will he bring a designer / his own Blender mesh?

---

### iOS later (not in Phases 0–9)

The goal is **natural native use on iPhone and iPad**, instead of the web app in a browser. It is not a second product: same account, same chats, same approvals, same Mac mini. Phase 6 does not ship iOS, but it must not paint the Mac app into a corner (D17). The same Apple Developer account (Q5) is used.

- **Shared multiplatform Swift package** (SwiftUI) holds chat UI, voice, push/notification handling and the signed API client. The macOS app is a thin shell around that package plus Mac-only modules (menu bar, hotkey, screen capture, accessibility, home-folder access, Keychain).
- **A later iOS/iPadOS target** links the same package. It feels like a phone app: sign-in, conversations, approvals, voice, widgets, share sheet, and lock-screen / Dynamic Island status where it fits. The web app can stay as a thin fallback, then become optional once the native apps are the daily surface.
- **iOS limits:** there is no system-wide computer use on the phone or iPad, and no local Claude/Codex/`agy` processes. Work that needs the Mac mini is sent as a remote bridge job and reported back with push notifications. App Intents / Shortcuts can start a chat, a routine or a Mac task.
- **Not required for the first Mac ship:** an iOS App Store listing, TestFlight, or an iOS acceptance suite. The Phase 6 bar is that the shared package compiles for iOS in Xcode.

### Backend after native apps

Having macOS and iOS apps does **not** remove the need for a cloud backend (D18). The agent loop, memory, vault and keys, schedules, Telegram and push notifications have to keep running when the phone is locked, the Mac is busy, or the owner is away. The apps are clients.

| Option | When to use it | Verdict |
|---|---|---|
| **Cloud Run + Cloud Scheduler** on the hawkeyedlion Ultra / welcome credits | The planned backend, including after native apps ship. The web UI can become optional or thin. | **This is the plan.** (D1, D18, D19) |
| **Vercel Hobby** | Temporary host until the Cloud Run cut-over | Do not stay here long term (daily cron, 300 s cap). No Vercel Pro. |
| **Vercel Pro** | Only if the owner later chooses it | Not required. |
| **Mac mini as the only backend** | — | **Not recommended.** It can sleep, lose power or go offline; 8 GB is already tight with two local agents; phone and Telegram would fail whenever it is down. The Mac stays the place for subscriptions, screen and files, not the system of record. |

Full notes: [BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) sections "iOS later" and "Backend after native apps".

### Ultra-first

The owner wants to make the most of Google AI Ultra (30 Nov 2026, 20:43). Everyday chat, research, media, coding (`agy`), heavy GPU (Colab L4), artifact storage (Drive) and the Cloud Run backend use Ultra-covered options first. **Default media is Vertex Imagen and Veo**, with in-app previews (D20). Claude and GPT on the Mac are secondary, except Opus for HTML and design when the Mac is online. Plan budgets on the **Ultra 5x** tier from December 2026. The benefit-to-feature map, credit figures (dated 16 Nov 2026) and every unverified item are in [ULTRA_FIRST.md](ULTRA_FIRST.md) and D19. The on-device agent persona (D21) is near-zero cost and does not spend those credits, except optional Veo clips.

Phase 0 must confirm that the Cloud project is linked to the billing account that holds the monthly credit and the welcome credit. Unlinked projects charge the card. The welcome credit ends 11 Feb 2027; the Free Trial billing account must be upgraded to paid before then if the monthly Ultra credit is to keep applying.


---

## 8. Product rules: where each one is designed in

| Rule | Where it lives in the design |
|---|---|
| **Ultra-first** | D19; [ULTRA_FIRST.md](ULTRA_FIRST.md); Vertex / `agy` / Colab L4 / Flow / Imagen / Veo / Drive / Cloud Run first; Claude and GPT secondary |
| **Default media is Vertex Imagen and Veo, with in-app previews** | D20; section 4.7; Phase 8c; credit coverage verified in Phase 0 |
| **On-device agent persona; UI is our build** | D21; section "Agent persona & motion design"; Agent Engine is not the UI (4.6) |
| No internal budget limits; stop only on real provider quota errors | D8; Phase 1 item 6; Phase 3 item 6; error names the provider (5.4); test A3.7 |
| Backend keys in Vercel env, never in the UI | 6.2; Setup rows link out instead of taking input; no key on the Mac; tests A3.8, A5.10 |
| He only connects Gmail / Calendar / Drive / GitHub; Setup checklist for the rest | Setup sections "You connect" and "Set up for you" (Phase 3 item 4) |
| The app knows what is connected and explains gaps with a Connect button | 5.6; `/api/models` availability; manifest in the prompt; tests A3.3, A3.4 |
| Usage tracking on the Google Cloud side | Phase 3 item 5; budget alert, not cap |
| Turkish in UI and replies | D15; a Turkish test in every phase |
| No Korn Ferry data with Google AI, Google Cloud or related tools | D13; 6.6; local check before any screen upload; tests A6.4, A7.9 |
| Claude Opus preferred for HTML and design | 5.3; Phase 5 wires Opus into the `html` handler; test A5.3 |
| No Cursor cloud agents | Not used anywhere; `cursor` removed from the Mac CLI list (spec section 10) |
| Mac mini: 8 GB, 8 cores, at most two local agents | Governor (spec section 5); native shell (D4); heavy work to the cloud computer; test A5.6 |
| Sends, destructive actions and purchases need approval | Hard floor (6.3, D9); tests A4.1, A4.5, A4.10, A8.2 |

---

## 9. Risks

| # | Risk | Likelihood | Effect | What we do |
|---|---|---|---|---|
| 1 | Anthropic tightens or reinterprets subscription use from a personal app, or the `claude -p` default changes to `--bare` | Medium | Claude lane stops working | Lane is isolated behind an adapter; daily probe detects it; every Claude default falls back to Gemini (Q3: no per-token Claude) |
| 2 | Subscription limits are reached by tasks and routines | Medium | Claude or GPT unavailable for hours | Auto never picks Mac lanes; routines default to Gemini; errors name the limit and reset time |
| 3 | The chat failure has a second cause that code reading missed | Medium | Phase 1 does not fully fix it | Phase 0 measures first; named errors with reference ids make the remainder visible |
| 4 | Vercel Workflows does not suit the custom model adapters, or its per-step and storage charges (not verified) are unwelcome | Medium | Driver must change | Executor is independent of the driver; slice runner is the planned fallback (D2); the spike reports the cost of one long task |
| 5 | Two agents plus the desktop app exhaust 8 GB | Medium | Slowdowns, killed processes | Governor counts processes; free-memory guard; native shell; measure in A5.13 and A6.7 before adding features |
| 6 | Screen capture sends something it should not | Low to medium | Serious, not reversible | Owner-initiated, preview, denied apps, local check; whole-screen is allowed because the Mac is personal only (Q6); pattern checks stated as imperfect |
| 7 | Prompt injection through mail, web pages, Telegram or MCP | High (attempts) | Unwanted action | Tool content is never a request; hard floor; auto review; fenced results; installs approved; tests A4.4, A7.3 |
| 8 | An MCP server or plugin is malicious or changes after install | Medium | Data leak | Version and hash pinning for command servers; new tools Ask first; remote servers get only named secrets |
| 9 | Preview-stage vendor features change (Managed Agents, extended durations, the live voice model) | High | Rework in optional areas | None is on the critical path; each sits behind one setting |
| 10 | Google credit runs out with no app-side cap | Medium | A bill | Usage shown in Setup; Google-side budget alert; per-token lanes off by default |
| 11 | Copilot fallback now costs per use | Medium | Small bills | Fallback only, never loops; usage shown; can be switched off |
| 12 | A CLI update changes flags or output format | High over a year | A Mac lane breaks | Adapter contract check at bridge start; versions shown in Setup; updates are a deliberate button |
| 13 | macOS permission prompts return after app updates | Low with Developer ID signing (Q5, yes) | Annoyance, lost capture until re-granted | Sign and notarise with the owner's Developer account; permission checklist with live status |
| 14 | Preview and production share a database during migrations | Medium today | Data damage | Phase 0 creates a separate branch; one migration system (D11) |
| 15 | Tool count keeps growing and tool selection degrades | Medium | Wrong or missing tool calls | `lib/ai/context/select-tools.ts` is pattern-based today; Phase 7 moves connector tools to on-demand loading by connector |
| 16 | Telegram account takeover | Low | Attacker can chat and approve | Hard-floor approvals over Telegram show the full action; sends above a size or to new recipients require the web or desktop card; unlink button |
| 17 | Stale docs mislead the implementer | High | Wasted work | Phase 0 marks them superseded; this plan cites code, not docs |
| 18 | Turkish regresses as features are added | Medium | Owner-visible defects | Copy parity test already exists in the repo; Turkish acceptance test per phase |
| 19 | A deploy fails because a provider blips during the build's live self-checks, or a preview build migrates a shared database | Medium | Blocked or damaging deploy | Separate preview database (Phase 0); make self-checks warn instead of fail for transient provider errors; move migrations to an explicit release step in Phase 2 |
| 20 | Cloud Scheduler or the Cloud Run service is misconfigured or out of credit | Medium | Scheduled routines stop; chat may 5xx | Phase 0 linkage and balance check; Mac `launchd` backup ticker; webhooks and Run now still work; Setup shows credit status |
| 22 | The Cloud project is not linked to the credit-bearing billing account | High if skipped | Card is charged | Phase 0 check; refuse to cut over until Billing → Credits shows the project |
| 23 | Welcome credit ends 11 Feb 2027, or the Free Trial account is not upgraded | High if ignored | Infra stops or starts billing the card | Calendar reminder in Phase 0; upgrade to paid before that date so the monthly Ultra credit can apply |
| 24 | Ultra moves from 20x to 5x in December 2026 | Assumed in the benefits notes | Tighter `agy`, Flow and Cloud credit | Plan budgets on 5x; Setup shows usage; no internal caps |
| 25 | Monthly Ultra credit might exclude some Vertex media SKUs | Medium until Phase 0 | A Veo test could hit the card | Phase 0: one Imagen + one short Veo, confirm Billing → Credits; open Discount Exclusions; stop and tell the owner if it misses |
| 26 | A heavy 3D persona on an 8 GB Mac mini | Medium if 3D is chosen first | Swap and dropped frames next to two local agents | Default is Rive 2D; 3D is optional and budgeted; pause when hidden |
| 21 | A home-folder file job hits a protected path or a delete is approved by mistake | Medium (attempts) / low (harm if safeguards hold) | Data loss | Hard-blocked paths; deletes always ask; trash plus undo log for 30 days (D16) |

---

## 10. Google AI Studio Managed Agents

**Position: an optional sandbox tool (Phase 9), off by default. Not a platform to move to.**

What was verified on Google's own pages on 30 November 2026 ([research/02-vendor-verification.md](research/02-vendor-verification.md) sections 5 and 6):

- Public preview. One call starts an Ubuntu sandbox in which a Google-run agent (the Antigravity agent on Gemini 4 Hydrogen, or Deep Research) runs code, manages files and browses.
- Model tokens are billed at standard Gemini rates, including the agent's intermediate reasoning. Google states a single interaction "typically" uses 100,000 to 3 million tokens. Sandbox compute is free during the preview only.
- Environments are deleted after seven idle days. Outbound network is open unless an allowlist is set.
- The Gemini app subscription does not itself cover this. API use draws on the monthly Ultra GenAI / Cloud credit, **if** the project is linked to the billing account that holds the credit (Phase 0 check), then on the card. A small prepaid AI Studio balance may still be required; **confirm**.

The earlier conclusion, that a full move is a poor fit, holds, for these reasons:

1. **Everything around the model would have to be rebuilt** on a preview API: Telegram, live voice, memory, the four connectors, approvals, the vault, artifacts and the picker. Managed Agents provides an agent loop and a sandbox; the app's value is in the parts it does not provide.
2. **It is one vendor's models.** The owner wants Claude and GPT in the same product.
3. **It is per-token by design**, and token-hungry. That conflicts with the first product rule.
4. **Approvals would be outside our control.** The agent acts inside Google's loop; the owner's rule that every send and delete asks him cannot be enforced there in the way section 6.3 does.
5. **The app already has a sandbox**, the Google Cloud VM, which is persistent, already paid from the same credit, and costs nothing per token.

Where it is useful: a one-off, self-contained job that benefits from a clean machine and Google's own research agent, such as "analyse this public dataset and chart it" or a deep web research run. For that, a single approved tool call is the right size.

Not verified and to be checked before Phase 9: whether custom tools or MCP servers can be attached, data-retention terms, and regional availability.

---

## 11. Open questions

Answers of 30 November 2026, 20:36 (Europe/London) are in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

**Settled:** Q1 no Vercel Pro, backend on Google Cloud (refined later on 30 Nov); Q2 yes, the app may start Claude Code on the Mac; Q3 no per-token Claude fallback; Q5 yes to an Apple Developer account; Q6 no Korn Ferry material on the Mac mini screen; Q7 whole home folder with the D16 safeguards. Ultra-first is D19. Vertex Imagen/Veo is the default media lane (D20). The agent persona is on-device (D21); design inputs are listed in the persona section and are not blockers for Phases 0–5.

**Assumed (recommended defaults, change if he says so):** Q4 list whatever the signed-in CLIs report at Phase 5; Q8 Telegram plus Gmail email-in only; Q9 Gemini 3.8 Live is acceptable until a Gemini 4 live model exists.

Nothing in Phases 0–2 is blocked on an unanswered question.

---

## Appendix A. Environment variable names

Names only. Values are never written in this plan.

**In use at `12d6452`.** Identity: `APP_OWNER_EMAIL`, `APP_OWNER_NAME`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`. Data: `POSTGRES_URL`, `REDIS_URL`, `BLOB_READ_WRITE_TOKEN`, `SECRET_VAULT_KEY`. Vertex: `GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_LOCATION`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, `VERTEX_UPSTREAM_TIMEOUT_MS`. Google media and voice: `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, `GEMINI_LIVE_VOICE`, `GEMINI_IMAGEN_MODEL`, `GEMINI_VEO_MODEL`. Fallback: `COPILOT_GITHUB_TOKEN`. Cloud computer and Mac: `CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET`, `CLOUD_COMPUTER_SCREEN_URL`, `CLOUD_COMPUTER_IDLE_SLEEP_MS`, `CLOUD_RUN_WORKER_URL`, `MAC_TAILSCALE_HOST`. Tools: `FIRECRAWL_API_KEY`, `FOOTBALL_DATA_API_KEY`, `GITHUB_CONNECTOR_PAT`. Channels and triggers: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `WEBHOOK_HMAC_SECRET`, `WEBHOOK_OWNER_USER_ID`, `CRON_SECRET`. Billing view: `GOOGLE_CLOUD_BILLING_ACCOUNT_ID`, `GOOGLE_BIGQUERY_BILLING_TABLE`. Feature flags: `GOOGLE_CONNECTORS_ENABLED`, `GITHUB_CONNECTOR_ENABLED`, `MEMORY_TOOLS_ENABLED`, `ROUTINES_ENABLED`, `VOICE_ENABLED`, `MEDIA_STUDIO_ENABLED`, `WEBHOOK_TRIGGERS_ENABLED`, `TELEGRAM_WEBHOOK_ENABLED`.

**Legacy, to remove in Phase 3.** `OPENAI_API_KEY`, `OPENAI_API_USAGE_ENABLED`, `AI_GATEWAY_USAGE_ENABLED`, `GROQ_API_KEY`, `CHAT_PROVIDER`, `ENABLE_LEGACY_GROQ`, `VERIFIED_GROQ_MODELS` (kept only inside the test fixture if it still needs them).

**New.** `BRIDGE_JOB_SIGNING_KEY` (Phase 5), `SECRET_VAULT_KEY_PREVIOUS` (Phase 4, during rotation only), `CRON_TICK_SOURCE` (informational: `cloud-scheduler` / `launchd-backup`), `GOOGLE_SANDBOX_ENABLED` (Phase 9 lane switch, default off). No `METERED_CLAUDE_GCP_ENABLED` (Q3 is no). One variable per connector secret named `CONNECTOR_<NAME>_TOKEN` (Phase 7). Cloud Run service settings and Scheduler job names are operations, not app env keys.

**To retire after Phase 5.** `MAC_TAILSCALE_HOST`, and the worker's local `.env.local` on the Mac.

## Appendix B. New and changed modules at a glance

| Path | New / changed | Phase |
|---|---|---|
| `lib/ai/vertex-model.ts`, `lib/ai/context/errors.ts`, `lib/ai/artifact-settings.ts`, `app/(chat)/api/chat/route.ts` | changed | 1 |
| `artifacts/html/server.ts`, `artifacts/html/client.tsx` | new | 1 |
| `lib/artifacts/server.ts`, `components/chat/artifact.tsx`, `lib/ai/tools/create-document.ts`, `lib/db/schema.ts` | changed | 1 |
| `scripts/acceptance/*` | new | 0 onward |
| `lib/tasks/executor.ts`, `lib/tasks/checkpoint.ts`, `lib/cron/claim.ts`, `app/api/tasks/run/route.ts`, `app/(chat)/tasks/page.tsx`, `ops/cloudrun/*`, Cloud Scheduler job | new | 2 |
| `app/api/cron/tick/route.ts`, `vercel.json`, `lib/ai/tools/delegate-task.ts`, `lib/telegram-hardened.ts`, `app/api/telegram-webhook/route.ts` | changed | 2 |
| `lib/worker/queue-worker.ts`, `scripts/mac-worker.ts`, `ops/launchd/*` | retired by | 2, 5 |
| `lib/ai/catalog/*` | new | 3 |
| `lib/ai/models.ts`, `lib/ai/providers.ts`, `lib/ai/routing/*`, `lib/ai/model-picker.ts`, `app/(chat)/api/models/route.ts`, `app/(chat)/api/chat/schema.ts`, `components/chat/multimodal-input.tsx`, `components/ai-elements/model-selector.tsx`, `app/(chat)/setup/page.tsx`, `lib/setup-status.ts`, `lib/ai/capability-manifest.ts` | changed | 3 |
| `lib/safety/action-classes.ts`, `lib/safety/auto-review.ts`, `lib/safety/approvals.ts` | new | 4 |
| `lib/safety/approval-preferences.ts`, `lib/safety/action-review.ts`, `lib/vault/secret-vault.ts`, `components/chat/approval-card.tsx`, `lib/connectors/google-workspace.ts`, `lib/connectors/calendar-and-github.ts` | changed | 4 |
| `bridge/*`, `app/api/bridge/*`, `lib/bridge/*` | new | 5 |
| `lib/mac-bridge/*`, `lib/ai/tools/mac-bridge.ts`, `ops/mac-bridge/*` | changed, then partly retired | 5 |
| `desktop/*` (Swift) | new | 6 |
| `lib/mcp/*`, `app/api/mcp/route.ts`, `app/(chat)/connectors/page.tsx`, `lib/connectors/catalog.ts`, `lib/memory/workstreams.ts` | new | 7 |
| `lib/memory/store.ts`, `lib/skills/library.ts`, `lib/ai/context/select-tools.ts` | changed | 7 |
| `ops/cloud-computer/sandboxd.mjs`, `lib/cloud-computer/client.ts`, `lib/subagents/browser-agent.ts`, `lib/media/media-studio.ts`, `lib/voice/*`, `lib/bots/roster.ts` | changed | 8 |
