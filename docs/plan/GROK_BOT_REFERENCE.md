# Grok Bot reference: what "Grok Bot-level" means in this plan

**Produced by:** the orchestrating session (Claude Fable 5.2), from three pages of xAI's own Grok Bot documentation read on 30 Nov 2026:

- <https://docs.grok.com/grok-bot/skills-routines-and-automations>
- <https://docs.grok.com/grok-bot/approvals-security-and-privacy>
- <https://docs.grok.com/grok-bot/computer-and-apps>

Pages on memory, pages/canvas, media, voice and subagents were **not** read. For those capabilities the target is defined by the product owner's brief, and the "Our target" column says so.

The point of this file is to give implementers a concrete behaviour to copy where one exists, so "parity" is testable.

---

## Behaviours documented by xAI and what we adopt

| Area | Grok Bot behaviour (from the docs) | Our target |
|---|---|---|
| **Skills** | A skill is a reusable set of instructions: steps, decision rules, expected output, safety boundaries, and what needs approval. Created by asking the Bot to save a process that worked, from written instructions, or by demonstrating a browser task (up to 10 minutes recorded). Invoked by name with `@`. One private library shared by all of a user's Bots. | Same shape. Add "save this as a skill" from a finished chat or task. Skip browser demonstration until computer use is solid (Phase 6). |
| **Routines: schedule** | Plain-language schedule ("every weekday at 8:00"), runs in the cloud, a **Test** button runs it now for real. Time zone setting with auto-detect. | Same. Schedule fires from the cloud, not from the Mac. |
| **Routines: events** | Triggers: Slack, GitHub, Linear, Sentry, PagerDuty, email to the Bot's own address, and webhooks (`Authorization: Bearer <key>`; `200` means started, not finished). Only new activity counts. | Webhook, GitHub, Gmail (new mail matching a rule), Calendar (event starting soon), Telegram message. Slack and the rest only if the owner asks. |
| **Routine limits** | 50 routines per Bot; schedules at least 5 minutes apart; 20 most recent runs kept; 300 runs an hour overall. Run status: Running, Succeeded, Failed. Pause, Resume, Test, Edit, Delete. | Same controls and statuses. Keep a 5-minute floor. No spend caps of our own (owner rule); stop only on provider quota errors. |
| **Auto Review** | On by default. Every action (command, connected app, computer use) is checked before it runs and either runs or shows an approval card. It weighs what the user asked in their own messages; text from an email or web page "doesn't count as your request". Model-based, and meant to complement least privilege. | Same, with a deterministic first pass (already in the repo) and a model pass second. Content from tools is never treated as a request. |
| **Approval card** | Buttons: **Allow once**, **Always allow** (saves a rule), **Deny**. Warnings such as "This can't be undone" and "This shares your data outside this chat". Cards from chat wait indefinitely; cards from routines or incoming messages expire after 30 minutes. | Same three buttons and the two warnings, in English and Turkish. Same expiry rule. |
| **Custom rules** | Two kinds: **Allow automatically** and **Ask first**. Ask first wins when both match. Up to 20 of each. | Same. The repo already has `ToolApprovalRule`; add the precedence rule and cap. |
| **Email sends** | Emails asked for in chat go out once Auto Review allows them. Emails from routines or incoming messages wait as drafts until the user presses **Send**. | **Stricter, per owner rule:** every send needs his approval, including ones asked for in chat. |
| **Purchases** | A card saved in Vault is filled at checkout without separate approval. | **Stricter, per owner rule:** every purchase needs approval. No payment card is ever stored. |
| **Vault** | Sign-in order: Vault login, then a connected password manager, then a Secure Form. Values are filled into pages "without being shown to the model". Secrets are never typed into ordinary chat; a masked secret card keeps the value out of the transcript. For SSO, passkeys, CAPTCHAs and bank verification the user chooses **Take over**, completes the step, then **I'm done**. | Same model: vault first, secure form second, human take-over third. No password-manager integration in scope. |
| **The Bot's computer** | A persistent cloud computer with browser, command line and files; durable files live in `/workspace`. Shared by all of the user's Bots, so separate Bots are **not** a security boundary. One computer-use task per Bot screen at a time. Work continues when the app is closed. | The repo's Google Cloud VM already matches this (`/workspace`, relay, idle stop). Keep one computer-use task at a time. |
| **Your own computer** | Separate from the cloud computer. Policy: **Ask every time** (default), **Always allow**, **Never allow**. First local command prompts: Always allow, Allow once, Never, Deny once. The docs advise Never unless local files are needed. | Same three-way policy for the Mac mini, default Ask every time, with a narrower "allow in this folder" rule. |
| **Connectors** | **Connect apps** in the sidebar, or ask the Bot to add one; finish sign-in when asked. Account-wide. Custom connectors: Remote HTTPS (server URL) or Command; Bots can add MCP servers by URL or command; private-network servers need approval. | Same two custom kinds. Remote MCP runs from Vercel; Command MCP runs only on the Mac bridge. Installing any connector needs approval. |
| **Channels** | Slack (posts as the connected user), and a per-Bot email address. | Telegram first (already built), then email-in through Gmail. No dedicated bot mailbox. |
| **Teammates** | Bots can be put in group chats; Team Bots ask before using a teammate's accounts. | Single owner, so no cross-person permission model. Group chat of two or three of his own bots, plus bot-to-bot hand-off. |

## Capabilities in the owner's brief that these three pages do not describe

| Capability | Target taken from the brief |
|---|---|
| Durable memory | Three scopes: **profile** (facts about him), **behaviour** (how he wants the assistant to act; corrections that stick), **workstream** (state of an ongoing project). Inspectable and editable. |
| Background subagents / executors | Long work leaves the chat request, runs as a tracked task, reports back into the chat and to Telegram. |
| Task tracking | One list of everything running or waiting on him, with status, model used, steps, result, and cancel. |
| Pages / canvas | Text, code, sheet, image, **HTML** with live preview, full-screen, download, version history and a share link. |
| Image / video | Generate from chat, results stored privately, cost shown before video. |
| Voice | Voice memos (push to talk) and live two-way voice with tools. |
| Multi-agent teammates | Named bots with their own instructions, default model, tools and memory scope. |
