# Ultra-first: making the most of Google AI Ultra

Supporting document for [REDESIGN_PLAN.md](REDESIGN_PLAN.md). Design principle **D19**. Sources: the owner's Google AI Ultra benefits notes (verified 16 November 2026; re-check prices, quotas and credit balances at implementation, or if more than about three months have passed) and [research/02-vendor-verification.md](research/02-vendor-verification.md).

No billing-account identifiers, API keys or login emails are written here.

## Principle

Route every job through an **Ultra-covered** option first. Use Claude or GPT on the Mac mini only as a secondary choice (HTML and design still prefer Claude Opus when the Mac is online, because of the owner's quality rule). Do not propose a new paid service when Ultra can do the job. Plan budgets on the **Ultra 5x** tier from December 2026.

The Gemini app subscription itself does not pay for API calls. API, Vertex, Cloud Run, AI Studio and Gemini Live API usage draw on the **monthly GenAI / Cloud credit**, and only if the Google Cloud project is linked to the billing account that holds that credit. Unlinked projects charge the card. This linkage is **not verified in this planning session** and is a Phase 0 check.

## Credits and tiers (as of 16 Nov 2026)

| Item | What we know | Status |
|---|---|---|
| Account | Google AI Ultra on the hawkeyedlion Google account | Known |
| Tier | 20x in November 2026; **plan budgets on Ultra 5x from December 2026** | From the benefits notes; re-check if the tier changes |
| Ultra 5x (UK) | £79.99/mo; about **$40/mo** Cloud / Developer Program credit; 1,000 Colab compute units; 10,000 Flow credits; 5x Antigravity (`agy`) quota | Benefits notes, 16 Nov 2026 |
| Ultra 20x (UK) | £189.99/mo; about $100/mo credit; 2,000 Colab units; 25,000 Flow credits; 20x `agy` | Same notes; do not budget as if this continues |
| Monthly Cloud credit | Claimed in Google Builders Hub ("monthly Gen AI & Cloud credits"). Each grant lasts 12 months and rolls over. Scope seen on the credit: **all of Google Cloud Platform and Google Maps APIs** — includes Compute Engine, Cloud Run, Firebase, Gemini API / AI Studio, Agent Platform | Benefits notes |
| Welcome (Free Trial) credit | ₺14,951.03 as of 16 Nov 2026, ends **11 Feb 2027**. Intended for Cloud infrastructure (Cloud Run, Scheduler, storage). The Free Trial billing account must be upgraded to paid before that date if we want the Ultra monthly credit to keep applying | Benefits notes; **re-check the live balance** |
| Gemini token spend | Comes from the monthly Ultra credit, not from the welcome credit, and only on a linked project | Benefits notes; confirm in Phase 0 |
| Korn Ferry | Never stored or processed with this Ultra account, this Cloud project, Colab, `agy`, Drive, or related tools | Owner rule |

## Benefit → app feature map

| Ultra benefit | How the app uses it | Phase | Verified? |
|---|---|---|---|
| Monthly GenAI / Cloud credit | **Default model lane:** Gemini 4 Hydrogen and Neon through Vertex (already in the repo). Everyday chat, tools, research, auto review, Telegram. | 1, 3 | Vertex path is in the code. Credit linkage **unverified** |
| Same credit | **Optional sandbox:** AI Studio Managed Agents / Deep Research-style runs as one approved tool (`runInGoogleSandbox`), off by default, asks every time because a run can use 100k–3M tokens | 9 | Product is public preview (vendor, 30 Nov 2026). Billing via credit is expected if the project is linked; **confirm** |
| Antigravity (`agy`) | **Default coding lane** on the Mac bridge (`mac-agy`), Neon/Hydrogen at high effort. Two-agent cap still applies | 5 | `agy` is installed on the Mac (machine). Whether a given run draws the Ultra allowance or the Cloud credit is **unverified**; check both usage views after one task |
| Colab Pro+ compute, **L4** GPUs | Heavy GPU jobs the Mac mini cannot do: Blender renders, longer Veo/media jobs, notebooks. Never T4. A "run on Colab" path, not the chat backend | 8 | Units: 1,000/mo on 5x. L4 availability on the owner's Colab is assumed from current practice; re-check |
| Flow credits + Veo | **In-app default is Vertex Veo**, not Flow. Flow credits stay for work the owner does in Flow itself. Vertex Veo is a Cloud SKU and does not spend Flow credits. | 8 | Flow credit sizes from the benefits notes. Vertex vs Flow billing: official pricing vs Flow product pages, 30 Nov 2026 |
| Imagen and Veo on Vertex | **Default media lane** in the app and on iOS/macOS, with in-app previews (D20). Official list prices 30 Nov 2026: Imagen 4 Fast $0.02 / Imagen 4 $0.04 / Imagen 4 Ultra $0.06 per image; Veo 3.1 family from $0.03–$0.40 per published "count" (confirm whether a count is a second in Phase 0). | 8 | **Coverage expected but not named on the monthly Ultra credit page.** Official GDP FAQ (9 Nov 2026): monthly credit applies to Google Cloud and Gemini Enterprise Agent Platform, "any eligible" product, subject to Discount Exclusions. A *legacy* GenAI credit on the same FAQ explicitly names Imagen and Veo. Phase 0 must generate one image and one short video and confirm Billing → Credits. Do not use the welcome credit for media. Sources: [GDP benefits FAQ](https://developers.google.com/profile/help/benefits), [Vertex media pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing) |
| Gemini Live | Live voice in the app. The Gemini *app* voice is included in Ultra; the **Live API bills the Cloud credit** (benefits notes). Keep `gemini-3.8-live` until a Gemini 4 live model exists (Q9); never 3.8 Flash. Official docs on 30 Nov 2026 list `gemini-3.8-live` as GA and no Gemini 4 live model. | 8 | Live API billing: benefits notes. Gemini 4 Live: **unverified** / not listed. Source: [Live API](https://cloud.google.com/vertex-ai/generative-ai/docs/live-api) |
| Agent Engine / ADK | **Not the product runtime or UI.** Everyday turns stay on our AI SDK loop on Cloud Run. Optional later tools: Memory Bank, Code Execution. Managed Agents remain Phase 9, off by default. | 4.6, 9 | Official platform exists (30 Nov 2026). Rewriting the loop is rejected for now; see REDESIGN_PLAN section 4.6 |
| On-device persona | Muse-like animation in the native apps (D21). Near-zero runtime cost. Optional Veo clips only. | 6, 8 | Not an Ultra bill except optional clips |
| Deep Research | A research-task mode that uses Google's deep-research / Managed Agents path when the owner asks for a long, cited investigation | 9 / later | Official third-party API **unverified**. Do not fake a "Deep Research" label on an ordinary Neon task |
| 30 TB Google storage (Drive) | Artifact and media store for generated HTML, images, video and exports, in a dedicated folder on the hawkeyedlion Drive, through the Drive connector the owner connects himself | 7–8 | That Ultra includes a large Drive quota is treated as an Ultra storage benefit; **confirm the 30 TB is on hawkeyedlion** and that the connector can write this folder |
| NotebookLM | Optional "send these sources to a notebook" action, or a link-out from a research task, for source-grounded reading | later | Official app API **unverified**. If none exists, the app links out and does not pretend to host NotebookLM |
| Welcome credit (to 11 Feb 2027) | **Cloud Run** (API, executor), **Cloud Scheduler** (minute tick), storage around the backend. Not for Gemini tokens | 2 | Credit amount dated 16 Nov 2026; re-check. Cloud Run / Scheduler are in the official credit scope |

## What this is not

- It is not a move of the product into the Gemini app, AI Studio's UI, or Managed Agents as a platform (D12).
- It does not put keys or the agent loop on the Mac mini or the iPhone (D18).
- It does not send Korn Ferry material to any of these services.
- It does not add per-token Anthropic or OpenAI keys (Q3, D7).
