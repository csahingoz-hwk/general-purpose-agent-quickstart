# Open questions for Çağlar

Answered on 30 November 2026, 20:36 (Europe/London), except Q4, Q8 and Q9, which stay on their recommended defaults and are marked **assumed**. Q10 (avatar source and rights) is **open** and blocks shipping the 3D character. An implementer should treat assumed items as settled unless the owner changes them.

| # | Question | Status | Decision | Consequence | Phase |
|---|---|---|---|---|---|
| **Q1** | Vercel Hobby or Pro? | **Answered, then refined** | **No Vercel Pro.** On 30 Nov 20:36 he chose Hobby over Pro. Later the same evening he said a **Google Cloud backend is more natural** once native apps exist, and that he wants to **make the most of Ultra**. | The backend moves to **Cloud Run + Cloud Scheduler** on the hawkeyedlion Ultra / welcome credits (D1, D3, D19). Vercel is only a temporary host. This still honours "do not pay for Vercel Pro". | 2 |
| **Q2** | May the app start Claude Code on the Mac mini under his subscription? | **Answered** | **Yes.** | Phase 5 proceeds. Login stays on the Mac; nothing is sent to Vercel. This is a fair reading of Anthropic's terms, not an explicit vendor approval for an always-on personal app. | 5 |
| **Q3** | When the Mac is offline, fall back to per-token Claude on Google Cloud for HTML? | **Answered** | **No.** Use Gemini 4 Neon and say so. | The `metered-claude-gcp` lane stays hidden and is not built. HTML and design fall back only to Gemini 4 Neon (D10). | 3, 5 |
| **Q4** | Which Claude and ChatGPT plans? | **Assumed** | List whichever models the signed-in CLIs report at Phase 5. | The picker shows what is actually signed in on the Mac, not a guessed catalogue. Effort and rate limits follow the vendor plan in use. | 5 |
| **Q5** | Apple Developer account (~$99 a year)? | **Answered** | **Yes.** | Phase 6 signs and notarises with Developer ID, so Screen Recording and Accessibility permissions survive updates. The same account is used if an iOS target is added later. | 6 |
| **Q6** | Is Korn Ferry material ever on the Mac mini screen? | **Answered** | **No.** The Mac mini is personal only. | Whole-screen capture may be offered, still with a preview, a denied-app list, and a local work-data check before upload. Pattern checks stay, because they can miss things; the dependable control is that work material is not on this Mac. | 6 |
| **Q7** | Which folders may the assistant touch? | **Answered** | **The whole home folder**, with safeguards (D16). | The personal zone may read and write under the owner's home, except protected paths. Deletes, overwrites and moves always ask. Destructive changes go to a trash with an undo log, not a permanent delete. The workspace zone (`botrunner`) still cannot reach the owner's home. | 6 |
| **Q8** | Channels beyond Telegram? | **Assumed** | Telegram plus email-in through Gmail. Nothing else yet. | WhatsApp, Slack and iMessage wait. Each new channel is a later, separate slice of Phase 8. | 8 |
| **Q9** | Is Gemini 3.8 Live acceptable until a Gemini 4 live model exists? | **Assumed** | **Yes.** This is not Gemini 3.8 Flash, which remains banned. | Live voice keeps the current Live model. The name is one setting and changes when a Gemini 4 live model is available. | 8 |
| **Q10** | Where did the constellation-wizard reference come from, and do we have the rights to use it and a closely matching 3D / animated derivative in the shipped iOS, macOS and web apps? | **Open** | Needed before the asset track starts in earnest, and before the character ships. The file may stay in the private plan folder until then. | See D22 and [AVATAR_SPEC.md](AVATAR_SPEC.md). A placeholder orb can still ship in Phase 6. | 6, asset track |
| **Q11** | Name of the assistant, and any Live voice preference? | **Open** | Optional; not a blocker for modelling. | Shown in the app chrome and used when picking a Live voice. | 6, 8 |

## Things we will do unless you object

These are defaults, not questions. Say so if any is wrong.

1. Every email, message, post, delete and purchase asks you first, even when you asked for it in the same chat. There will be no "always allow" for these. The same hard floor covers local deletes, overwrites and moves in the home folder.
2. You connect Gmail, Calendar, Drive and GitHub yourself with a Connect button. Everything else is set up by the implementer and shown in Setup as a checklist with status. Three small things only you can do, each with written steps: sign in to Claude Code, Codex and `agy` on the Mac mini; answer the macOS permission prompts for the desktop app; type the pairing code.
3. No screen in the app will ever ask you to paste an API key. Keys stay in Cloud Run / Secret Manager (or the current vault), never in the UI.
4. No spending limits inside the app. It stops only when a provider says the quota or credit is exhausted, and tells you which provider.
5. Korn Ferry material is refused everywhere in the app, not only on Google models.
6. At most two local agents run at once on the Mac mini. A third request waits in the queue and the app tells you it is waiting.
7. No Cursor cloud agents, in the product or in building it.
8. The existing route through the Google Cloud computer and Tailscale to the Mac stays as a fallback until the new bridge has passed its tests, then it is switched off.
9. The macOS app is built so an iOS/iPadOS target can be added later from the same Swift package and the same Apple Developer account. iOS is not in the first ship.
