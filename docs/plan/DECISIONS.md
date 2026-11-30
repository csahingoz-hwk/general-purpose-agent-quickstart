# Decision log

Decisions taken in the redesign plan, with the reason and what was rejected. Each one can be reopened, but an implementer should treat them as settled unless the product owner says otherwise. Owner answers of 30 November 2026, 20:36 (Europe/London) are recorded in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md); Q4, Q8 and Q9 remain assumed defaults. Later the same evening: Cloud Run as the backend (D1, D18), Ultra-first (D19), Vertex media (D20), an on-device persona (D21), and the constellation wizard as the avatar (D22).

Evidence labels: **code** = read in the repo at `12d6452`; **vendor** = see [research/02-vendor-verification.md](research/02-vendor-verification.md); **machine** = measured on the Mac mini on 30 Nov 2026.

---

## D1. Move the backend to Google Cloud (Cloud Run). Do not pay for Vercel Pro.

**Decision.** The system of record moves to Google Cloud, on the hawkeyedlion Ultra billing account: **Cloud Run** for the API and the executor, **Cloud Scheduler** for the minute tick, existing **Vertex** for Gemini. Vercel remains only as a temporary host during the move. After that, the web UI can stay as a thin optional client or be dropped once the native apps are the daily surface. This is not a move to Vercel Pro (Q1). Postgres stays (Neon or Cloud SQL); a rewrite to Firestore is not required.

**Why.** On 30 Nov 2026 the owner first chose Hobby rather than paying for Pro. Later the same evening he said a Google Cloud backend would be more natural once he has iOS and macOS apps, and that he wants to make the most of Ultra. Vertex already runs in that Cloud project. Ultra's monthly GenAI / Cloud credit is documented as covering all of Google Cloud Platform, including Cloud Run, and the Free Trial welcome credit is meant for Cloud infrastructure until 11 Feb 2027 ([ULTRA_FIRST.md](ULTRA_FIRST.md); figures dated 16 Nov 2026, re-check at implementation). Cloud Scheduler gives a real per-minute tick, which Vercel Hobby cannot. The Mac mini still cannot be the server (8 GB, one house, sleep and offline risk).

**Migration.** About 1–2 days in Phase 2: containerise the Next.js server (or extract the API), set Cloud Scheduler, point auth callback URLs, move environment variables onto Cloud Run, confirm the project is linked to the credit-bearing billing account. Phase 0 includes that linkage check.

**Rejected.** Staying on Vercel Hobby long term (daily cron, 300 s cap). Paying for Vercel Pro only to get cron. A Mac-mini-only backend. Forcing a Firestore rewrite. A second parallel backend that splits keys and deploys.

## D2. Background work runs as a checkpointed agent loop in Postgres, on Cloud Run.

**Decision.** One executor, `lib/tasks/executor.ts`, runs the same tool registry as chat, one model step at a time, and writes every step to the `BackgroundTask` row before starting the next. It runs on **Cloud Run**. Cloud Run request timeouts are much higher than Vercel's 300 s Hobby cap (the exact project maximum is confirmed in Phase 0). The executor still checkpoints after every step so a redeploy or a timeout does not repeat a side effect. The tick (D3) or the executor itself re-invokes the next slice if a run hits the confirmed ceiling.

**Why.** Today a task never executes: `executeApprovedTask` marks it succeeded with a canned sentence because no dispatcher is ever registered, and the Mac worker's "run" branch writes a canned sentence too (code: `lib/ai/tools/delegate-task.ts`, `lib/worker/queue-worker.ts`). The missing piece is an executor, and the state machine, table and UI cards around it already exist. Checkpointing in Postgres keeps the driver replaceable.

**Rejected.** Running background work inside the chat request. Running it on the Mac worker (needs database credentials on the Mac). Staying on Vercel Hobby slices only to avoid a Cloud Run move. Vercel Workflows as the long-term driver.

## D3. Cloud Scheduler is the minute ticker. The Mac mini is a backup only.

**Decision.** `GET /api/cron/tick` remains the single idempotent place that claims due routines, polls event triggers, expires approvals and (later) bridge jobs, and enqueues the next task slice. The **primary ticker** is **Google Cloud Scheduler**, every minute, calling that URL with `CRON_SECRET`, billed to the hawkeyedlion welcome / Ultra Cloud credit (D1, D19).

The Mac mini `launchd` job (`com.assistant.tick`, later absorbed by the bridge) is a **backup**, not the primary. A last-resort daily Vercel cron is unnecessary once Cloud Scheduler is live and can be removed at cut-over.

