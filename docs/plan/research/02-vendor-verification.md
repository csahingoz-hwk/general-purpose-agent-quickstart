# Vendor fact check (30 Nov 2026)

**Produced by:** the orchestrating session (Claude Fable 5.2) using web search and direct page fetches. Not delegated.
**Status of each claim:** `OFFICIAL` = read on the vendor's own page on 30 Nov 2026. `SECONDARY` = only blogs / third-party write-ups found; verify before relying on it.

Every item here feeds a decision in [REDESIGN_PLAN.md](../REDESIGN_PLAN.md). Vendor terms change; re-check the linked page before implementing the phase that depends on it.

---

## 1. Claude through a subscription

Source: <https://code.claude.com/docs/en/legal-and-compliance> (section "Authentication and credential use") and <https://code.claude.com/docs/en/headless>.

| Claim | Status |
|---|---|
| OAuth sign-in "is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications." | OFFICIAL |
| "Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider." | OFFICIAL |
| "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens." | OFFICIAL |
| The page does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". | OFFICIAL |
| "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." | OFFICIAL |
| `claude -p` (non-interactive) uses the subscription login **unless** `--bare` is passed. "In bare mode, Claude Code never reads OAuth credentials or the system keychain." | OFFICIAL |
| "`--bare` is the recommended mode for scripted and SDK calls that don't need hooks, and will become the default for `-p` in a future release." | OFFICIAL |
| Early-2026 reports that subscription OAuth was blocked in third-party tools (enforcement from January, wider cut-off around April). | SECONDARY |

**What this means for the design**

- The Vercel app must **never** hold, proxy or refresh a Claude subscription token. No "Sign in with Claude" in the web app.
- The only subscription path is: the product owner signs in himself, once, in the unmodified `claude` binary on his Mac mini; the local bridge then starts that binary as a child process (`claude -p … --output-format stream-json`) for his own single-user tasks.
- That is the owner using Claude Code on his own machine. It is a reasonable reading of the page, but it is **not explicitly blessed for an always-on personal app**, and limits "assume ordinary, individual usage". Treat it as allowed-but-watch: keep volume modest, never run it for anyone else, and keep a non-Claude fallback for every Claude-routed job.
- When `--bare` becomes the default for `-p`, a plain `claude -p` will stop using the subscription. The bridge must pin its invocation (and test for it) so this change is noticed on the day it lands, not silently turned into failures.
- The API route (Console key, or Claude on Google Cloud) is the officially recommended path for apps. It is per-token, so it conflicts with the "no per-token where a subscription exists" rule and stays off unless the owner opts in.

Claude model IDs and list prices (from the Claude API reference bundled with Claude Code, cached 3 Nov 2026): `claude-opus-5-5` $4 / $20 per million tokens in/out, `claude-sonnet-5-5` $2 / $10, `claude-haiku-5-5` $0.10 / $0.50, `claude-fable-5-2` $8 / $40. Opus 5.5 supports up to 128K output tokens.

## 2. Claude on Google Cloud, paid from Google credits

| Claim | Status |
|---|---|
| Claude models are served on Vertex AI (now branded Gemini Enterprise Agent Platform) under the bare model ID, e.g. `claude-opus-5-5`, authenticated with Google credentials, no Anthropic key. | OFFICIAL (Anthropic SDK reference) |
| Partner models such as Claude are excluded from the Google Cloud free-trial credit. | SECONDARY, majority view; a minority of blogs say the opposite |
| Whether the monthly Google AI Pro/Ultra developer credit can pay for partner models. | **UNVERIFIED** |

**Design consequence:** do not assume Google credit pays for Claude. Keep "Claude on Vertex" as an optional lane, disabled until the owner checks one small real invoice line. See open question Q3 in the plan.

## 3. GPT through ChatGPT / Codex

Source: <https://learn.chatgpt.com/docs/pricing> (redirect target of `developers.openai.com/codex/pricing`).

