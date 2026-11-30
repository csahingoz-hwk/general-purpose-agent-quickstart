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
[STATUS.md](STATUS.md)

---

## 1. The plan in one page

### What we found

The repo is further along on the surface than underneath. Chat, voice, memory, Google and GitHub connectors, the vault, approval cards and a cloud computer are real. But three things the target depends on are scaffolding:

1. **Background work does not execute.** A delegated task is marked "succeeded" with a canned sentence; no model is called and no tool runs. The schedule endpoint returns 503 by design, so routines only run when the owner presses Run now, and then as a single short answer without tools.
2. **Long replies are cut off by the app itself.** Each Gemini call is aborted 35 seconds (Hydrogen) or 55 seconds (Neon) after it starts, even while it is still streaming. This is the most likely cause of "Couldn't finish this reply", and it is why full HTML pages fail.
3. **Only two models can be chosen**, the choice is one browser cookie rather than per chat, and Claude and GPT are not reachable at all.

### What we will build

- **Vercel stays the home.** Web app, API, database, vault, approvals, channels and schedules stay where they are.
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
│ Vercel                           │◄────────────┤                                │
│  Next.js app + API               │  outbound   │ assistant-bridge  (botrunner)  │
│  chat route  ── Vertex (Gemini)  │  HTTPS      │ claude · codex · agy · opencode│
│  task executor (durable)         │◄────────────┤  shell · files · local MCP     │
│  schedule tick · webhooks        │             └────────────────────────────────┘
│  approvals · vault · catalog     │
│  Postgres · Redis · private files│──► Google Cloud VM ("cloud computer"): shell, browser
└──────────────────────────────────┘──► Gmail · Calendar · Drive · GitHub · MCP servers
```

### Phases

Each phase ships on its own and has end-to-end tests that use real providers. Sizes are rough, for one implementer working with coding agents.

| # | Phase | Outcome the owner can see | Size | Needs |
|---|---|---|---|---|
| 0 | Preflight | Baseline failure numbers, safe preview database, test harness, answers to Q1 and Q2 | 2–3 days | — |
| 1 | **Chat that finishes, real HTML pages** | Long answers complete; errors say what went wrong; HTML artifact with preview and download | 1–1.5 weeks | 0 |
| 2 | **Real background work** | Tasks and routines actually run in the cloud; Telegram answers; results land in chat | 2–3 weeks | 1 |
| 3 | **Model picker and Setup hub** | Per-chat and per-task model and effort; Setup explains everything missing with a Connect button; usage from Google Cloud | 1.5–2 weeks | 1 |
| 4 | **Approvals and vault, version 2** | Auto review, rules, one approval inbox; real sends after approval; secrets never reach the model | 2 weeks | 2 |
| 5 | **Mac bridge and local agents** | Claude Opus, GPT and `agy` selectable; Opus writes HTML; coding tasks on the Mac | 2–3 weeks | 3, 4 |
| 6 | **Desktop app** | Menu-bar launcher, hotkey, "ask about this window", local files | 3 weeks | 5 |
| 7 | **Connectors, MCP, plugins; memory and skills** | Install connectors with approval; behaviour and workstream memory; save a task as a skill | 3 weeks | 4 (5 for local MCP) |
| 8 | **Computer use, media, voice, channels, teammates** | Real browser on the cloud computer, app control on the Mac, video, voice-started tasks, bot hand-offs | 4+ weeks, four independent slices | 2, 4, 6 |
| 9 | Optional: Google sandbox tool | A switchable, per-token "run this in Google's sandbox" tool | 3 days | 4 |

Phases 2 and 3 can run in parallel. Phase 7's remote-connector half can start before Phase 5.

### Three decisions to know about

1. **Claude and GPT only work while the Mac mini is online.** That is the price of subscription-first. The app says so in the picker and falls back to Gemini with a visible note. ([DECISIONS.md](DECISIONS.md) D7)
2. **Desktop app is native Swift**, with the web app inside it. Not Tauri, not Electron. (D4)
3. **Google AI Studio Managed Agents is an optional tool, not a move.** (D12, section 10)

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
| Web app and API | Vercel | UI, chat turns, tool execution, approvals, Setup, webhooks | Exists |
| Database | Postgres (Neon) | Chats, documents, tasks, routines, memory, vault, devices, approvals, usage | Exists, extended |
| Stream and nonce cache | Redis | Resumable streams, rate counters, replay protection | Exists |
| Private files | Vercel Blob + encrypted store | Uploads, artifacts, screenshots, generated media | Exists |
| **Task executor** | Vercel (Workflows driver) | Run tasks, subagents and routine runs as checkpointed step loops | **New** |
| **Schedule tick** | Vercel Cron → `/api/cron/tick` | Claim due routines, poll event triggers, expire approvals, expire bridge jobs | Route exists, disabled |
| Cloud computer | Google Cloud VM + Cloud Run relay | Sandbox for shell, files and (Phase 8) a real browser | Exists |
| **Bridge daemon** | Mac mini, user `botrunner` | Agent CLIs, shell, workspace files, command-type MCP servers | **New** (replaces the SSH path and `mac-worker`) |
| **Desktop app** | Mac mini, owner's session | Launcher, screen, app control, granted folders, native approvals | **New** |
| Model providers | Google Vertex (cloud), local CLIs (Mac), Copilot (fallback) | Inference | Vertex and Copilot exist |

### 4.2 How they talk

- **Browser ↔ Vercel**: unchanged. Server-sent event stream for chat, resumable through Redis.
- **Vercel ↔ Vertex**: unchanged. Keyless workload identity (`GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_LOCATION`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, the platform's identity token).
- **Vercel ↔ cloud computer**: unchanged. HMAC-signed calls to the relay (`CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET`).
- **Mac ↔ Vercel**: new. Outbound HTTPS long-poll from each Mac process, each request signed with a per-device key, each job signed by the server. No inbound port. Protocol in [BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) sections 2 and 3.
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

### 4.5 Why this is not a move off Vercel

- **What works is tied to it.** Keyless Vertex access uses Vercel's identity token; resumable streams, the private file route, owner sign-in, the voice endpoints and the connectors all run there, and the deployment is under active use (the last five merged changes are voice and chat fixes).
- **The Mac mini cannot be the server.** 8 GB, one machine, a home connection. The phone and Telegram must work when it is asleep. It is the right place for exactly the things that cannot be anywhere else: his subscriptions, his screen, his files.
- **The gaps are not hosting gaps.** The missing executor, the missing picker and the missing MCP client are application code. Moving hosts would add work and fix none of them.
- **The one real Vercel constraint, request duration, is designed around**: nothing long holds a request open after Phase 2.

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

Initial entries. Model identifiers are the ones in the repo or in the CLIs installed on the Mac mini; the list the owner sees depends on his plans (Q4).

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
| Claude Opus 5.5 (Google Cloud) | `metered-claude-gcp` | Per token | Yes | Hidden until Q3 is yes |

Never listed: Gemini 3.8 Flash or any 3.x text model (existing floor in the code, kept). The live voice model is a separate setting, not a picker entry (Q9).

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
| HTML and visual design artifacts | Claude Opus 5.5 on the Mac | Gemini 4 Neon, with a visible note |
| Research tasks | Gemini 4 Hydrogen, Neon for synthesis | — |
| Coding tasks on the Mac | Gemini 4 Neon through `agy` | GPT-6.2 Sol through `codex` |
| Reviewing or testing code | Claude Sonnet 5.5 on the Mac | GPT-6.1 Terra |
| Auto review of risky actions | Gemini 4 Hydrogen, low effort | Deterministic rules alone |

The coding and review defaults follow the owner's existing engine preferences. All are owner-editable in Setup.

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
| A coding agent reads personal files or the screen | Two zones under two macOS users (D5). The workspace zone cannot reach the owner's home; the policy is enforced on the Mac as well as on the server |
| The screen shows something private or work-related | Capture only on the owner's action; one picked window, not the screen; preview before sending; denied-app list; local text check; visible "observing" state. Whole-screen capture is off unless Q6 allows it |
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

Refused everywhere (D13). The existing checks (`containsRestrictedWorkData`, `assertNoKornFerryDataForGoogle`, the memory block) stay, and the same check is added to screen-capture text, file uploads, MCP results, bridge job payloads and the Google sandbox tool. A hit refuses the action and stores nothing. This is pattern matching and will miss things; the dependable controls are that no work account is ever connected, and Q6.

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

**Scope.** (1) Pull production logs for the last 14 days and count chat failures by code; confirm or refute section 2.3. (2) Record which feature flags are on in production, the Vercel plan, and whether Fluid compute is enabled. (3) Create a separate Neon branch for preview so migrations cannot touch production. This matters more than it looks: `pnpm build` itself runs `lib/db/migrate` and then live self-checks against Redis, Vertex, live voice, the cloud relay and Gmail, so every preview build migrates whatever database it points at. (4) Build `scripts/acceptance/`: lift `resolveAuthCookieHeader` and `runChatTurn` out of `scripts/smoke-prod.ts` (it has no exports today) into a shared module, keep its `SMOKE_BASE_URL` / `SMOKE_COOKIE` convention, and add a runner that sends real chat turns and asserts on the stream and the database. (5) Mark `docs/CURRENT_STATE.md`, `docs/MODEL_ROUTING.md` and `docs/parity/*` as superseded by this plan. (6) Get answers to Q1 and Q2.

**Done when.** A baseline report exists: N prompts, how many failed, with which error codes and durations.

### Phase 1: Chat that finishes, and real HTML pages

**Scope.**

1. *Timeouts.* In `lib/ai/vertex-model.ts` replace the total-time abort with two timers: time to first byte (keep 35 s / 55 s) and idle time between chunks (30 s). Raise `maxDuration` in `app/(chat)/api/chat/route.ts` to 300 (800 if Q1 is Pro) and derive the turn deadline from it instead of the fixed 140 s. These ceilings assume Vercel's Fluid compute is enabled on the project; confirm that in Phase 0.
2. *Named errors.* Extend `lib/ai/context/errors.ts`: `timeout_first_byte`, `timeout_idle`, `deadline`, `provider_unavailable`, `tool_failed` (with the tool's name), `truncated`, `empty_reply`, `bridge_offline` (used later), `unknown`. Each has English and Turkish text, says whether the partial answer was kept, and carries a short reference id that is also logged. Language comes from the UI locale first. The generic sentence remains only for `unknown`.
3. *Continue.* When a reply ends as `truncated`, `deadline` or `timeout_idle` with partial text saved, show **Continue** beside Retry; it resumes from the partial text.
4. *Output allowance.* Set `outputLimit` per model from the provider's real maximum (look it up in the Vertex model metadata; do not guess) and stop clamping at 8,192. Replace the shared artifact cap in `lib/ai/artifact-settings.ts` with a per-kind allowance and the same idle-based timeout.
5. *`html` artifact kind.* Migration adding `html` to `Document.kind`; `artifacts/html/server.ts` (streams the page into the document, not through a tool argument); `artifacts/html/client.tsx` (sandboxed frame: scripts allowed, same-origin denied, no top navigation; preview/code toggle; full screen; download; copy; share); register in `lib/artifacts/server.ts` and `components/chat/artifact.tsx`; add `html` to the `createDocument` tool and the document API. Reuse `sanitizeSandboxedHtmlDocument` and the signed file route for download. `buildHtmlPageOrDashboard` keeps composing dashboards but saves its result as an `html` document so it gets versions.
6. *Loose ends.* Register the image handler that the database enum already promises. Exempt the signed-in owner from the 100-per-hour IP limit in `lib/ratelimit.ts`. Delete the unused `lib/ai/entitlements.ts`. Replace the fixed 272,000-token input ceiling in `lib/ai/routing/model.ts` with the model's declared window. Wrap `resumeExistingStream` in the resume route in error handling and widen its 15-second database fallback.

**Acceptance (summary).** A 30-prompt English and Turkish suite completes with no generic error. A 400-line HTML page is produced, previews, and downloads byte-identical, in both languages, on desktop and iPhone Safari. A 3,000-word answer completes. With the first-byte timeout forced to 2 s on preview, the message shown is the timeout message with a reference id. A hostile page inside the preview frame cannot read the app's cookies or call its API. Tests A1.1–A1.10.

### Phase 2: Real background work

**Scope.**

1. *Executor.* `lib/tasks/executor.ts`: loads a task, builds the same tool set as chat for that owner and bot, runs one model step, appends the step and a checkpoint to `BackgroundTask`, repeats until done, paused for approval, cancelled or failed. Leases (`leaseUntil`) prevent double execution; the existing execution journal prevents repeating a side effect after a resume.
2. *Driver.* Two-day spike: run the executor inside a Vercel Workflow with the repo's custom Vertex adapter. Pass: a 20-minute task with a redeploy in the middle completes without repeating a tool call. If it fails, use `app/api/tasks/run/route.ts` as a slice runner re-invoked by the tick (D2).
3. *Wire the existing entry points.* Register the dispatcher that `lib/ai/tools/delegate-task.ts` already expects; remove both canned "succeeded" paths; a task whose runtime is not available yet (Mac, browser) fails with a clear reason instead of pretending.
4. *Schedule tick.* Enable `/api/cron/tick`: move `claimDueRoutinesAndEnqueue` from `lib/worker/queue-worker.ts` into `lib/cron/claim.ts`, call it and `pollEventTriggeredRoutinesForUser` from the tick, add the cron entry to `vercel.json`. Keep the quiet check-in and back-off logic in `lib/cron/smart-checkin.ts`. Make `app/api/webhooks/[source]/route.ts` match incoming events against the owner's `RoutineTrigger` rows instead of its hardcoded catch-all rule. Move the app-side idle bookkeeping for the cloud computer (`sleepIdleSessions`, today only called by the Mac worker) into the tick; the VM already powers itself off after 20 idle minutes.
5. *Results come back.* A finished task posts a message into its chat (or a "Routines" chat), and notifies on Telegram through `lib/telegram.ts`.
6. *Telegram conversation.* A text message from the linked account becomes a real chat turn in a Telegram thread and the reply is sent back. The message text is still fenced as untrusted for tool purposes.
7. *Tasks page.* `app/(chat)/tasks/page.tsx`: running, waiting on you, done; live steps; cancel; Test button for routines that really runs.
8. *Subagents.* `delegateTask` can create child tasks (`parentTaskId`) of kind research or executor; the parent waits for them and summarises.
9. *Schema.* Fold the raw SQL schema files into Drizzle migrations (D11).

**Acceptance (summary).** A routine set for two minutes ahead runs a real model call and its result appears in Tasks, in chat and on Telegram. A research task of more than five minutes completes with the browser closed. A task containing a send pauses and continues or cancels from a Telegram button. A redeploy mid-task does not repeat a side effect. A replayed webhook does not fire twice. A Turkish Telegram question gets a Turkish answer; an unlinked account gets nothing. No task is ever `succeeded` without a matching `ModelUsage` row. Tests A2.1–A2.10.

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

**Scope.** Spec section 8, without app control: status item, hotkey, ask panel, web view, pairing as the personal device, window capture with preview, granted folders with read/list/write jobs, native approval notifications, permission checklist, Turkish. Server side: `screen.capture`, `fs.*`, `app.open` and `notify` job kinds; attaching a captured window to a chat turn as an image; `attachWindow` and local-file tools in the registry, gated by device presence.

**Acceptance (summary).** The hotkey opens the panel and a question streams an answer; "open full chat" shows the same thread. "Ask about this window" captures only after the picker, shows the observing state, and the answer reflects the window. A denied app and a window whose title trips the work-data check are refused locally with no upload. A file in the granted folder can be summarised; deleting it asks; a path outside is refused. Idle memory is under the target. Quitting the app stops personal jobs and leaves the bridge running. Tests A6.1–A6.10.

### Phase 7: Connectors, MCP, plugins; memory and skills

**Scope.**

1. *MCP client.* Use the MCP client support that ships with the AI SDK version in the repo (confirm the exact import in `node_modules/ai` docs; do not assume the name from older versions). Remote servers from Vercel; command servers through `mcp.call` on the bridge. `Connector` table, install flow and rules from 6.5.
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
- **8c Media and voice.** Image and video generation as tasks with results stored as artifacts. Video needs real work: wire the Veo long-running call and a poller (the current code never calls Google outside tests). Cost reservation already removed; video shows a duration estimate. Live voice can start a task, read out a pending approval and take "approve" only for non-hard-floor classes (hard-floor approvals need a tap). Push-to-talk hotkey in the desktop app. Telegram voice notes are transcribed and answered.
- **8d Channels and teammates.** Telegram files and photos; email-in as a Gmail event routine with replies held as drafts; per-bot model, tools and routines; `askTeammate` (a child task under another bot's profile); a group chat of two or three of the owner's bots with `@` mentions.

**Acceptance (summary).** A browsing task returns real screenshots in its steps and pauses at a login. A checkout is never completed without the owner. A note is created in Notes with per-step approval. A generated video plays. A calendar question is answered aloud in Turkish and a task is started by voice. A Telegram voice note gets an answer. A hand-off produces a child task under the other bot. An incoming tagged email runs a routine once and its reply waits as a draft. Tests A8.1–A8.10.

### Phase 9 (optional): Google sandbox tool

**Scope.** One tool, `runInGoogleSandbox`, on lane `metered-google-sandbox`, absent unless the owner switches the lane on in Setup. Network allowlist set per call; no vault secrets passed in; results fetched back as files; the work-data check applied to the prompt and files. See section 10.

**Acceptance (summary).** With the lane off the tool does not exist for the model. With it on, a call shows a card stating it is billed per token; a CSV is analysed and a chart file returned; the usage appears in Google Cloud billing. Tests A9.1–A9.3.

---

## 8. Product rules: where each one is designed in

| Rule | Where it lives in the design |
|---|---|
| Prefer subscription- or credit-covered models; no per-token where a subscription exists | Lanes and billing class (5.1); fallback never crosses into per-token (5.4); Claude and GPT only through local CLIs (5.5); test A3.5, A5.2 |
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
| 1 | Anthropic tightens or reinterprets subscription use from a personal app, or the `claude -p` default changes to `--bare` | Medium | Claude lane stops working | Lane is isolated behind an adapter; daily probe detects it; every Claude default has a Gemini fallback; Q3 keeps a per-token option available by choice |
| 2 | Subscription limits are reached by tasks and routines | Medium | Claude or GPT unavailable for hours | Auto never picks Mac lanes; routines default to Gemini; errors name the limit and reset time |
| 3 | The chat failure has a second cause that code reading missed | Medium | Phase 1 does not fully fix it | Phase 0 measures first; named errors with reference ids make the remainder visible |
| 4 | Vercel Workflows does not suit the custom model adapters, or its per-step and storage charges (not verified) are unwelcome | Medium | Driver must change | Executor is independent of the driver; slice runner is the planned fallback (D2); the spike reports the cost of one long task |
| 5 | Two agents plus the desktop app exhaust 8 GB | Medium | Slowdowns, killed processes | Governor counts processes; free-memory guard; native shell; measure in A5.13 and A6.7 before adding features |
| 6 | Screen capture sends something it should not | Low to medium | Serious, not reversible | Owner-initiated, window-only, preview, denied apps, local check; Q6 decides how strict; pattern checks stated as imperfect |
| 7 | Prompt injection through mail, web pages, Telegram or MCP | High (attempts) | Unwanted action | Tool content is never a request; hard floor; auto review; fenced results; installs approved; tests A4.4, A7.3 |
| 8 | An MCP server or plugin is malicious or changes after install | Medium | Data leak | Version and hash pinning for command servers; new tools Ask first; remote servers get only named secrets |
| 9 | Preview-stage vendor features change (Managed Agents, extended durations, the live voice model) | High | Rework in optional areas | None is on the critical path; each sits behind one setting |
| 10 | Google credit runs out with no app-side cap | Medium | A bill | Usage shown in Setup; Google-side budget alert; per-token lanes off by default |
| 11 | Copilot fallback now costs per use | Medium | Small bills | Fallback only, never loops; usage shown; can be switched off |
| 12 | A CLI update changes flags or output format | High over a year | A Mac lane breaks | Adapter contract check at bridge start; versions shown in Setup; updates are a deliberate button |
| 13 | macOS permission prompts return after app updates | Medium without a Developer ID | Annoyance, lost capture until re-granted | Q5; permission checklist with live status |
| 14 | Preview and production share a database during migrations | Medium today | Data damage | Phase 0 creates a separate branch; one migration system (D11) |
| 15 | Tool count keeps growing and tool selection degrades | Medium | Wrong or missing tool calls | `lib/ai/context/select-tools.ts` is pattern-based today; Phase 7 moves connector tools to on-demand loading by connector |
| 16 | Telegram account takeover | Low | Attacker can chat and approve | Hard-floor approvals over Telegram show the full action; sends above a size or to new recipients require the web or desktop card; unlink button |
| 17 | Stale docs mislead the implementer | High | Wasted work | Phase 0 marks them superseded; this plan cites code, not docs |
| 18 | Turkish regresses as features are added | Medium | Owner-visible defects | Copy parity test already exists in the repo; Turkish acceptance test per phase |
| 19 | A deploy fails because a provider blips during the build's live self-checks, or a preview build migrates a shared database | Medium | Blocked or damaging deploy | Separate preview database (Phase 0); make self-checks warn instead of fail for transient provider errors; move migrations to an explicit release step in Phase 2 |

---

## 10. Google AI Studio Managed Agents

**Position: an optional sandbox tool (Phase 9), off by default. Not a platform to move to.**

What was verified on Google's own pages on 30 November 2026 ([research/02-vendor-verification.md](research/02-vendor-verification.md) sections 5 and 6):

- Public preview. One call starts an Ubuntu sandbox in which a Google-run agent (the Antigravity agent on Gemini 4 Hydrogen, or Deep Research) runs code, manages files and browses.
- Model tokens are billed at standard Gemini rates, including the agent's intermediate reasoning. Google states a single interaction "typically" uses 100,000 to 3 million tokens. Sandbox compute is free during the preview only.
- Environments are deleted after seven idle days. Outbound network is open unless an allowlist is set.
- The Google AI Ultra subscription does not itself cover this. API use draws on the monthly developer credit that comes with the plan (claimed through AI Studio, with a small prepaid balance required), then on the card.

The earlier conclusion, that a full move is a poor fit, holds, for these reasons:

1. **Everything around the model would have to be rebuilt** on a preview API: Telegram, live voice, memory, the four connectors, approvals, the vault, artifacts and the picker. Managed Agents provides an agent loop and a sandbox; the app's value is in the parts it does not provide.
2. **It is one vendor's models.** The owner wants Claude and GPT in the same product.
3. **It is per-token by design**, and token-hungry. That conflicts with the first product rule.
4. **Approvals would be outside our control.** The agent acts inside Google's loop; the owner's rule that every send and delete asks him cannot be enforced there in the way section 6.3 does.
5. **The app already has a sandbox**, the Google Cloud VM, which is persistent, already paid from the same credit, and costs nothing per token.

Where it is useful: a one-off, self-contained job that benefits from a clean machine and Google's own research agent, such as "analyse this public dataset and chart it" or a deep web research run. For that, a single approved tool call is the right size.

Not verified and to be checked before Phase 9: whether custom tools or MCP servers can be attached, data-retention terms, and regional availability.

---

## 11. Open questions for Çağlar

Nine questions, each with a recommended answer: [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md). The two that block early work:

- **Q1** Vercel plan: Hobby or Pro? (Phase 2)
- **Q2** Is he comfortable with the app starting Claude Code on his Mac mini under his own subscription? (Phase 5)

---

## Appendix A. Environment variable names

Names only. Values are never written in this plan.

**In use at `12d6452`.** Identity: `APP_OWNER_EMAIL`, `APP_OWNER_NAME`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`. Data: `POSTGRES_URL`, `REDIS_URL`, `BLOB_READ_WRITE_TOKEN`, `SECRET_VAULT_KEY`. Vertex: `GOOGLE_VERTEX_PROJECT_ID`, `GOOGLE_VERTEX_LOCATION`, `GOOGLE_VERTEX_WORKLOAD_AUDIENCE`, `VERTEX_UPSTREAM_TIMEOUT_MS`. Google media and voice: `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, `GEMINI_LIVE_VOICE`, `GEMINI_IMAGEN_MODEL`, `GEMINI_VEO_MODEL`. Fallback: `COPILOT_GITHUB_TOKEN`. Cloud computer and Mac: `CLOUD_COMPUTER_RELAY_URL`, `CLOUD_COMPUTER_HMAC_SECRET`, `CLOUD_COMPUTER_SCREEN_URL`, `CLOUD_COMPUTER_IDLE_SLEEP_MS`, `CLOUD_RUN_WORKER_URL`, `MAC_TAILSCALE_HOST`. Tools: `FIRECRAWL_API_KEY`, `FOOTBALL_DATA_API_KEY`, `GITHUB_CONNECTOR_PAT`. Channels and triggers: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `WEBHOOK_HMAC_SECRET`, `WEBHOOK_OWNER_USER_ID`, `CRON_SECRET`. Billing view: `GOOGLE_CLOUD_BILLING_ACCOUNT_ID`, `GOOGLE_BIGQUERY_BILLING_TABLE`. Feature flags: `GOOGLE_CONNECTORS_ENABLED`, `GITHUB_CONNECTOR_ENABLED`, `MEMORY_TOOLS_ENABLED`, `ROUTINES_ENABLED`, `VOICE_ENABLED`, `MEDIA_STUDIO_ENABLED`, `WEBHOOK_TRIGGERS_ENABLED`, `TELEGRAM_WEBHOOK_ENABLED`.

**Legacy, to remove in Phase 3.** `OPENAI_API_KEY`, `OPENAI_API_USAGE_ENABLED`, `AI_GATEWAY_USAGE_ENABLED`, `GROQ_API_KEY`, `CHAT_PROVIDER`, `ENABLE_LEGACY_GROQ`, `VERIFIED_GROQ_MODELS` (kept only inside the test fixture if it still needs them).

**New.** `BRIDGE_JOB_SIGNING_KEY` (Phase 5), `SECRET_VAULT_KEY_PREVIOUS` (Phase 4, during rotation only), `METERED_CLAUDE_GCP_ENABLED` and `GOOGLE_SANDBOX_ENABLED` (lane switches, default off), one variable per connector secret named `CONNECTOR_<NAME>_TOKEN` (Phase 7).

**To retire after Phase 5.** `MAC_TAILSCALE_HOST`, and the worker's local `.env.local` on the Mac.

## Appendix B. New and changed modules at a glance

| Path | New / changed | Phase |
|---|---|---|
| `lib/ai/vertex-model.ts`, `lib/ai/context/errors.ts`, `lib/ai/artifact-settings.ts`, `app/(chat)/api/chat/route.ts` | changed | 1 |
| `artifacts/html/server.ts`, `artifacts/html/client.tsx` | new | 1 |
| `lib/artifacts/server.ts`, `components/chat/artifact.tsx`, `lib/ai/tools/create-document.ts`, `lib/db/schema.ts` | changed | 1 |
| `scripts/acceptance/*` | new | 0 onward |
| `lib/tasks/executor.ts`, `lib/tasks/checkpoint.ts`, `lib/cron/claim.ts`, `app/api/tasks/run/route.ts` or `workflows/task-run.ts`, `app/(chat)/tasks/page.tsx` | new | 2 |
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