The tick itself must return quickly: claim, enqueue, expire, then exit. Long work runs on Cloud Run (D2). Event-triggered routines still fire immediately from their webhook and do not wait for the ticker. Webhooks and "Run now" work even if Scheduler is misconfigured.

**Why.** Vercel Hobby cannot fire cron once a minute (vendor, 30 Nov 2026). The owner does not want Vercel Pro. Cloud Scheduler is a first-party Google Cloud service inside the Ultra credit's documented scope, and it does not depend on the Mac being awake. The route currently returns 503 and `vercel.json` has no cron entry (code).

**Rejected.** Paying for Vercel Pro only for cron. Using the Mac mini as the only ticker. A paid third-party cron service as the default.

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
| `metered-google-sandbox` | Vercel | Per token, card | Managed Agents (Phase 9) | **Off** until the owner switches it on in Setup. Every call still asks. |
| `metered-claude-gcp` | Vercel | Per token | Claude on Google Cloud | **Not built.** Q3 is no. |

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

**Decision.** Add `html` to the artifact kinds (database enum, server handler, client renderer). Generation streams straight into the document, not through a tool-call argument, with a per-kind output allowance instead of the shared 2,048-token cap. Preview is a sandboxed frame with scripts allowed and same-origin denied. Download, full screen, versions and share link come with the kind. When the Mac bridge is online the default author is Claude Opus 5.5 on the `mac-claude` lane; otherwise Gemini 4 Neon, with a visible note. There is no per-token Claude fallback (Q3).

**Why.** Today HTML exists only as the tool `buildHtmlPageOrDashboard`, where the model must emit the whole page as a tool argument inside an 8,192-token reply allowance and a 140 s abort (code: `lib/ai/tools/visual-studio.ts`, `app/(chat)/api/chat/route.ts`). Document artifacts are capped at 2,048 tokens and 30 s (code: `lib/ai/artifact-settings.ts`). Both truncate real pages. The owner prefers Opus for HTML and design.

## D11. One schema system.

**Decision.** Fold `lib/db/parity-schema.sql` and `lib/db/usage-schema.sql` into Drizzle migrations and delete the run-time `ensureParitySchema` path once production is migrated.

**Why.** Half the tables are created by Drizzle migrations at build, the other half by raw SQL executed on first use (code: `lib/db/ensure-parity-schema.ts`). Every later phase adds tables; two systems will drift.

## D12. Google AI Studio Managed Agents: optional sandbox tool, off by default. Not a platform move.

**Decision.** Offer it in Phase 9 as one tool, `runInGoogleSandbox`, on a metered lane the owner must switch on. Every call shows an approval card that says it is billed per token.

**Why.** Verified (vendor): public preview; tokens billed at list rates with 100k to 3M tokens for a single interaction; sandbox compute free only during preview; environments deleted after 7 idle days. A full move would mean rebuilding Telegram, live voice, memory, connectors, approvals and the vault on a preview API. The app already has its own sandbox (the Google Cloud VM) that costs nothing per token. The only thing Managed Agents adds is a disposable, Google-run sandbox with a built-in research agent, which is occasionally useful and never essential.

## D13. Korn Ferry material is refused everywhere in the app.

**Decision.** Keep the existing pattern check at every boundary (model call, memory write, cloud VM, Mac bridge) and add it to the new ones (screen capture text, MCP tool results, Managed Agents, file uploads). Refuse and do not store. No lane is exempt, including Claude and GPT.

**Why.** Owner rule names Google specifically, but most lanes, the cloud VM, usage tracking and voice are Google. A per-lane exemption would be easy to get wrong. The plan says plainly that pattern matching cannot catch everything. The dependable controls are that work accounts are never connected, and that no Korn Ferry material is ever on the Mac mini screen (Q6, answered).

## D14. Expose the app's tools to local agents over MCP, late.

**Decision.** In Phase 7 the app publishes its own tool registry as a remote MCP server with short-lived, per-job tokens. Local agent CLIs connect to it, so a Claude or Codex task can read the calendar or save a memory under the same approval rules as chat.

**Why.** Without this, Mac-lane models are text-only. Doing it early would put a second door onto every tool before approvals v2 exists (Phase 4).

## D15. Turkish is a release gate, not a translation pass.

**Decision.** Every user-facing string added in any phase goes through `lib/ui-copy.ts` in English and Turkish, and every phase has at least one acceptance test run in Turkish. Error messages pick the UI language first and the message language second.

**Why.** Owner rule. Error language is currently guessed from the characters in the user's message (code: `isTurkishMessage` in `lib/ai/context/errors.ts`), so a Turkish speaker typing "ok" gets English.

