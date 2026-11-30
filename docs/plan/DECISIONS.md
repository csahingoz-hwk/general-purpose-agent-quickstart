# Decision log

Decisions taken in the redesign plan, with the reason and what was rejected. Each one can be reopened, but an implementer should treat them as settled unless the product owner says otherwise. Items only he can decide are in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

Evidence labels: **code** = read in the repo at `12d6452`; **vendor** = see [research/02-vendor-verification.md](research/02-vendor-verification.md); **machine** = measured on the Mac mini on 30 Nov 2026.

---

## D1. Keep Vercel as the home of the product. Add to it; do not move off it.

**Decision.** The web app, API, database, vault, approvals, Telegram webhook, voice endpoints and schedule trigger stay on Vercel. New pieces attach to it: a durable task executor (cloud), a bridge daemon and a desktop app (Mac mini).

**Why.** Everything that already works is built on it (code): owner-only Google login, Postgres history and chat locks, keyless Vertex access through Vercel's identity token, resumable streams, private file store, Telegram, live voice, connectors. The Mac mini has 8 GB and is one machine in one house; making it the server would put chat, Telegram and routines behind a home connection and a single power supply. Phone and Telegram use must work when the Mac is asleep, busy or updating.

**Rejected.** (a) Self-host everything on the Mac mini. (b) Move to a managed agent platform (see D12). (c) A second cloud backend beside Vercel for the agent loop: two places to hold keys and two deploy paths for one user.

## D2. Background work runs as a checkpointed agent loop stored in Postgres, driven by Vercel Workflows.

**Decision.** One executor, `lib/tasks/executor.ts`, runs the same tool registry as chat, one model step at a time, and writes every step to the `BackgroundTask` row before starting the next. The driver that keeps it going is Vercel Workflows. Phase 2 starts with a two-day spike; if the repo's custom model adapters do not run inside workflow steps, the driver becomes a plain "slice runner" route that is re-invoked by the schedule tick and by itself, using the same executor code.

**Why.** Today a task never executes: `executeApprovedTask` marks it succeeded with a canned sentence because no dispatcher is ever registered, and the Mac worker's "run" branch writes a canned sentence too (code: `lib/ai/tools/delegate-task.ts`, `lib/worker/queue-worker.ts`). The missing piece is an executor, and the state machine, table and UI cards around it already exist. Checkpointing in Postgres makes the executor independent of who drives it, so the vendor choice is reversible.

**Rejected.** Running background work inside the chat request (hard ceiling: 300 s on Hobby, 800 s on Pro; vendor). Running it on the Mac worker (needs database credentials on the Mac, stops when the Mac sleeps).

## D3. Schedules fire from the cloud.

**Decision.** `GET /api/cron/tick` becomes the single place that claims due routines and creates tasks. It is called by Vercel Cron every minute. The handler is idempotent, so a second caller is harmless. If the Vercel plan only allows daily cron, Google Cloud Scheduler calls the same URL with the same secret.

**Why.** The route currently returns 503 unconditionally and `vercel.json` has no cron entry (code). Routines are only ever claimed by the Mac worker, which is not loaded in the owner's session on the Mac mini (machine). Grok Bot's routines "run in the cloud"; a morning brief must not depend on a desktop being awake.

## D4. Desktop app: native Swift shell (SwiftUI + AppKit) that hosts the web chat in a web view.

**Decision.** A small native macOS app provides the menu-bar item, global hotkey, floating ask panel, screen capture, accessibility control, permission onboarding, notifications and keychain. The conversation surface inside it is the existing web app in `WKWebView`. No Rust, no Chromium.

**Why.**
- Every hard requirement is a first-party Apple API with a Swift interface: ScreenCaptureKit, Accessibility (`AXUIElement`), `NSStatusItem`, non-activating `NSPanel`, global hotkeys, Keychain, TCC prompts. In Tauri these are reached through Rust bindings or a Swift sidecar, so the project would carry TypeScript, Rust and Swift. In Electron they need native add-ons.
- Memory. With 8 GB and two agent CLIs allowed at once, an idle Chromium app (150 to 400 MB reported; vendor, secondary) is the wrong trade. A native shell idles at tens of MB and only pays for a web view while the panel is open.
- One platform. The target is one Mac mini. Cross-platform is the main thing Tauri and Electron buy, and it is not needed.
- Toolchain. Xcode 27.2 and Swift 6.4 are installed; Rust is not (machine). A Tauri release build is a heavy compile on this machine.
- The product logic stays in TypeScript, in the web app and the bridge daemon, so the Swift code stays small (target under 5,000 lines).

**Cost accepted.** A second language. The shell must stay thin for this to hold.

