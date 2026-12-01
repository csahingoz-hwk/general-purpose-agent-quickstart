# Phase 3 report — Model picker and Setup hub (BSB-38)

Branch `feat/phase-3-model-picker-setup`, based on `origin/feat/phase-2-background-work` (Phase 2, not merged). Same rules as before: no migration run, no `pnpm build`, no database, no deploy, no Vercel env change. Migration **files** only.

## In plain words

- **Each chat now has its own model and its own "thinking" level.** The picker under the message box has two groups: *Runs in the cloud* (Auto, Gemini 4 Hydrogen, Gemini 4 Neon — "Google Cloud credit") and *Runs on your Mac mini* (Claude Opus/Sonnet 5.5 — "Your Claude subscription — needs Mac mini online"; GPT-6.2 Sol / 6.1 Terra — "Your ChatGPT plan — needs Mac mini online"). The Mac entries are greyed out with "Needs Mac mini" and a **Connect** button that opens the Devices row in Setup. A note at the bottom says that if Google Cloud fails, Claude Haiku answers instead, paid by your Copilot subscription, and that the reply says so. The choice is saved on the chat, so it is still there after a reload and on another device. A new chat starts from the last model you picked (or from the active teammate's model).
- **If you pick a model, that model is used.** Picking Hydrogen with low thinking keeps Hydrogen with low thinking, even for a "research and compare" question. Only Auto still moves hard questions up to Neon.
- **Background tasks and routines have their own model too.** "Do this in the background on Neon, high effort" stores Neon and high on the task, and the task uses them. Each routine on the Routines page has a picker, and its next run uses it. The Tasks page shows each task's model.
- **The assistant tells the truth about Claude and GPT.** Ask "Can you use Claude?" / "Claude kullanabilir misin?" and the reply comes with a card that says Claude isn't available yet and why, plus an *Open Setup* button. The assistant is also told Claude/GPT are "not connected", so it says no. If a chat was saved on Claude, the reply comes from Auto straight away and its badge says "Claude Opus 5.5 needs the Mac mini — answered by Gemini 4 Hydrogen".
- **Setup is rebuilt** into five sections: *Models*, *You connect* (Gmail, Calendar, Drive, GitHub — each with Connect), *Set up for you* (database, vault, fast memory, files, schedule, Firecrawl, Telegram, voice, cloud computer), *Devices* (Mac mini) and *Usage*. Each row has a status (Ready / Action needed / Optional / Coming later), says in plain words what is missing, names the missing setting (name only, never its value) and gives a link.
- **Usage** shows what Google Cloud spent this month and what is left in the budget (when the billing export is connected), with a link to the billing page. If it isn't connected yet, the row says so and names the two settings needed. A row recommends a **budget alert**, which only sends an email and never stops anything. A table shows tokens per model and who pays for each.
- **No budgets inside the app (D8).** The app no longer "reserves" money before a call. The media $0.04 / $0.35 reservation is gone, so is the "spend cap exceeded" status and the "$x reserved" badge. Nothing in the app can stop a reply because of its own counters. The `AI_MONTHLY_ALLOWANCE_USD` cap was already removed from the code before this phase; no code reads that variable. **You can delete `AI_MONTHLY_ALLOWANCE_USD` from Vercel whenever you like** (I did not touch any Vercel variable).
- **Teammates (bots)** can have any picker model as their default (it was Hydrogen/Neon only). The old database default, a retired model name, becomes Auto.
- **Housekeeping.** Billing-account and project numbers are gone from source code and comments, and the app no longer has a built-in billing account. Images and videos are now recorded under the model that actually made them.

## What changed (technical)

| Area | Files |
|---|---|
| Catalogue (§5.1) | `lib/ai/catalog/index.ts` (entries, lanes, payer, efforts, surfaces), `availability.ts` (`available` / `reason` / `connectHref`), `ask.ts` (EN/TR "can you use X?") |
| `/api/models` | returns every entry plus the older `models` / `defaultModelId` shape |
| Per-chat choice | `Chat.modelId/effort/botSlug` (`lib/db/schema.ts`, migration `0010_phase3_chat_model.sql`), `selectedEffort` in `app/(chat)/api/chat/schema.ts`, saved in the chat route + `saveChatModelSettings` server action, returned by `/api/messages`, applied in `hooks/use-active-chat.tsx` |
| Picker UI | `components/chat/model-picker.tsx` (groups, payer line, greyed reason + Connect, effort menu), `components/ai-elements/model-selector.tsx`, `components/chat/model-connect-card.tsx`, badge text in `components/chat/message.tsx` |
| Explicit choice | `resolveTurnModelAndEffort({ explicitChoice })` in `lib/ai/escalation.ts` |
| Mac fallback | `resolveUnavailableChoice` → Auto plus `data-model-used.unavailableReason`. Copilot fallback badge text moved to `lib/ui-copy.ts` |
| Manifest | `model_mac_claude`, `model_mac_codex` (not connected, link to `/setup#setup-mac_mini`) |
| Tasks | `BackgroundTask.effort` read and written (`lib/tasks/runner.ts`), `delegateTask` `model` / `effort` (defaults to the chat's), executor passes the effort, routine claim carries `CronJob.modelId/effort`, `PATCH /api/schedules/[id]` accepts `modelId` / `effort`, pickers on Routines, model shown on Tasks |
| Setup hub | `lib/setup-hub.ts` (pure, browser-safe builder), `components/setup/setup-hub.tsx`, `app/(chat)/setup/page.tsx`, `app/api/setup-status/route.ts` (adds `sections`, keeps `items`) |
| Billing | `lib/billing/vertex-cloud-usage.ts`: no default account, `budgetAlertConfigured`, `exportVarsMissing`, `buildBudgetAlertUrl` |
| D8 | `UsageLedger.reserve` → `begin` (no amount), `reserveCost` deleted, media reservation / `spend_cap_exceeded` / badge removed. `ModelUsage.reservedUsd` is written as a constant 0 (legacy NOT NULL column, never read); 0010 gives it `DEFAULT 0` |
| Bots | `sanitizeBotDefaultModel`, `/api/bots` accepts any chat-pickable id, Teammates select lists the catalogue |
| Copy | about 150 new keys in `lib/ui-copy.ts`, EN + TR |

Migration `0010` (files only, **not run**). It adds the three `Chat` columns (`IF NOT EXISTS`) and, guarded with `to_regclass`, does three things: sets `BotProfile.defaultModel` to default `'auto'` and rewrites retired names; copies `ChatBotBinding.botSlug` onto `Chat`; sets `ModelUsage.reservedUsd` to `DEFAULT 0`. Apply it to the preview Neon branch first.

## Results

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | pass |
| `pnpm check` (biome, 483 files) | pass |
| `pnpm test:security` (`.vercel/` moved aside and restored) | **358 / 358 pass** (was 342) |
| `scripts/acceptance/phase3-pglite-check.ts` (throwaway in-memory Postgres) | **pass**: migrations 0000–0010 on a fresh DB; two chats keep different model and effort; 0010 re-applied twice; BotProfile default `'auto'`; binding copied; `reservedUsd` default 0 |
| `scripts/acceptance/phase3-screens.ts` (Playwright, real components, fake inputs) | **pass**: 8 views × EN/TR × desktop/390 px, no page errors, no horizontal overflow |

New tests (`tests/security/phase3-model-picker-setup.test.ts`, 16 tests):

| Test | Proves | Result |
|---|---|---|
| Catalogue rules | no entry or runtime id is `gemini-3.8-flash` or any 3.x model; Copilot Haiku never pickable; Claude/GPT are Mac + subscription only; no per-token billing | pass |
| Effort normalisation | Auto has none; defaults per model; bad values fall back | pass |
| `/api/models` availability | every entry has `available` / `reason` / `connectHref`; Mac lanes are `needs_mac` → `/setup#setup-mac_mini`; Vertex off → `vertex_not_configured`; Haiku is `fallback_only` | pass |
| Mac choice falls back | Opus → Auto with reason; route writes `unavailableReason` | pass |
| Picker groups EN/TR | group order, payer text, "Needs Mac mini" / "Mac mini gerekli", fallback note, tasks-only agent | pass |
| Persistence | `selectedEffort` accepted / bad value rejected; schema columns; 0010 + journal; route saves on first turn and on change; server action owner-checked; `/api/messages` returns model + effort; hook reads and sends them | pass |
| Explicit choice (A3.9) | Hydrogen-low stays Hydrogen-low on a research question; Neon xhigh kept; Auto still escalates | pass |
| "Can you use Claude?" (A3.3) | EN + TR detection; no card once the Mac is online; manifest says not connected; route writes the card | pass |
| Setup sections | five sections, the planned rows, four Connect actions | pass |
| Setup A3.4 | without `FIRECRAWL_API_KEY` the row is *action needed* and names the variable; with it, *ready*; env re-read on every request | pass |
| Setup usage A3.6 | spend + remaining + billing link; "not connected" names both billing vars; budget alert ready / missing / unknown; copy says "never stops" | pass |
| EN/TR completeness | dictionary has no missing or empty keys; every picker, reason, effort and Setup-row key in every state exists in both languages; Turkish letters present; no mojibake | pass |
| D8 code search (A3.7) | no `AI_MONTHLY_ALLOWANCE_USD`, `reserveUsd`, `reserveCost`, `*_RESERVE_USD`, `spend_cap_exceeded` or `reservationId` in lib/app/components/hooks; `reservedUsd` only as the ledger's constant 0 and the schema DDL | pass |
| D8 ledger | 25 calls recorded with no amount, none rejected | pass |
| Per-task (A3.2) | "on Neon, high" is stored on the task; with no model named, the task inherits the chat's; Claude task → Mac runtime; routine run carries the routine's model/effort; executor passes effort | pass |
| Housekeeping | no billing-account or project id in app source | pass |

Changed existing tests: fake ledgers use `begin`; media / web-search tests assert that nothing is reserved; Setup source-scan tests now look at the new hub component; the manifest id list includes the two Mac model entries.

Screenshots (`scripts/acceptance/out/phase3/`, git-ignored): `picker-{en,tr}-{desktop,390}-open.png`, `…-effort.png`, `setup-{en,tr}-{desktop,390}.png`, plus `checks.json`. A dev server could not render the real pages without a database and a session, so the screenshots come from a harness (as in Phase 1). It uses the **real** picker, Connect card and Setup components, and the same pure builders the server uses, with fake inputs (Firecrawl missing, Drive switched off, billing not connected). In the harness the primary-coloured "Connect" button for GitHub looks plain: the accent colour comes from the bot theme that the app sets on `<html>`, and the harness doesn't set it.

The harness build caught a real bug: the client Setup page was pulling server-only code into the browser bundle. That would have broken the build. Fixed by moving the hub builder to `lib/setup-hub.ts`.

## Real Vertex calls

One probe of **Gemini 4 Carbon** as a text model (`scripts/acceptance/phase3-carbon-probe.ts`). It ran at 12:26 and again at 12:51 UTC and returned **429 RESOURCE_EXHAUSTED** both times (2 calls each). I backed off and did not retry further. Because Carbon is not verified for chat and its output limit is unknown, it is **not in the picker**. It stays in the media module for video understanding.

## Not done / needs follow-up

- **Scope item 1 (legacy OpenAI / Groq / Gateway branches + sdk7 fixture)** — not done. The fixture paths are untouched; the new choice logic is skipped in fixture mode. `pnpm test:sdk7-integration` was **not run** (it isn't in the required check list); run it before merge.
- **Scope item 8 (language debt)**: partly done. Done: the Turkish billing summary in `/api/setup-status`, the Copilot badge, the Teammates model select and the routine model label. Not done: the remaining hardcoded English on the Skills and Routines pages ("Test run", "Pause", "Next window", …).
- **Not exercised end to end**: saving and reloading a choice against a real database and browser (A3.1 on two devices), a real `delegateTask` run on Neon/high (A3.2), the forced Vertex failure → Haiku (A3.5, existing code path), Setup against live billing (A3.6). All need the preview database and deploy.
- A3.8 (no `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` on preview) needs a look at the Vercel variable names. No code reads `ANTHROPIC_API_KEY`; `OPENAI_API_KEY` is still read only by the sdk7 fixture path (scope item 1).
- The Mac bridge does not exist (Phase 5), so `isMacModelBridgeOnline()` is always false. A Mac-lane **task** fails at once with the existing "needs the Mac mini" reason rather than waiting.
- Old `items` checklist is still returned by `/api/setup-status` for the Usage and Routines pages.
- Owner can delete the `AI_MONTHLY_ALLOWANCE_USD` Vercel variable (nothing reads it).

To re-run:

```
pnpm exec tsx scripts/acceptance/phase3-screens.ts
node /tmp/pglite-check/server.mjs &  pnpm exec tsx scripts/acceptance/phase3-pglite-check.ts
pnpm exec tsx scripts/acceptance/phase3-carbon-probe.ts   # 2 tiny Vertex calls
```
