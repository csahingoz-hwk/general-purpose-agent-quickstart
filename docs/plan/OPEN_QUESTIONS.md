# Open questions for Çağlar

Nine decisions only the product owner can make. Each has a recommended answer, so work can start on the recommendation and change later. "Blocks" says which phase cannot finish without the answer.

| # | Question | Recommended answer | Why it matters | Blocks |
|---|---|---|---|---|
| **Q1** | Which Vercel plan is the project on, Hobby or Pro? If Hobby, are you willing to move to Pro? | Pro. | Hobby stops any request at 300 seconds and only allows scheduled jobs once a day, at a time that can drift by up to an hour. Pro allows 800 seconds and a per-minute schedule. On Hobby the plan still works, but schedules would be fired from Google Cloud Scheduler instead. | Phase 2 |
| **Q2** | Are you comfortable with the app starting Claude Code on your Mac mini, signed in by you with your Claude subscription, to answer chats and build pages? | Yes, for your own use, at modest volume. | Anthropic's terms allow you to sign in to the unmodified Claude Code program with your own subscription, and forbid apps from passing subscription logins through their own servers. Our design keeps the login on the Mac and never sends it to Vercel. It is a fair reading of the terms but not something Anthropic has explicitly approved for an always-on personal app. If you say no, Claude is only available on a per-token lane (Q3). | Phase 5 |
| **Q3** | When the Mac mini is offline, may the app fall back to Claude Opus billed per token through Google Cloud? | No by default; decide after one test invoice. | It is unverified whether your monthly Google credit pays for Claude on Google Cloud. If it does, this is a free backup for HTML work. If not, it is per-token spend, which you asked us to avoid. Without it, HTML falls back to Gemini 4 Neon when the Mac is offline. | Phase 3 (lane hidden until answered) |
| **Q4** | Which Claude plan and which ChatGPT plan do you have (for example Max, Plus, Pro)? | — | Sets which models the picker lists and how hard the Mac lanes can be used before the provider's own limits apply. | Phase 5 |
| **Q5** | Do you have, or will you get, an Apple Developer account (about $99 a year)? | Yes. | macOS ties Screen Recording and Accessibility permission to how the app is signed. With a Developer ID the permissions survive updates. Without one we sign locally: it works on your Mac only, and macOS may ask for the permissions again after updates. | Phase 6 |
| **Q6** | Is Korn Ferry material ever open on the Mac mini: work email, Teams, a work browser profile, work files? | Tell us plainly either way. | Screen awareness sends a picture of a window to a Google model. If work material can be on that screen, the feature will only capture a window you pick each time, will block a list of work apps, and whole-screen capture will be removed. If the Mac mini is personal only, the default can be friendlier. | Phase 6 |
| **Q7** | Which folders on the Mac may the assistant read and change in your own account? | One folder, `~/Assistant`, plus read-only access to `~/Downloads`. | Local file control is the riskiest desktop feature. Starting with one folder makes every action reversible. More folders can be granted later from the app. | Phase 6 |
| **Q8** | Beyond Telegram, which channels do you want: email-in through Gmail, WhatsApp, Slack, iMessage? | Telegram plus email-in through your Gmail. Nothing else yet. | Each channel is a new place where a stranger's text can reach the assistant and a new place where approvals must work. iMessage needs the Mac in the loop; WhatsApp needs a business account. | Phase 8 |
| **Q9** | Live voice today uses the "Gemini 3.8 Live" model, because there is no Gemini 4 live model in the code. Is that acceptable until one exists? | Yes. | Your rule excludes Gemini 3.8 Flash. The live voice model is a different model in the same generation. We want that confirmed rather than assumed. The model name is one setting and can change the day a newer live model is available. | Phase 8 |

## Things we will do unless you object

These are defaults, not questions. Say so if any is wrong.

1. Every email, message, post, delete and purchase asks you first, even when you asked for it in the same chat. There will be no "always allow" for these.
2. You connect Gmail, Calendar, Drive and GitHub yourself with a Connect button. Everything else is set up by the implementer and shown in Setup as a checklist with status. Three small things only you can do, each with written steps: sign in to Claude Code, Codex and `agy` on the Mac mini; answer the macOS permission prompts for the desktop app; type the pairing code.
3. No screen in the app will ever ask you to paste an API key. Keys stay in Vercel settings.
4. No spending limits inside the app. It stops only when a provider says the quota or credit is exhausted, and tells you which provider.
5. Korn Ferry material is refused everywhere in the app, not only on Google models.
6. At most two local agents run at once on the Mac mini. A third request waits in the queue and the app tells you it is waiting.
7. No Cursor cloud agents, in the product or in building it.
8. The existing route through the Google Cloud computer and Tailscale to the Mac stays as a fallback until the new bridge has passed its tests, then it is switched off.
