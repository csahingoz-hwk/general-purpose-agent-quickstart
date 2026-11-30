# Mac mini bridge and desktop app: specification

Supporting document for [REDESIGN_PLAN.md](REDESIGN_PLAN.md) sections 4 and 6. It covers Phases 5, 6 and the desktop half of Phase 8.

Everything named `/api/bridge/*`, `Device`, `BridgeJob` and `assistant-bridge` is **proposed** here and does not exist in the repo yet. CLI flags are the ones printed by the tools installed on the Mac mini on 30 Nov 2026 (see [research/02-vendor-verification.md](research/02-vendor-verification.md), section 9). Apple API names should be re-checked against the macOS 27 SDK when Phase 6 starts.

---

## 1. Shape

```
                         Vercel (system of record)
        ┌────────────────────────────────────────────────────┐
        │  chat route · task executor · approvals · vault    │
        │  BridgeJob queue (Postgres)   Device registry      │
        └───────────────▲───────────────────────▲────────────┘
            outbound HTTPS, signed       outbound HTTPS, signed
                        │                       │
        ┌───────────────┴──────────┐  ┌─────────┴──────────────────┐
        │ assistant-bridge (daemon)│  │ Assistant.app (menu bar)   │
        │ user: botrunner, launchd │  │ user: the owner's session  │
        │ zone: WORKSPACE          │  │ zone: PERSONAL             │
        │ claude · codex · agy ·   │  │ hotkey · ask panel · screen│
        │ opencode · shell · files │  │ capture · app control ·    │
        │ in ~/workspaces · local  │  │ granted folders · approval │
        │ MCP (command) servers    │  │ notifications              │
        └──────────────────────────┘  └────────────────────────────┘
                 Mac mini, 8 GB: at most 2 agent processes in total
```

Two processes, two macOS users, two device identities. Neither listens on a network port. Neither holds a database URL or a provider API key.

## 2. Device pairing and request signing

1. In Setup the owner presses **Connect Mac mini**. The server creates a pairing code (8 characters, single use, 10-minute life) and shows it.
2. On the Mac he runs `assistant-bridge pair` (or pastes the code into the desktop app). The device creates an Ed25519 key pair, stores the private key in the macOS Keychain (the login keychain of the user that runs it), and sends `{ code, publicKey, zone, hostname, capabilities }` to `POST /api/bridge/pair`.
3. The server stores a `Device` row: `id, userId, zone ('workspace'|'personal'), publicKey, capabilities jsonb, pairedAt, lastSeenAt, revokedAt`. The pairing code is deleted.
4. Every later request carries `X-Device-Id`, `X-Timestamp`, `X-Nonce` and `X-Signature` (signature over method, path, timestamp, nonce and body hash). The server rejects a timestamp more than 60 seconds off or a repeated nonce (Redis, 5-minute memory).
5. Every job the server hands out is signed with a server key (`BRIDGE_JOB_SIGNING_KEY`, a new Vercel env var). The device verifies the signature and the expiry before running anything. A job that needed approval carries the approval id and the digest of the approved action; the device recomputes the digest from the job body and refuses on mismatch.
6. **Revoke** in Setup sets `revokedAt`; the next poll gets 401 and the device stops. A revoked key cannot be re-paired; pairing again creates a new device.

## 3. Job channel

| Endpoint | Caller | Purpose |
|---|---|---|
| `GET /api/bridge/jobs?wait=25` | device | Long-poll. Returns at most one job matching the device's zone and capabilities, or 204 after the wait. Also acts as heartbeat (`lastSeenAt`). |
| `POST /api/bridge/jobs/{id}/events` | device | Append ordered events: `started`, `text-delta`, `tool`, `file`, `needs-approval`, `usage`, `finished`, `failed`. Idempotent by `(jobId, seq)`. |
| `GET /api/bridge/jobs/{id}/control` | device | Cheap poll during a run: `continue`, `cancel`, or an approval decision. |
| `POST /api/bridge/files` | device | Upload a result file into the private file store; returns a file id. |
| `GET /api/bridge/status` | web UI | Devices, online state, running jobs, queue length, free memory last reported. |

`BridgeJob` row: `id, userId, deviceZone, kind, payload jsonb, status ('queued'|'claimed'|'running'|'awaiting_approval'|'succeeded'|'failed'|'cancelled'|'expired'), taskId?, chatId?, approvalId?, actionDigest?, claimedBy?, createdAt, startedAt, finishedAt, expiresAt`.

