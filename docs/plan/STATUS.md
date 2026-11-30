# Redesign plan — session status

- **Status:** COMPLETE (updated 30 Nov 2026, evening, Europe/London)
- **Orchestrator of the first draft:** Claude Fable 5.2 (`claude-fable-5-2`), planning only
- **Later edits:** plan docs only, on `plan/redesign`, after the owner's answers and Ultra / Vertex / persona decisions
- **Branch:** `plan/redesign` (from `origin/main` at `12d6452`); contains `docs/plan/**` only
- **Started:** 2026-11-30 19:43 (Europe/London)
- **Scope kept:** no application code edited, no dependencies installed, no deploys, nothing committed to `main`

## Start here

[REDESIGN_PLAN.md](REDESIGN_PLAN.md). The first section is the whole plan on one page. Ultra mapping: [ULTRA_FIRST.md](ULTRA_FIRST.md).

## What changed after the first draft

Owner answers (20:36): no Vercel Pro; yes Claude Code on the Mac; no per-token Claude fallback; yes Apple Developer; no KF on the Mac screen; whole home folder with D16 safeguards.

Later the same evening:

- Native iOS is for natural iPhone use, not a web wrapper (D17).
- A cloud backend remains after native apps; **that backend is Cloud Run + Cloud Scheduler** (D1, D18). Q1 means "do not pay for Vercel Pro", not "stay on Vercel forever".
- **Ultra-first** (D19): route Ultra-covered options first; budget on Ultra 5x from December 2026.
- **Vertex Imagen and Veo** are the default media lane, with in-app previews (D20). Monthly credit coverage is expected from official GDP wording but must be verified in Phase 0.
- **Keep the AI SDK loop on Cloud Run.** Agent Engine / ADK is not the product runtime or UI (section 4.6).
- **On-device Muse-like persona** (D21), near-zero runtime cost.
- **Constellation wizard avatar** (D22, 21:59): [AVATAR_SPEC.md](AVATAR_SPEC.md) and [assets/avatar_reference.webp](assets/avatar_reference.webp). Hybrid runtime (pre-rendered loops + live orb). Q10 (rights) is open and blocks shipping the character. A placeholder orb ships first.

## Files written

| File | What it is |
|---|---|
| `REDESIGN_PLAN.md` | The plan |
| `ULTRA_FIRST.md` | Benefit-to-feature map and unverified items |
| `AVATAR_SPEC.md` | Constellation wizard: match targets, pipeline, runtime, rights |
| `assets/avatar_reference.webp` | Owner-supplied hero still (1600×1600) |
| `CURRENT_STATE_AUDIT.md` | Repo audit at `12d6452` |
| `BRIDGE_AND_DESKTOP_SPEC.md` | Mac bridge, desktop, iOS, backend, persona |
| `ACCEPTANCE_TESTS.md` | End-to-end tests with real providers |
| `DECISIONS.md` | D1–D21 |
| `OPEN_QUESTIONS.md` | Answered and assumed questions |
| `GROK_BOT_REFERENCE.md` | Grok Bot-level target |
| `research/*` | Repo audit, vendor facts, tests/ops |
| `STATUS.md` | This file |

## Blockers

None for the plan. Implementation has not started. Phase 0 still has to confirm credit linkage, live balances, Cloud Run timeout, and one Imagen + one short Veo charge. Q10 (source and rights for the wizard still) is open and blocks shipping the 3D character, not the placeholder orb or Phases 0–5. Q11 (name and voice) is optional.