## D16. The personal zone may use the owner's whole home folder, with hard safeguards.

**Decision.** The desktop app's personal zone is allowed to read and write under the owner's home directory (Q7, answered 30 Nov 2026: the whole home folder, not only `~/Assistant`). This does not change the workspace zone: `botrunner` still cannot reach the owner's home (D5).

Safeguards, all enforced on the Mac as well as on the server:

1. **Deletes, overwrites and moves always ask.** They sit on the same hard floor as other destructive actions (D9). There is no "always allow" for them, even for a path the owner just named.
2. **Protected paths are excluded.** No approval can lift this. The list is in [BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) and includes keychains, `~/.ssh`, `~/.gnupg`, credential and token files, `.env` and netrc files, cloud-CLI config, browser profiles and cookie stores, and password-manager app data. A path that resolves through a symlink into a protected location is also refused.
3. **Trash and undo log.** A destructive file change is not a permanent `rm`. The file is moved to an app-managed trash (`~/Library/Application Support/Assistant/Trash` or the system Trash with a recorded bookmark) and a row is written to an undo log the owner can reverse from the app for at least 30 days. A request to "delete forever" is a second, separate approval.
4. **Reads and new-file writes** under the home folder, outside protected paths, do not ask every time. New files should still be reversible (they can be moved to trash from the undo log if the owner asks).

**Why.** The owner asked for whole-home access so the assistant can help with ordinary files. That is a larger blast radius than a single `~/Assistant` folder, so the hard floor, the exclusions and the undo log are required, not optional.

**Rejected.** Opening the workspace zone (`botrunner`) to the owner's home. Permanent deletes without a trash step.

## D17. Build the desktop app so a native iOS app can be added later.

**Decision.** Phase 6 puts shared chat, voice, notifications and API-client code in a multiplatform Swift package (SwiftUI) from the first macOS ship. A later iOS/iPadOS app is for **natural native use on iPhone and iPad**, instead of the web app in a browser: same account, same chats, same approvals. It is not part of Phases 0–9. It uses the same Apple Developer account (Q5). On iOS there is no system-wide computer use; Mac mini work is sent as remote bridge jobs; the phone uses push notifications plus App Intents / Shortcuts. Details: [BRIDGE_AND_DESKTOP_SPEC.md](BRIDGE_AND_DESKTOP_SPEC.md) section "iOS later".

**Why.** The owner asked whether he can convert to an iOS/macOS app later, and then confirmed the iOS goal is to use the assistant more naturally on iPhone than through the web app. A thin native shell plus a shared package avoids a rewrite, without delaying the Mac menu-bar app.

**Rejected.** Shipping iOS in Phase 6. Rewriting the Mac app in a cross-platform toolkit only to make iOS easier.

## D18. Native apps do not replace the cloud backend. That backend is Google Cloud.

**Decision.** After macOS and iOS apps exist, a cloud backend remains required for the agent loop, memory, vault and keys, schedules, Telegram and push. The apps are clients. The host is **Cloud Run** on the hawkeyedlion Ultra / welcome credits (D1). The web UI can become optional or thin. A move to Vercel Pro is not required. Keys stay in Cloud Run / Secret Manager (or the current vault), never in the iOS or Mac app.

**A Mac-mini-only backend is not recommended.** The machine can sleep, lose power or go offline; 8 GB is already tight with two local agents; phone, Telegram and schedules would fail whenever it is down. The Mac mini stays the place for subscription CLIs, screen and files, not the system of record.

**Why.** The owner asked whether he would still need Vercel once he has both native apps, then said Google Cloud would be the more natural backend. Yes, he still needs *a* cloud backend; it does not have to be Vercel.

**Rejected.** Hosting the API, database traffic and schedulers only on the Mac mini. Keeping Vercel Hobby as the long-term API host. Moving to Pro only because native apps exist.

## D19. Ultra-first.

**Decision.** Make the most of the Google AI Ultra plan. Every model lane and every heavy job tries an Ultra-covered option first: Vertex Gemini 4 Hydrogen / Neon (monthly Cloud credit), `agy` on the Mac for coding, Colab L4 for heavy GPU, Flow / Veo and Imagen for video and images, Gemini Live for voice (Live API bills the Cloud credit), the hawkeyedlion Drive for artifacts, Cloud Run / Cloud Scheduler from the welcome and monthly credits. AI Studio Managed Agents and Deep Research are optional, approved, credit-covered tools, not a platform move. Claude and GPT on the Mac are secondary, except that Claude Opus remains the preferred author for HTML and design when the Mac is online. Plan spend on the **Ultra 5x** tier from December 2026. The full map, including what is unverified, is in [ULTRA_FIRST.md](ULTRA_FIRST.md).