A job not claimed within its `expiresAt` (default 2 minutes for chat-lane jobs, 24 hours for tasks) becomes `expired` and the caller falls back or reports "Mac mini is offline".

The chat route consumes job events through the existing Redis-backed resumable stream so that a `mac-claude` reply streams into the browser the same way a Vertex reply does.

### Job kinds

| Kind | Zone | Payload (main fields) | Notes |
|---|---|---|---|
| `agent.run` | workspace | `engine, model, effort, prompt, cwd, mode ('read'\|'write'), resumeSessionId?, mcpConfigRef?` | A coding or file task in a workspace or git worktree. |
| `model.generate` | workspace | `engine, model, effort, system, prompt, outputKind ('text'\|'html')` | The CLI used as a model, no tools, empty scratch directory. This is how Opus writes an HTML artifact. |
| `shell.exec` | workspace | `command, cwd, timeoutSec` | Replaces the Tailscale `macExec` path. Same policy file. |
| `fs.read` / `fs.write` / `fs.list` | either | `path, …` | Confined to the zone's roots. |
| `mcp.call` | workspace | `serverId, tool, args` | For Command-type MCP servers that must run locally. |
| `screen.capture` | personal | `target ('picked-window'\|'frontmost-window'), maxEdgePx` | Returns an image file id and the window title. Never runs unattended. |
| `ui.inspect` / `ui.act` | personal | `app, action, selector…` | Accessibility tree read, and press / type / menu actions. Phase 8. |
| `app.open` | personal | `bundleId` or `fileRef` | Open an app, file or URL. |
| `notify` | personal | `title, body, approvalId?` | Native notification with Approve / Deny when it carries an approval. |

## 4. Engine adapters (workspace zone)

One small module per CLI under `bridge/src/engines/`. Each implements:

```ts
interface EngineAdapter {
  id: "claude" | "codex" | "agy" | "opencode";
  probe(): Promise<{ installed: boolean; version?: string; signedIn: boolean; plan?: string; models: string[] }>;
  run(job: AgentRunJob | ModelGenerateJob, emit: (e: JobEvent) => void, signal: AbortSignal): Promise<RunResult>;
}
```

| Engine | Start command (read-only form) | Write form | Resume | Structured output |
|---|---|---|---|---|
| `claude` | `claude -p "<prompt>" --model <id> --effort <level> --output-format stream-json --verbose --permission-prompts none` | add `--permission-mode acceptEdits` plus an explicit `--allowedTools` list | `--resume <session_id>` | newline-delimited JSON events; read `result` by type |
| `codex` | `codex exec --json -m <model> -c model_reasoning_effort=<level> -s read-only -C <cwd> "<prompt>"` | `-s workspace-write` (confirm the exact sandbox value names with `codex exec --help` at build time) | `codex exec resume <id>` | `--json` events; `-o <file>` for the final message |
| `agy` | `agy --print "<prompt>" --model <id> --effort <level> --mode plan --output-format stream-json` | `--mode accept-edits` | `--conversation <id>` | stream-json |
| `opencode` | `opencode run "<prompt>" --format json --model <provider/model>` | add `--auto` | `--session <id>` | json |

Rules for all adapters:

- **Never pass `--bare` to `claude`** and fail the probe loudly if a plain `claude -p` stops using the subscription login (Anthropic has announced `--bare` will become the default for `-p`). The probe runs a one-word prompt daily and checks the reported auth mode.
- **Never use any "skip all permissions" flag** (`--dangerously-skip-permissions` and equivalents). Write access comes from the narrowest documented mode plus an explicit tool list.
- **Empty output is a failure.** `agy` in plan mode returns nothing and exits 0 when a tool is denied (seen in this planning session). An adapter that receives exit 0 with no assistant text reports `failed: empty_output`.
- The prompt is passed as an argument array to `spawn`, never through a shell string.
- `model.generate` jobs run in a new empty directory under `~/workspaces/.scratch/<jobId>` with no tools allowed, so the CLI behaves as a plain model.
- Each run is wrapped in the existing `tmux` + log discipline from `ops/mac-bridge/mac-bridge-exec` so the owner can attach and watch, and logs are redacted with the existing `redactBridgeLog`.
- `probe()` results feed Setup: installed, signed in, plan, models. Signing in is always done by the owner in a terminal; the bridge never handles a login.