**Rejected.** *Tauri 2*: best second choice; pick it only if a Windows or Linux companion becomes a goal. *Electron*: fastest to write, too heavy here.

## D5. Two trust zones on the Mac, registered as two devices.

**Decision.**
- **Workspace zone**: the bridge daemon, a headless `launchd` job running as the existing non-admin `botrunner` user. It runs agent CLIs, shell and files inside `/Users/botrunner/workspaces` only. It may run unattended under policy.
- **Personal zone**: the desktop app, running in the owner's own login session. It can see the screen, control apps and touch folders he has explicitly granted. Default policy is **Ask every time**.

Each registers with the server as its own device with its own key and capability list. The server routes a job to a device by capability.

**Why.** The repo already isolates agent work under `botrunner` and hard-blocks the owner's home directory (code: `lib/mac-bridge/policy.ts`, `ops/mac-bridge/mac-bridge-exec`). Screen and app control only work inside the logged-in session, and they are far more sensitive. Keeping them in separate processes under separate users means a runaway coding agent cannot read the owner's screen or documents.

## D6. The Mac talks to Vercel over outbound HTTPS only, with a per-device key.

**Decision.** The bridge and the desktop app long-poll `GET /api/bridge/jobs` and post results to `POST /api/bridge/jobs/{id}/events`. Each device has an Ed25519 key pair created at pairing; the private key lives in the macOS Keychain; every request is signed; every job the server issues is signed by the server and carries the digest of the approved action. No inbound port, no public tunnel, no database or provider credentials on the Mac.

**Why.** The current path is Vercel → Cloud Run relay → Google Cloud VM → Tailscale SSH → Mac (code: `lib/mac-bridge/client.ts`). It works, but it needs the cloud VM awake for every Mac command, allows 120 s per command, and the Mac worker reads `POSTGRES_URL` from a local `.env.local` (code: `scripts/mac-worker.ts`). Outbound polling removes two hops and removes database credentials from the Mac. The Tailscale path stays as a fallback until Phase 5 acceptance passes, then it is switched off.

**Rejected.** WebSocket from Vercel (functions are not a durable socket server). Giving the Mac a Redis or Postgres URL. Tailscale Funnel or any inbound exposure.

## D7. Models are reached through "lanes", and the picker shows lanes honestly.

**Decision.** A model entry names its lane: where it runs, who pays, and what it can do.

| Lane | Runs on | Paid by | Models | Use |
|---|---|---|---|---|
| `vertex` | Vercel | Google Cloud credit | Gemini 4 Hydrogen, Gemini 4 Neon | Default chat, tools, voice memos, research |
| `mac-claude` | Mac bridge → `claude` CLI | Claude subscription | Claude Opus 5.5, Sonnet 5.5, Haiku 5.5 | HTML and design work, careful writing, coding tasks |
| `mac-codex` | Mac bridge → `codex` CLI | ChatGPT plan | GPT-6.2 Sol, GPT-6.1 Terra | Coding tasks, second opinion |
| `mac-agy` | Mac bridge → `agy` CLI | Google AI Ultra plan (assumed; confirm in Phase 5) | Gemini 4 Neon, Hydrogen (agent mode) | Coding and file tasks |
| `mac-opencode` | Mac bridge → `opencode` CLI | Whatever opencode is signed into | its default | Quick drafts, optional |
| `copilot` | existing cloud VM bridge | GitHub Copilot | Claude Haiku 5.5 | Automatic fallback only |
| `metered-*` | Vercel | Per token, card | Claude on Google Cloud, Managed Agents | **Off** until the owner switches a lane on in Setup |

**Why.** This is the only arrangement that satisfies all four of: subscription first, no per-token where a subscription exists, backend keys only in Vercel, and Anthropic's rule that subscription sign-in is for the unmodified Claude Code binary and may not be routed through a third-party app (vendor). Claude and GPT therefore exist in the picker only while the Mac bridge is online, and the picker says so.

**Consequence.** Mac lanes are slower to start (CLI start-up plus job pick-up, a few seconds) and cannot use the app's cloud tools until Phase 7 exposes them over MCP. They are offered for chats and tasks where that is acceptable, and "Auto" never picks them for a quick question.

## D8. No budgets inside the app.

**Decision.** Remove or neutralise every internal cap that can stop a turn: the legacy spend reservation paths, per-hour message entitlements for the owner, and reserve-before-call amounts for media. Keep counters for display only. A turn stops for cost reasons only when a provider returns a quota or billing error, and the message says which provider and where to look.