| Claim | Status |
|---|---|
| "ChatGPT Work and Codex are included in your ChatGPT Free, Go, Plus, Pro, Business, Edu, or Enterprise plan." | OFFICIAL |
| The plan feature table lists "Codex SDK, `codex exec`, and scriptable workflows" under access and surfaces. Which plans include it could not be read reliably from the table. | OFFICIAL, partly unread |
| Plus has an allowance per five-hour window plus possible weekly limits; Pro has no five-hour limit at present. | OFFICIAL |
| "API-key sessions use separate API pricing, not your ChatGPT allowance." | OFFICIAL |

**Design consequence:** GPT is reached only through the `codex` CLI on the Mac mini, signed in with the owner's ChatGPT account (`codex exec`). No OpenAI API key in Vercel. Installed here: `codex-cli 0.172.0`.

## 4. GitHub Copilot

| Claim | Status |
|---|---|
| GitHub moved Copilot to usage-based billing on 1 June 2026; premium-request multipliers only still apply to people who stayed on an older annual plan. | OFFICIAL (docs.github.com titles and snippets), details SECONDARY |
| Opus-class models carry very high multipliers (15x to 27x reported). | SECONDARY |

**Design consequence:** Copilot is no longer a clean "flat subscription". Keep it exactly where the owner wants it: Claude Haiku as the automatic fallback only. Never route Opus or agent loops through Copilot. Show Copilot usage in Setup so a surprise bill is visible.

## 5. Google AI Ultra and Google Cloud credit

Sources: <https://blog.google/innovation-and-ai/technology/developers-tools/google-cloud-credits-gdp-ai-studio/>, <https://one.google.com/about/google-ai-plans/>.