Model identifiers the adapters accept come from a server-side table, not from free text, so a prompt cannot make the bridge start an arbitrary model.

## 5. Governor (8 GB rule)

- **Global agent limit: 2.** Counted across both zones and all engines, by process, not by job. The repo's constants say 3 (`MAX_CONCURRENT_MAC_AGENTS` in `lib/mac-bridge/policy.ts` and `MAC_GOVERNOR_MAX_AGENTS` in `ops/mac-bridge/mac-bridge-exec`); both change to 2.
- **Counts the owner's own sessions.** If he is running Claude Code or Codex by hand, those processes count. A job that would be the third waits in `queued` and the UI says "Waiting: 2 agents already running on the Mac mini".
- **Free-memory guard.** Keep the existing check (reclaimable memory at least 1,200 MB before starting an agent) and report the figure with every heartbeat.
- **One build at a time.** Keep the existing build lock.
- **Nothing heavy locally.** Keep `lib/worker/workload-policy.ts`: containers, video rendering and multi-tab browser crawls go to the Google Cloud VM.
- **The bridge itself** targets under 60 MB resident; the desktop app under 80 MB with the panel closed.

## 6. Policy on the Mac

Reuse and extend `lib/mac-bridge/policy.ts` (the policy module is compiled into both the server and the bridge, and the bridge enforces it again locally; the server's decision is never trusted alone).

| Zone | Default | Hard blocks (no approval can lift) | Needs approval |
|---|---|---|---|
| Workspace | Allow read and non-destructive commands inside `~/workspaces` | `sudo`, user management, keychain dumps, Tailscale changes, anything touching the owner's home, `.ssh`, `.env`, `osascript`, `launchctl` changes | `git push`, PR/issue/release actions, `rm`/`mv`, package publish or global install, network uploads |
| Personal | Home folder is in scope (Q7, D16). Reads and new-file writes under the home directory, outside protected paths, do not ask every time | Capturing a window of a denied app (password managers, banking, anything on the work-app list); typing into secure text fields; **any path on the protected list** (keychains, `~/.ssh`, `~/.gnupg`, credential and token files, `.env` / netrc, cloud-CLI config, browser profiles and cookie stores, password-manager data). A symlink that resolves into a protected path is also refused. No approval can lift these. | Deletes, overwrites and moves (hard floor, no "always allow"). Everything else that changes state. |

Local policy settings mirror Grok Bot's: **Ask every time**, **Always allow** (only for a named read-only action; never for delete, overwrite, move, send or purchase), **Never allow**. Sends, deletes, overwrites and moves cannot be set to Always allow.

### Protected paths (personal zone)

Hard-blocked, even with approval. The implementer should treat this as a starting list and extend it if a new credential store appears:

- Keychains: `~/Library/Keychains`, `/Library/Keychains`
- Secrets and keys: `~/.ssh`, `~/.gnupg`, `~/.netrc`, `~/.aws`, `~/.config/gcloud`, `~/.config/gh`, `~/.kube`, `~/.docker/config.json`
- Env and token files anywhere under the home folder whose names are `.env`, `.env.*`, `.npmrc`, or `credentials.json` / `application_default_credentials.json` in tool config directories
- Browser profiles and cookie stores under `~/Library/Application Support` for Chrome, Chromium, Arc, Brave, Firefox, Safari, Edge, and `~/Library/Cookies`
- Password-manager app data (1Password, Bitwarden, LastPass, KeePass and similar)

Destructive file changes go to an app-managed trash (`~/Library/Application Support/Assistant/Trash`, or the system Trash with a recorded bookmark) and an undo log the owner can reverse in the app for at least 30 days. "Delete forever" is a second, separate approval.

## 7. Bridge daemon packaging

- TypeScript, bundled to one file with the repo's existing worker build (`scripts/build-worker.ts`), run by Node under `launchd` as `botrunner`. New directory `bridge/` in the repo; shares `lib/mac-bridge/policy.ts`, `lib/worker/log-rotator.ts`, `lib/worker/health-server.ts`.
- `launchd` plist derived from `ops/launchd/com.assistant.queue-worker.plist`: restart on crash, loopback health endpoint, rotated logs. A separate Phase 2 plist, `ops/launchd/com.assistant.tick.plist`, calls `/api/cron/tick` every minute (D3) and can ship before this daemon exists; the daemon absorbs that timer in Phase 5.
- Configuration file holds only the server URL and the device id. No secrets on disk outside the Keychain.
- The old `scripts/mac-worker.ts` (which reads `POSTGRES_URL` on the Mac) is retired when the bridge ships.
- Update: `assistant-bridge update` pulls a signed release artifact from the app's own `/api/bridge/release` and verifies its signature before swapping. No auto-update without the owner pressing a button in Setup.

## 8. Desktop app (Assistant.app)

Swift 6, SwiftUI + AppKit, one target, no third-party runtime. New directory `desktop/` in the repo.

| Module | Responsibility | Apple API |
|---|---|---|
| `StatusItemController` | Menu-bar icon with states: idle, working, **observing**, needs approval, offline | `NSStatusItem` |
| `HotkeyManager` | One global shortcut to toggle the ask panel, a second to "ask about this window" | Carbon `RegisterEventHotKey` (no Accessibility permission needed for a plain hotkey) |
| `AskPanel` | Floating, non-activating panel: text box, model chip, attach-window button, last answer. "Open full chat" switches to the web view. | `NSPanel` |
| `ChatWebView` | Hosts the production web app, signed in once; shares nothing with Safari | `WKWebView` with a persistent, app-private data store |
| `BridgeClient` | Pairing, signed long-poll, job execution for the personal zone | `URLSession`, CryptoKit, Keychain Services |
| `ScreenContext` | Window picker and still capture; shows what will be sent before the first few sends | ScreenCaptureKit (`SCContentSharingPicker`, `SCScreenshotManager`) |
| `AppControl` | Read the accessibility tree of the frontmost app; press, type, choose menu items; open apps and files | `AXUIElement`, `NSWorkspace` |
| `FolderAccess` | Owner's home folder minus protected paths; all file jobs resolve against this, with trash and an undo log | security-scoped bookmark for the home directory |
| `Approvals` | Native notification with Approve / Deny; opens the approval card for anything that needs reading | `UNUserNotificationCenter` |
| `Permissions` | First-run checklist with live status for Screen Recording, Accessibility, Notifications, Login item | TCC status calls, `SMAppService` |
| `Governor` | Reports running agent processes and free memory to the shared governor | `sysctl`, process list |

Behaviour rules:

1. **The screen is never watched in the background.** A capture happens only when the owner presses the hotkey or the attach button, or approves a specific step of a running task. While a task has screen access the menu-bar icon shows the observing state and a thin border is drawn around the captured window.
2. **Window by default; whole-screen allowed.** The usual capture target is one window chosen with the system picker. Because the Mac mini is personal only (Q6), whole-screen capture may be offered. It still uses a preview, the denied-app list, a local work-data check and the observing indicator.
3. **Preview before send** for the first ten captures and whenever the window belongs to an app not seen before.
4. **Denied apps.** A bundle-id list (password managers, banking apps, the work-app list) is never captured or controlled.
5. **Text check before upload.** Window title and any text read from the accessibility tree pass through the Korn Ferry / restricted-data check; on a hit the capture is refused locally and nothing is uploaded.
6. **The app holds no model keys.** It sends context to the Vercel chat route and renders the stream; it never calls a model provider directly.
7. **Quit means quit.** Quitting the app stops the personal zone entirely. The workspace bridge is unaffected.

Signing and distribution: Developer ID signature and notarisation with the owner's Apple Developer account (Q5, yes). The same account is used if an iOS target is added later. No App Store build in Phase 6.

## 9. What is deliberately not in the desktop app

- No local model, no local vector store, no local database of conversations.
- No always-on screen recording, no clipboard history, no keystroke capture.
- No separate chat implementation: the conversation UI is the web app.
- No in-app login for Claude, ChatGPT or Google AI. Those are done in each vendor's own tool.

## 10. Retiring the old path

| Old | New | When |
|---|---|---|
| `macExec`, `macRunAgentCli` through Cloud Run relay → VM → Tailscale SSH (`lib/mac-bridge/client.ts`) | `shell.exec`, `agent.run` jobs | Switch the tools to the job channel in Phase 5; keep the old path behind a flag for two weeks; then remove `MAC_TAILSCALE_HOST` use and the `/mac-exec` relay endpoint |
| `scripts/mac-worker.ts` polling Postgres from the Mac | cloud executor (Phase 2) + bridge | Remove in Phase 5 |
| `MAX_CONCURRENT_MAC_AGENTS = 3` | 2 | Phase 5, first commit |
| `SupportedMacCli` includes `t3`, `copilot`, `cursor` | `claude`, `codex`, `agy`, `opencode` | Phase 5. `cursor` is removed outright (owner rule: no Cursor cloud agents; removing the local entry avoids any ambiguity). |

## 11. iOS later

The later iPhone and iPad app is for **natural native use**, instead of opening the web app in a browser. Same account, same chats, same approvals, same Mac mini. It is not in Phases 0–9.

### Package shape (must exist in Phase 6)

Create `desktop/AssistantKit` as a Swift Package with iOS and macOS destinations (SwiftUI, minimum versions to be chosen against the macOS 27 / iOS 27 SDKs at the start of Phase 6):

| Target | What it holds | Used by |
|---|---|---|
| `AssistantKit` | Signed API client, auth session, chat and approval models, streaming parser, voice session, push registration, locale / Turkish copy bindings | macOS app and later iOS app |
| `AssistantMac` | Menu bar, hotkeys, ask panel, ScreenCaptureKit, Accessibility, home-folder access, Keychain, `launchd` companion status | macOS only |
| `AssistantIOS` (later) | Phone/iPad navigation, widgets, share sheet, App Intents / Shortcuts, background push | iOS / iPadOS only |

The Phase 6 macOS app links `AssistantKit` + `AssistantMac`. The Phase 6 bar is that `AssistantKit` compiles for iOS in Xcode. An App Store listing, TestFlight and an iOS acceptance suite wait for the later phase.

### What iOS can and cannot do

- **Can:** sign in as the owner; chat and voice; see and answer approval cards; start or watch a cloud task; start a **remote** Mac mini job through the bridge (coding, a local file, a window capture if the desktop app is running); receive push when a routine, task or approval needs him; run an App Intent or Shortcut ("morning brief", "ask the assistant…", "run this on the Mac mini").
- **Cannot:** system-wide computer use on the phone or iPad (Apple does not allow a personal assistant to drive other apps the way Accessibility can on a Mac the owner sits at). No local Claude, Codex or `agy` processes. No home-folder access to the iPhone's files beyond what the user explicitly shares through the share sheet or a document picker.

### Push and App Intents

- APNs is registered through the cloud backend, not through the Mac mini. A background task, a routine or an approval creates a push on the server.
- App Intents / Shortcuts are thin clients: they call the same APIs as the app and must not embed keys.

## 12. Backend after native apps

Having macOS and iOS apps does not remove the cloud backend. The apps are clients. Something in the cloud has to keep running when the phone is locked, the Mac is busy, or neither app is open:

- the agent loop and task executor
- memory and workstreams
- the vault and provider keys (these never move onto a phone)
- schedule claims (Cloud Scheduler is the primary caller of `/api/cron/tick`; the Mac ticker is a backup only)
- Telegram
- push notification fan-out

| Host | Role |
|---|---|
| **Cloud Run + Cloud Scheduler** on the hawkeyedlion Ultra / welcome credits | **The planned backend**, including after native apps ship. Web UI may become optional or thin. (D1, D18, D19) |
| **Vercel Hobby** | Temporary host until the Cloud Run cut-over. No Vercel Pro. |
| **Vercel Pro** | Not required; only if the owner later chooses it. |
| **Mac mini alone** | **Not recommended.** Sleep, power loss or a busy 8 GB machine would take down chat, Telegram, schedules and push. The Mac stays the place for subscription CLIs, screen, files, and the on-device persona (D21). |

The iOS app always talks to this cloud backend. It never talks to the Mac mini except through jobs the backend already issued to the bridge.


## 13. Agent persona in the native apps

The shared Swift package hosts the on-device persona (D21, D22). Phase 6 ships a placeholder orb. Once [AVATAR_SPEC.md](AVATAR_SPEC.md) is signed off and Q10 is yes, the default runtime is hybrid: HEVC-with-alpha loops of the constellation wizard plus a realtime orb overlay (thinking / working indicator, voice amplitude). The desktop app and a later iOS target use the same component. Stay within the 8 GB Mac mini budget (pause when hidden; no real-time Veo for the face). Media previews (Imagen stills, Veo clips) are ordinary artifact views, separate from the persona.