**Why.** Owner rule. The ledger is already informational (code: `lib/ai/routing/ledger.ts`), but leftovers remain (code): `lib/ratelimit.ts` limits every IP, the owner's included, to 100 messages an hour in production; `lib/media/media-studio.ts` still reserves $0.04 / $0.35 before a media call; `lib/ai/routing/model.ts` fails any request above 272,000 input tokens although the models are declared at 1,000,000; and `lib/ai/entitlements.ts` defines an unused 10-messages-an-hour entitlement.

**Not removed.** Loop guards that prevent runaway behaviour (step limits, search-call limits per turn, the two-agent limit on the Mac). These are safety limits, not budgets, and they become visible, adjustable settings.

## D9. Sends, destructive actions and purchases always ask. No rule can switch that off.

**Decision.** Three action classes sit on a hard floor: outbound sends (email, messages, posts, invitations), destructive changes (delete, overwrite outside a workspace, force-push, revoke), and purchases or anything that enters payment details. "Always allow" rules are not offered for them. This is stricter than Grok Bot, which sends chat-requested email after auto review and fills a saved card without asking.

**Why.** Owner rule, stated without exceptions.

## D10. HTML becomes a real artifact kind, generated as a stream, with Claude Opus as the preferred author.

**Decision.** Add `html` to the artifact kinds (database enum, server handler, client renderer). Generation streams straight into the document, not through a tool-call argument, with a per-kind output allowance instead of the shared 2,048-token cap. Preview is a sandboxed frame with scripts allowed and same-origin denied. Download, full screen, versions and share link come with the kind. When the Mac bridge is online the default author is Claude Opus 5.5 on the `mac-claude` lane; otherwise Gemini 4 Neon, with a visible note.

**Why.** Today HTML exists only as the tool `buildHtmlPageOrDashboard`, where the model must emit the whole page as a tool argument inside an 8,192-token reply allowance and a 140 s abort (code: `lib/ai/tools/visual-studio.ts`, `app/(chat)/api/chat/route.ts`). Document artifacts are capped at 2,048 tokens and 30 s (code: `lib/ai/artifact-settings.ts`). Both truncate real pages. The owner prefers Opus for HTML and design.

## D11. One schema system.

**Decision.** Fold `lib/db/parity-schema.sql` and `lib/db/usage-schema.sql` into Drizzle migrations and delete the run-time `ensureParitySchema` path once production is migrated.

**Why.** Half the tables are created by Drizzle migrations at build, the other half by raw SQL executed on first use (code: `lib/db/ensure-parity-schema.ts`). Every later phase adds tables; two systems will drift.

## D12. Google AI Studio Managed Agents: optional sandbox tool, off by default. Not a platform move.

**Decision.** Offer it in Phase 9 as one tool, `runInGoogleSandbox`, on a metered lane the owner must switch on. Every call shows an approval card that says it is billed per token.

**Why.** Verified (vendor): public preview; tokens billed at list rates with 100k to 3M tokens for a single interaction; sandbox compute free only during preview; environments deleted after 7 idle days. A full move would mean rebuilding Telegram, live voice, memory, connectors, approvals and the vault on a preview API. The app already has its own sandbox (the Google Cloud VM) that costs nothing per token. The only thing Managed Agents adds is a disposable, Google-run sandbox with a built-in research agent, which is occasionally useful and never essential.

## D13. Korn Ferry material is refused everywhere in the app.

**Decision.** Keep the existing pattern check at every boundary (model call, memory write, cloud VM, Mac bridge) and add it to the new ones (screen capture text, MCP tool results, Managed Agents, file uploads). Refuse and do not store. No lane is exempt, including Claude and GPT.

**Why.** Owner rule names Google specifically, but most lanes, the cloud VM, usage tracking and voice are Google. A per-lane exemption would be easy to get wrong. The plan says plainly that pattern matching cannot catch everything; the real control is that work accounts are never connected and work documents are not opened on this Mac.

## D14. Expose the app's tools to local agents over MCP, late.

**Decision.** In Phase 7 the app publishes its own tool registry as a remote MCP server with short-lived, per-job tokens. Local agent CLIs connect to it, so a Claude or Codex task can read the calendar or save a memory under the same approval rules as chat.

**Why.** Without this, Mac-lane models are text-only. Doing it early would put a second door onto every tool before approvals v2 exists (Phase 4).

## D15. Turkish is a release gate, not a translation pass.

**Decision.** Every user-facing string added in any phase goes through `lib/ui-copy.ts` in English and Turkish, and every phase has at least one acceptance test run in Turkish. Error messages pick the UI language first and the message language second.

**Why.** Owner rule. Error language is currently guessed from the characters in the user's message (code: `isTurkishMessage` in `lib/ai/context/errors.ts`), so a Turkish speaker typing "ok" gets English.