**Why.** Owner request, 30 Nov 2026, 20:43 (Europe/London): "I want to make the most of having an Ultra plan." It also matches the standing rule to prefer subscription- or credit-covered models.

**Rejected.** Adding Anthropic or OpenAI API keys. Using T4 Colab runtimes. Paying RunPod or other GPU hosts when Colab L4 units remain. Treating Managed Agents as the new product home.


## D20. Default media lane is Vertex Imagen and Veo, with in-app previews.

**Decision.** Images and videos the app generates go through Vertex: **Imagen** (and Gemini image for conversational edits) and **Veo**. Results are artifacts with an in-app preview and download on the web and in the shared Swift package (macOS and later iOS). A copy can be saved to the hawkeyedlion Drive folder. Flow, kie.ai and RunPod are not the default. Coverage of Imagen and Veo by the monthly Ultra GenAI / Cloud credit is **expected** from official Developer Program wording (eligible Google Cloud / Agent Platform products; a legacy GenAI credit on the same FAQ names Imagen and Veo) but **not named on the monthly Ultra credit page**, so Phase 0 verifies with one real image and one short video. Use the monthly credit, not the welcome credit, for media. See [REDESIGN_PLAN.md](REDESIGN_PLAN.md) section 4.7 and [ULTRA_FIRST.md](ULTRA_FIRST.md).

**Why.** Owner, 30 Nov 2026, 20:46 (Europe/London): photo and video through Vertex is important, and he asked whether Vertex also provides agent UI features. Vertex provides the models; the UI stays ours.

**Rejected.** Making Flow the in-app generator. Generating media through a non-Google paid API by default. Treating Agent Engine's console as the media UI.

## D21. On-device agent persona (Muse-like), shared by macOS and iOS.

**Decision.** The assistant has a sophisticated animated persona in the native apps: SwiftUI plus Rive (default), or Lottie / Metal, with states idle, listening, thinking, speaking and working, driven by voice amplitude. It lives in the shared multiplatform package. Runtime cost is near zero. Optional Veo clips are only for scripted moments. A Blender / RealityKit 3D character is optional and must meet the 8 GB Mac mini budget. The visual is now the constellation wizard in D22 and [AVATAR_SPEC.md](AVATAR_SPEC.md). A placeholder orb still ships first if the 3D pack is not ready. The persona must be original or clearly licensed (Q10); Fab and MetaHuman assets are not used as the product avatar.

**Why.** Owner, 30 Nov 2026, 20:49 (Europe/London): he asked if a Muse-like look and animation is cheap, and said he can plan something sophisticated.

**Rejected.** Animating the face with real-time Veo or a cloud render. Shipping a heavy Unreal/MetaHuman runtime in the menu-bar app. Making the persona a Google-hosted widget.

## D22. The app avatar is the constellation wizard, matched in 3D to the owner's still.

**Decision.** The native-app persona (D21) is the elderly constellation wizard in the still the owner supplied on 30 Nov 2026, 21:59 (Europe/London), stored at [assets/avatar_reference.webp](assets/avatar_reference.webp). The asset track aims at a **measured pixel-perfect match** of that still (SSIM ≥ 0.90 and LPIPS ≤ 0.12 on the hero frame, plus owner sign-off), then animates it. "**Pixel perfect**" is that contract, not a literal guarantee in motion.

The default **runtime is a hybrid (option c)**: pre-rendered HEVC-with-alpha state loops (idle, listening, thinking, speaking, working, success, error) plus a **realtime orb glow and trail** driven by voice amplitude and used as the thinking / working indicator. A full realtime RealityKit USDZ character is not the first ship, because of the 8 GB Mac mini and iPhone battery. Lip-sync uses ARKit 52 visemes baked from the Blender rig and driven by TTS timings. Modelling is in Blender 5.x, with an optional free image-to-3D block-out on Colab L4; renders are on Colab L4. Veo image-to-video is only for motion concept references. The Phase 6 app ships a **placeholder orb** until the hero frame is signed off. The reference and any derivative stay out of the shipped app until the owner confirms source and rights (Q10). Full detail: [AVATAR_SPEC.md](AVATAR_SPEC.md).

**Why.** Owner, 30 Nov 2026, 21:59 (Europe/London): "put this in the plan for avatar. I want pixel perfect matching 3d animation for it."

**Rejected.** Making a full realtime photoreal USDZ the default. Using Veo as the runtime animation. Using Fab or MetaHuman assets as this avatar. Shipping the character before rights are confirmed.