| Claim | Status |
|---|---|
| AI Pro / Ultra subscribers get a monthly Google Cloud credit that "scales with your AI plan tier", claimed in AI Studio through a Google Developer Program profile. | OFFICIAL |
| The credit is used "straight toward Gemini API usage" after any in-AI-Studio subscription quota runs out; Cloud billing needs "a $5 minimum prepayment and balance" to draw down promotional credit. | OFFICIAL |
| Each monthly credit is "valid for 12 months from issue" and grants stack. Only the primary subscriber can use them. | OFFICIAL |
| Amount: $40 a month on the 5x Ultra tier, $100 on the 20x tier. | SECONDARY (the repo's own notes also say $40) |
| The credit applies to Vertex AI as well as the Gemini API. | SECONDARY (the repo is already running Vertex on this billing account, which is practical evidence) |

**Design consequence:** the Gemini app subscription does not make API calls free. API use is paid from the monthly credit and then from the card. This is why "usage tracking on the Google Cloud side" must be a first-class Setup item, and why anything token-hungry (Managed Agents, video) needs approval.

## 6. Google AI Studio Managed Agents

Sources: <https://aistudio.google.com/docs/agents> (redirect target of `ai.google.dev/gemini-api/docs/agents`), <https://blog.google/innovation-and-ai/technology/developers-tools/managed-agents-gemini-api/>.

| Claim | Status |
|---|---|
| "Managed agents are in Public Preview." | OFFICIAL |
| One API call starts an Ubuntu sandbox (Python 3.12, Node 22) where the agent runs code, manages files and browses. Agents named: the Antigravity agent (built on Gemini 4 Hydrogen) and Deep Research. | OFFICIAL |
| Model inference is billed at standard Gemini list rates including intermediate reasoning; one interaction "typically" uses 100k to 3M tokens. | OFFICIAL |
| Sandbox compute "is not billed during the preview". | OFFICIAL |
| Environments are "permanently deleted after 7 days of inactivity"; idle VMs stop and cold-start on the next request. Up to 1,000 managed agents per account. | OFFICIAL |
| Outbound network is unrestricted by default; an allowlist can restrict it. Credentials are stored as managed secrets. | OFFICIAL |
| A similar product on Google Cloud (Agent Platform) bills sandbox compute per vCPU-hour and GiB-hour. | OFFICIAL (pricing page snippet) |
| MCP / function-calling support, data-retention terms, regions. | Not stated on the page read |

**Position:** optional sandbox tool only. See section 12 of the plan.

## 7. Vercel limits

Source: <https://vercel.com/docs/functions/limitations> (last updated 24 Aug 2026).

| Claim | Status |
|---|---|
| Max function duration with Fluid compute: Hobby 300 s; Pro and Enterprise 300 s default, 800 s maximum, 1800 s extended (beta). | OFFICIAL |
| Request body 4.5 MB by default; non-streamed response body 4.5 MB; streamed responses exempt. | OFFICIAL |
| "For workloads that require unlimited execution time, use Vercel Workflows". Workflows reached general availability in April 2026. | OFFICIAL / SECONDARY for the GA date |

| Cron jobs: Hobby "once per day" with per-hour precision (±59 min); Pro and Enterprise "once per minute". More frequent expressions fail deployment on Hobby. (<https://vercel.com/docs/cron-jobs/usage-and-pricing>, updated 15 Jul 2026) | OFFICIAL |
| "Cron Jobs are a legacy feature and will be migrated to Schedules"; Schedules add time zones and can be created at run time. Details of Schedules were not read. | OFFICIAL (existence only) |

**Design consequence:** the current `maxDuration = 180` is below even the Hobby ceiling. Long jobs should not hold an HTTP request open at all; they should become tasks.

## 8. Desktop shell facts

| Claim | Status |
|---|---|
| Tauri 2 has first-party tray and global-shortcut plugins; windows use the system WKWebView on macOS. | SECONDARY (several consistent guides) |
| Idle memory: Tauri roughly 40 to 80 MB against 150 to 400 MB for Electron; one test found them close (142 MB vs 149 MB). On macOS, Electron renderers used about twice the memory of WKWebView for the same window. | SECONDARY, inconsistent |
| Meta's Muse for Mac (Sept 2026) lives in the menu bar and dock, is summoned by a shortcut, only views the screen while a task is active and shows an indicator while observing or controlling. | SECONDARY (TechCrunch and others) |
| This Mac mini: Apple M1, 8 GB, 8 cores, macOS 27.0.1. Swift 6.4 toolchain is installed; Rust is **not** installed. | Measured on the machine |

## 9. Local agent CLIs on this Mac mini

Measured on the machine on 30 Nov 2026: `claude 2.1.332`, `codex-cli 0.172.0`, `agy 1.5.20`, `opencode 2.4.1`, `GitHub Copilot CLI 1.0.109`, `tailscale 1.104.7`, Node 25.8.1.

| Claim | Status |
|---|---|
| `claude -p` supports `--output-format stream-json`, `--resume <session>`, `--permission-mode`, `--allowedTools`, `--mcp-config`, `--permission-prompts none`. | OFFICIAL |
| `codex exec` supports `--json`, `-m/--model`, `-s/--sandbox`, `-C/--cd`, `-o/--output-last-message`, `--output-schema`, `--ephemeral`, and `codex exec resume <id>`. | Machine (`codex exec --help`) |
| `agy` supports `--print`, `--output-format text\|json\|stream-json`, `--input-format`, `--model`, `--effort low\|medium\|high\|xhigh\|max`, `--mode accept-edits\|auto\|plan`, `--conversation <id>`, `--print-timeout`, `--add-dir`. | Machine (`agy --help`) |
| `opencode run` supports `--format default\|json`, `--session <id>`, `--model provider/model`, `--auto`, `--worktree`. | Machine (`opencode run --help`) |
| Agent Client Protocol (ACP) is a JSON-RPC standard from Zed; opencode speaks it natively, Claude Code and Codex through adapter packages. | SECONDARY |
| `agy -p` in read-only plan mode auto-denies any shell command when headless and then returns **no output** with exit code 0. | Observed in this session (first research job) |

**Design consequence:** the bridge should start with one thin adapter per CLI over each tool's own documented headless mode, and treat "exit 0 with empty output" as a failure.

## 10. Grok Bot reference behaviour

Sources: <https://docs.grok.com/grok-bot/skills-routines-and-automations>, `/approvals-security-and-privacy`, `/computer-and-apps` (redirect targets of `docs.x.ai/grok-bot/...`).

Used as the yardstick for "Grok Bot-level". Details are in [GROK_BOT_REFERENCE.md](../GROK_BOT_REFERENCE.md).
