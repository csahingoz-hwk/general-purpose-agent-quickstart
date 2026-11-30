# Redesign plan — session status

- **Status:** COMPLETE
- **Orchestrator:** Claude Fable 5.2 (`claude-fable-5-2`), planning only
- **Branch:** `plan/redesign` (from `origin/main` at `12d6452`); contains `docs/plan/**` only
- **Started:** 2026-11-30 19:43 (Europe/London) · **Finished:** 2026-11-30 20:15
- **Scope kept:** no application code edited, no dependencies installed, no deploys, no Vercel changes, nothing committed to `main`

## Start here

[REDESIGN_PLAN.md](REDESIGN_PLAN.md). The first section is the whole plan on one page.

## Files written

| File | What it is | Author |
|---|---|---|
| `REDESIGN_PLAN.md` | The plan: findings, gap analysis, architecture, model routing, security model, phased roadmap, risks, Managed Agents position, open questions | Orchestrator |
| `CURRENT_STATE_AUDIT.md` | Judged audit of the repo at `12d6452`, with hand-checked findings marked | Orchestrator |
| `BRIDGE_AND_DESKTOP_SPEC.md` | Mac bridge protocol, engine adapters, governor, desktop app modules | Orchestrator |
| `ACCEPTANCE_TESTS.md` | End-to-end tests with real providers, per phase | Orchestrator |
| `DECISIONS.md` | Fifteen decisions with reasons and rejected alternatives | Orchestrator |
| `OPEN_QUESTIONS.md` | Nine questions for the product owner, each with a recommended answer | Orchestrator |
| `GROK_BOT_REFERENCE.md` | What "Grok Bot-level" means, from xAI's own documentation | Orchestrator (web fetch) |
| `research/01-repo-capability-audit.md` | Line-level capability inventory | Delegate: Gemini 4 Hydrogen (`hydrogen`, xhigh); reviewed and corrected |
| `research/02-vendor-verification.md` | Vendor facts with official / secondary labels and sources | Orchestrator (web search and page fetch) |
| `research/03-tests-and-ops-inventory.md` | Tests, CI, build pipeline, ops scripts | Delegate: Gemini 4 Hydrogen (`hydrogen`, xhigh); reviewed |
| `STATUS.md` | This file | Orchestrator |

## Research jobs

One `delegate.sh` job ran at a time. No fallback engine (`haiku`, `terra`) was needed. Gemini 3.8 Flash and `neon` were not used.

| # | Output | Engine | Result |
|---|---|---|---|
| 1a | `research/01-repo-capability-audit.md` | hydrogen xhigh | **Failed** in 12 s. Headless read-only mode denied a shell command and returned empty output with exit code 0 |
| 1b | same | hydrogen xhigh, prompt changed to forbid shell tools | Done in 1,032 s. Six claims spot-checked: five confirmed, one wrong file path corrected |
| 2 | `research/02-vendor-verification.md` | not delegated | Done by the orchestrator, because each claim needed checking against the vendor's own page |
| 3 | `research/03-tests-and-ops-inventory.md` | hydrogen xhigh | Done in 407 s, first attempt |

## What was verified and what was not

- **Verified by reading code:** the findings marked ✔ in `CURRENT_STATE_AUDIT.md`, including the two that reshape the plan: background tasks never execute, and each Gemini call is cut off 35 or 55 seconds after it starts.
- **Verified on vendor pages (30 Nov 2026):** Anthropic's rules on subscription sign-in, `claude -p` and `--bare`; Codex inclusion in ChatGPT plans; Google AI Studio Managed Agents status and billing; Google developer credit terms; Vercel duration and cron limits.
- **Verified on the Mac mini:** installed CLI versions and their headless flags, Xcode and Swift present, Rust absent, 8 GB / 8 cores, `botrunner` account present, Tailscale link up.
- **Not verified:** production environment settings and logs (no access in this session); whether Google credit pays for Claude on Google Cloud; whether `agy` draws on the AI Ultra plan or on Cloud credit; Gemini 4's real maximum output; Vercel Workflows pricing and its fit with the repo's custom model adapter. Each is flagged where it is used and assigned to a phase.

## Notes for whoever runs the next session

- `delegate.sh hydrogen` in read-only mode cannot run shell commands and cannot list directories. Say so in the prompt and pass file lists in; otherwise it returns nothing and still exits 0. `--write` would avoid this by skipping all permission checks, which is not appropriate for a read-only job and was not used.
- The delegated audit quoted two personal email addresses and a billing account id from source. They were redacted in the research file; they are still in the repo's source and Phase 3 and Phase 4 remove them.

## Blockers

None for the plan. Implementation is blocked on Q1 (Vercel plan) for Phase 2 and Q2 (Claude subscription use) for Phase 5; see `OPEN_QUESTIONS.md`.
