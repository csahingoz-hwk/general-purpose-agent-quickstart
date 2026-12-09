export const FIRECRAWL_KEY_CREATE_URL =
  "https://www.firecrawl.dev/app/api-keys";
export const VERCEL_ENV_VARS_URL =
  "https://vercel.com/csahingoz-3779/general-purpose-agent-quickstart/settings/environment-variables";

/**
 * Typed EN/TR UI dictionary for the personal-assistant shell, approval cards,
 * settings, setup checklist, long-chat summaries, cloud computer screen handoff, and routines.
 *
 * The four `suggestions` are sent verbatim to the model as the user message,
 * so the English strings must not be reworded casually.
 */
const en = {
  assistant: "Assistant",
  pageTitle: "Assistant",
  history: "History",
  openHistory: "Open History",
  toggleSidebar: "Toggle sidebar",
  toggleSidebarSr: "Toggle Sidebar",
  chatOptions: "Chat options",
  accountMenu: "Account menu",
  guestLabel: "Guest",
  chooseFile: "Choose File",
  uploadFiles: "Upload files",
  checkingChatAvailability: "Checking chat availability…",
  chatSetupIncomplete:
    "Chat setup is not complete yet. Your message will stay here until chat is ready.",
  chatNotReady: "Chat not ready",
  waitForResponseToast: "Please wait for the model to finish its response!",
  uploadFilesFailedToast: "Failed to upload files",
  liveVoiceChat: "Live voice chat",
  startLiveVoiceChat: "Start live voice chat",
  liveVoiceConversation: "Live voice conversation",
  newChat: "New chat",
  private: "Private",
  sharedLink: "Shared link",
  greetingTitle: "How can I help today?",
  greetingSubtitle:
    "Plan your day, get something explained, or check the weather.",
  suggestions: [
    "Help me plan my day",
    "Explain this clearly",
    "Check the weather",
    "Explore a fictional inbox",
  ],
  usageAndSettings: "Usage & settings",
  routinesAndTasks: "Routines & tasks",
  memory: "Memory",
  skillsLibrary: "Skills library",
  teammatesRoster: "Teammates",
  setupChecklist: "Setup checklist",
  signOut: "Sign out",
  backToChat: "Back to chat",
  deleteAllChats: "Delete all chats…",
  searchedWeb: "Searched the web",
  searchingWeb: "Searching the web…",
  searchFailed: "The web search could not be completed.",
  searchNoResults: "No results were found.",
  searchSources: "Sources",
  composerPlaceholder: "Ask…",
  editPlaceholder: "Edit your message…",
  editingMessage: "Editing message",
  cancel: "Cancel",
  send: "Send",
  stop: "Stop",
  attachFile: "Attach a file",
  dictateMessage: "Dictate message",
  stopDictation: "Stop dictation",
  dictateTooltip: "Dictate into message box",
  stopDictationTooltip: "Tap to finish dictation",
  copy: "Copy",
  edit: "Edit",
  upvoteResponse: "Upvote Response",
  downvoteResponse: "Downvote Response",
  toggleDarkMode: "Toggle dark mode",
  toggleLightMode: "Toggle light mode",
  accountLabel: "Account",
  signedInFallback: "Signed in",
  loginToAccount: "Login to your account",
  homeLabel: "Home",
  homeCityAriaLabel: "Home city",
  noCitySaved: "No city saved",
  homeCityPlaceholder: "e.g. London, Istanbul",
  useCurrentLocation: "Use my current location",
  clearSavedLocation: "Clear saved location",
  locationNotFoundError: "Could not find that place. Try a nearby city.",
  locationUnsupportedError: "This browser cannot share its location.",
  locationPermissionDeniedError:
    "Location permission was not given. Nothing was saved.",
  historyToday: "Today",
  historyYesterday: "Yesterday",
  historyLastWeek: "Last 7 days",
  historyLastMonth: "Last 30 days",
  historyOlder: "Older",
  emptyHistoryHint:
    "Your conversations will appear here once you start chatting!",
  preview: "Preview",
  save: "Save",
  approve: "Allow",
  alwaysAllow: "Always allow",
  neverAllow: "Never allow",
  undoRule: "Undo",
  modelMenuHeading: "Choose how the assistant answers",
  modelMenuLabel: "Answer style",
  modelSearchPlaceholder: "Search",
  modelAutoName: "Auto",
  modelAutoDescription: "Hydrogen everyday / Neon for hard & research",
  modelNeonDescription:
    "Always Gemini 4 Neon — deep reasoning, research & visual creation",
  jumpToLatest: "Jump to latest",
  retryResponse: "Retry response",
  statusThinking: "Thinking…",
  statusReplying: "Replying…",
  statusWorking: "Working on it…",
  statusError: "The reply could not be completed. What arrived is kept.",
  statusInterrupted: "Interrupted, try again",
  interruptedAfterTool:
    "This reply stopped after a tool ran. Send a follow-up to continue without repeating its action.",
  interruptedMidFlightRestart:
    "Interrupted during server restart — mid-flight action was NOT replayed so nothing is sent twice.",
  mascot: "Mascot",
  mascotStateIdle: "waiting",
  mascotStateThinking: "thinking",
  mascotStateWorking: "working",
  mascotStateDone: "finished",
  // Long-chat summary
  earlierInChatTitle: "Earlier in this chat",
  earlierInChatSubtitle: "Saved summary kept across reloads and retries",
  // Approval cards & badges
  badgeNeverSends: "Never sends",
  badgeNoInvites: "Sends no invites",
  badgePrivateDraft: "Private draft · Unshared",
  badgeUnpublishedDraft: "Unpublished · Draft",
  riskLow: "Low risk",
  riskMedium: "Review",
  riskHigh: "High impact",
  riskCritical: "Critical review",
  fieldTo: "To",
  fieldSubject: "Subject",
  fieldMessage: "Message",
  fieldTitle: "Title",
  fieldStart: "Starts",
  fieldEnd: "Ends",
  fieldDocTitle: "Document name",
  fieldRepo: "Repository",
  fieldSchedule: "Schedule",
  technicalDetails: "Technical details",
  parameterDetails: "Parameter details",
  approvalDeclinedNotice: "Cancelled — nothing was saved or sent.",
  approvalExpiredNotice:
    "Approval expired because a newer message was sent in this chat.",
  approvalBlockedByRuleNotice:
    "Blocked by your 'Never allow' rule in Settings.",
  approvalSaving: "Saving…",
  approvalSavedGmailDraft: "Gmail draft saved (not sent).",
  approvalSavedCalendarDraft: "Calendar draft event saved.",
  approvalSavedDriveDraft: "Google Drive draft document saved.",
  approvalSavedGeneric: "Saved.",
  approvalSaveFailed: "Could not save draft.",
  approvalEmailValidationError:
    "Please enter a valid recipient email, subject, and message body.",
  titleGmailDraft: "Save Gmail draft",
  titleDriveDraft: "Google Drive draft document",
  titleCalendarDraft: "Calendar draft event",
  titleGithubDraft: "GitHub PR draft review",
  titleVideoClip: "Generate video clip",
  titleScheduleTask: "Create scheduled routine",
  titleWeatherApproval: "Approve weather lookup",
  titleOutboundDraft: "Save message draft",
  // Subpage navigation
  subpageSettings: "Settings",
  subpageSetup: "Setup",
  subpageTeammates: "Teammates",
  subpageMemory: "Memory",
  subpageRoutines: "Routines",
  subpageSkills: "Skills",
  // Settings: Appearance, Memory, Capabilities, Language, Approval mode & Usage
  appearanceHeading: "Appearance & personalisation",
  appearanceDescription:
    "Adjust theme, mascot accent, and default home location for weather and local time.",
  appearanceLabel: "Appearance",
  themeSystem: "System",
  themeLight: "Light",
  themeDark: "Dark",
  memorySectionDescription:
    "Paste a long list of personal facts, edit or search saved memories, or export everything. Stored in private Postgres and used automatically in chat and voice.",
  memoryManageTitle: "Manage memories & paste list",
  memoryManageSubtitleSingular: "saved memory · Search, edit, delete & export",
  memoryManageSubtitlePlural: "saved memories · Search, edit, delete & export",
  memoryStatusSetupRequired:
    "Setup required — Postgres memory store is not connected",
  memoryStatusUnavailable: "Memory store temporarily unavailable",
  memoryStatusDisabled: "Memory disabled by environment setting",
  openButton: "Open",
  capabilitiesHeading: "Personal apps & capabilities",
  capabilitiesDescription:
    "Chat, search, voice, and images work automatically.",
  voiceCapabilityTitle: "Voice dictation & Live speech",
  voiceCapabilityDesc:
    "Included automatically — speak hands-free or dictate into chat",
  imageCapabilityTitle: "Image Studio",
  imageCapabilityDesc:
    "Included automatically — ask in chat to generate images",
  googleCapabilityTitle: "Gmail, Calendar & Drive",
  googleCapabilityDesc:
    "Read & unsent drafts only — never sends emails or invites without you",
  githubCapabilityTitle: "GitHub Pull Requests",
  githubCapabilityOptional: "(optional)",
  githubCapabilityDesc:
    "Read pull requests & prepare unpublished draft reviews",
  statusActive: "Active",
  statusReady: "Ready",
  statusStandby: "Standby",
  statusChecking: "Checking…",
  statusConnected: "Connected",
  disconnectButton: "Disconnect",
  connectGoogleButton: "Connect Google",
  openSetupButton: "Open setup",
  toastGoogleConnected: "Google Gmail, Calendar & Drive connected.",
  toastGithubConnected: "GitHub connected.",
  toastGoogleDisconnected: "Disconnected Google Workspace.",
  toastGithubDisconnected: "Disconnected GitHub.",
  // Setup checklist & Firecrawl card
  setupHeading: "Setup checklist",
  setupSubtitle:
    "Core chat, live voice, search, and images run automatically. Connect personal apps below when you want draft assistance.",
  setupLoadError: "Could not load setup health right now.",
  setupRetry: "Retry",
  setupReconnect: "Reconnect",
  setupDisconnect: "Disconnect",
  setupConnect: "Connect",
  setupReady: "Ready",
  setupConnected: "Connected",
  setupOptional: "Optional",
  setupOpen: "Open",
  setupItemCoreAiLabel: "Chat, web search, voice & images",
  setupItemCoreAiReady:
    "Active via Google Cloud Vertex AI (Gemini 4 Hydrogen -> Neon escalation — no internal spend cap).",
  setupItemCoreAiAction:
    "Turn on Vertex AI WIF (GOOGLE_VERTEX_PROJECT_ID + GOOGLE_VERTEX_WORKLOAD_AUDIENCE) in your Vercel project settings.",
  setupItemCoreAiBtn: "Open Vercel",
  setupItemGcpBillingLabel: "Google Cloud Billing telemetry (Vertex)",
  setupItemGcpBillingUnavailable:
    "Actual costs and credits are tracked directly in Google Cloud Billing. Enable Cloud Billing + BigQuery Billing Export if you also want live MTD figures inside this app.",
  setupItemGcpBillingBtnEnable: "Enable Billing APIs",
  setupItemGcpBillingBtnGrant: "Grant Billing Viewer",
  setupItemGcpBillingBtnExport: "Enable Billing Export",
  setupItemGcpBillingBtnOpen: "Open Cloud Billing",
  setupItemCopilotLabel: "Copilot Claude Haiku 5.5 fallback (Cloud VM)",
  setupItemCopilotReady:
    "Active via Cloud VM bridge (COPILOT_GITHUB_TOKEN configured — answers only on Vertex failure or timeout).",
  setupItemCopilotNeedToken:
    "Add COPILOT_GITHUB_TOKEN (GitHub token with Copilot Requests permission) in Vercel & Cloud VM server env.",
  setupItemCopilotNeedVm:
    "Connect Cloud Computer VM relay and add COPILOT_GITHUB_TOKEN in Vercel & Cloud VM server env to enable Claude Haiku 5.5 fallback.",
  setupItemCopilotBtn: "Copilot token",
  setupItemDbVaultLabel: "Private database & encrypted vault",
  setupItemDbVaultReady:
    "Active automatically on Neon Postgres with AES-256-GCM encryption.",
  setupItemDbVaultAction: "Connect a Postgres store in Vercel.",
  setupItemVercelStoresBtn: "Vercel Stores",
  setupItemGoogleLabel: "Google Gmail, Calendar & Drive",
  setupItemGoogleConnected:
    "Connected (read & unsent drafts only — never sends emails or invites without you).",
  setupItemGoogleConnectPrompt:
    "Click Connect to link your Google account for read & draft help.",
  setupItemGoogleManualPrompt:
    "Create a Google OAuth client to enable one-click Google connection.",
  setupItemGoogleEnableApisBtn: "Enable Google APIs",
  setupItemGoogleCredsBtn: "Google Cloud Credentials",
  setupItemGithubLabel: "GitHub pull requests",
  setupItemGithubConnected:
    "Connected (read pull requests & prepare draft reviews).",
  setupItemGithubConnectPrompt: "Click Connect to link your GitHub account.",
  setupItemGithubOptionalPrompt:
    "Optional — create a fine-grained GitHub token if you want PR review drafts.",
  setupItemGithubCreateTokenBtn: "Create GitHub token",
  setupItemFirecrawlLabel: "Firecrawl web search, scrape & site map",
  setupItemFirecrawlReady:
    "Active via FIRECRAWL_API_KEY in Vercel environment variables — server-side search, clean URL-to-Markdown scrape, and site mapping.",
  setupItemFirecrawlOptional:
    "Optional — There is no in-app API key input field. Connect in 2 steps: 1) Get your key at firecrawl.dev. 2) Add FIRECRAWL_API_KEY in Vercel Environment Variables and redeploy.",
  setupItemFirecrawlManageBtn: "Manage key",
  firecrawlStep1Button: "1. Get Firecrawl key",
  firecrawlStep2VercelButton: "2. Vercel Env Variables",
  firecrawlNotConnectedTitle: "Firecrawl isn't connected yet",
  firecrawlSetupSteps:
    "There is no API key input field inside the app. Set it up in 2 steps: 1) Create an API key at firecrawl.dev. 2) Open Vercel Environment Variables, add FIRECRAWL_API_KEY, and redeploy.",
  firecrawlErrorFallback: "Firecrawl request could not finish.",
  firecrawlCardSearchTitle: "Firecrawl web search",
  firecrawlCardScrapeTitle: "Firecrawl page scrape",
  firecrawlCardMapTitle: "Firecrawl site map / crawl",
  firecrawlDiscoveredUrlsSuffix: "site URLs discovered.",
  setupItemGeminiLiveLabel: "Live voice conversations (Gemini 3.8 Live)",
  setupItemGeminiLiveVertexReady:
    "Active automatically via Google Cloud Vertex AI — no separate API key needed.",
  setupItemGeminiLiveKeyReady:
    "Active — hands-free voice runs on Gemini 3.8 Live.",
  setupItemGeminiLiveAction:
    "Configure Google Cloud Vertex AI WIF to enable hands-free voice.",
  setupItemGeminiLiveBtn: "Vertex AI",
  setupItemCloudVmLabel: "Cloud Computer (Linux VM)",
  setupItemCloudVmReady:
    "Active on Google Cloud (auto-wakes on demand for sandbox & browser runs).",
  setupItemCloudVmOptional:
    "Optional — connect your Google Cloud sandbox relay for remote Linux & browser runs.",
  setupItemMacBridgeLabel: "Mac mini Tailscale bridge (tmux)",
  setupItemMacBridgeReady:
    "Connected via private Tailscale SSH (non-admin botrunner, logged tmux sessions).",
  setupItemMacBridgeOptional:
    "Optional — install standalone tailscaled and run ops/mac-bridge/setup-mac-bridge.sh.",
  setupItemRedisLabel: "Background stream resume & rate limits",
  setupItemRedisReady:
    "Active via Vercel Redis (ephemeral rate limits & mid-stream resume only — zero permanent data).",
  setupItemRedisUnreachable:
    "Redis URL is set, but the store could not be reached.",
  setupItemRedisOptional:
    "Optional — add a Redis store in Vercel only if you want mid-stream mobile reconnects.",
  usageHeading: "Vertex AI & Token Usage",
  usageDescription:
    "Actual costs and credits are tracked directly in Google Cloud Billing; this app never invents spend caps or remaining-credit estimates.",
  usageMtdCloudSpend: "MTD Cloud Usage",
  usageSourceGcpLive: "Live Google Cloud data",
  usageUnavailableShort: "Temporarily unavailable",
  usageRemainingBudget: "Remaining Cloud Budget",
  usageCloudBudgetSuffix: "GCP budget",
  usageTotalTokensMonth: "Total Tokens (Month)",
  usageInputTokensMonth: "Input Tokens (Month)",
  usageOutputTokensMonth: "Output Tokens (Month)",
  usageModelCallsSuffix: "model calls",
  usageThisMonth: "This month",
  usageCloudBillingManagedNote:
    "Google Cloud Billing is not connected here. Real costs and credits are shown directly in Google Cloud Billing — only your per-model token counts appear below.",
  usageOpenCloudBilling: "Open Google Cloud Billing",
  usageOpenInSetup: "Open in Setup",
  usageRefreshError:
    "Usage table could not be refreshed right now; chat continues uninterrupted.",
  usageColModel: "Model",
  usageColInputOutput: "Input / Output",
  usageColTotalTokens: "Total Tokens",
  usageCallsSuffix: "calls",
  usageInputShort: "In",
  usageOutputShort: "Out",
  languageLabel: "Interface language",
  languageAuto: "Auto",
  languageEnglish: "English",
  languageTurkish: "Türkçe",
  approvalSettingsHeading: "Action approvals & safety",
  approvalSettingsDescription:
    "Choose when the assistant asks before creating drafts or running external actions, and manage per-tool rules.",
  approvalModeAskEveryTime: "Ask every time",
  approvalModeAskEveryTimeDesc:
    "Show an approval card before saving any draft or running any external action.",
  approvalModeDraftFirst: "Draft without asking, ask before sending",
  approvalModeDraftFirstDesc:
    "Save private unsent drafts automatically, and always ask before sending or running external actions.",
  toolRulesHeading: "Saved per-tool approval rules",
  toolRulesEmpty:
    "No custom per-tool rules yet. Use 'Always allow' or 'Never allow' on any approval card.",
  ruleBadgeAlwaysAllow: "Always allow",
  ruleBadgeNeverAllow: "Never allow",
  // Cloud computer & Screen handoff
  cloudComputerTitle: "Cloud Computer",
  cloudSleepingBadge: "Sleeping (idle)",
  cloudWakingBadge: "Waking up…",
  cloudRunningBadge: "Running",
  cloudStatusDone: "Done",
  cloudNeedsApproval: "Needs approval",
  cloudOpen: "Open",
  cloudClosePreview: "Hide preview",
  cloudDownload: "Download",
  cloudShowTerminal: "Show terminal output",
  cloudHideTerminal: "Hide terminal output",
  screenHandoffTitle: "Action needed on Cloud Computer screen",
  screenHandoffSafetyNote:
    "Never type passwords, 2FA codes, or recovery keys in chat. Complete the step directly on the Cloud Computer screen.",
  screenHandoffReasonLogin: "Sign-in required",
  screenHandoffReasonTwoFactor: "2FA verification",
  screenHandoffReasonCaptcha: "Human verification",
  screenHandoffOpenScreen: "Open Cloud Screen",
  screenHandoffImHere: "I'm here",
  screenHandoffNotNow: "Not now",
  screenHandoffConfirmed:
    "Thanks — noted that you're on the screen. Ready to continue.",
  screenHandoffDeferred: "Paused for now — nothing else will run on that page.",
  // Routines: Smart quiet check-ins & Event triggers
  eventTriggersHeading: "Event-triggered routines",
  eventTriggersDescription:
    "Run a routine automatically when an external event arrives (starts with new Gmail email; extensible to Slack & GitHub).",
  eventSourceGmail: "New Gmail email",
  eventSourceGithub: "GitHub event",
  eventSourceSlack: "Slack event",
  eventFilterLabel: "Event filter (optional, e.g. from:x.ai or *)",
  saveEventTrigger: "Save event trigger",
  checkNowButton: "Check now",
  quietCheckInBadge: "Quiet mode + 20m active-chat skip + silent backoff",
  // Live Voice overlay
  liveVoiceConnecting: "Connecting…",
  liveVoiceListening: "Listening",
  liveVoiceSpeakingInterrupt: "Speaking · tap to interrupt",
  liveVoiceReconnecting: "Reconnecting…",
  liveVoicePaused: "Paused",
  liveVoiceUnavailable: "Voice unavailable",
  liveVoiceEnded: "Ended",
  liveVoiceMicMuted: "Microphone muted",
  liveVoiceGettingReady: "Getting ready…",
  liveVoiceTapContinue: "Tap the assistant to continue",
  liveVoiceUnmutePrompt: "Unmute to keep talking",
  liveVoiceTalkPrompt: "Talk naturally. You can interrupt anytime.",
  liveVoiceConnectCardHint: "Tap to connect account in chat",
  liveVoiceApprovalCardHint: "Tap to review approval card in chat",
  // Named reply errors (Phase 1). `{tool}` is replaced with the tool's name.
  replyErrorTimeoutFirstByte:
    "The model didn't start replying in time, so this reply was stopped.",
  replyErrorTimeoutIdle:
    "The model stopped sending text in the middle of this reply.",
  replyErrorDeadline:
    "This reply reached the server's time limit for one turn.",
  replyErrorProviderUnavailable:
    "The model provider (Google Vertex AI) is unavailable right now.",
  replyErrorToolFailed:
    "The tool \u201c{tool}\u201d failed, so this reply couldn't finish.",
  replyErrorTruncated: "This reply reached the model's maximum output length.",
  replyErrorEmptyReply: "The model returned an empty reply.",
  replyErrorBridgeOffline:
    "Your Mac mini looks asleep or offline — I couldn't reach it.",
  replyErrorUnknown:
    "Couldn't finish this reply right now. Your message is saved — tap Retry response below to try again.",
  replyErrorWorkBoundary:
    "Blocked: Korn Ferry or employer confidential material cannot be sent to personal Google AI models.",
  replyErrorBilling:
    "Upstream provider credit limit reached. Your conversation is saved; you can continue here when capacity is available.",
  replyErrorAuth:
    "Chat's account connection needs attention. Your message is saved.",
  replyErrorContext:
    "This request needs a shorter context. Your conversation is saved; try a smaller request.",
  replyErrorRate:
    "Vertex AI quota or rate limit (429) was reached. Please retry in this conversation shortly.",
  replyErrorPartialKept: "The part that arrived is kept above.",
  replyErrorPartialNone: "No partial answer was kept.",
  replyErrorRefLabel: "Ref",
  continueResponse: "Continue",
  htmlViewPreview: "Preview",
  htmlViewCode: "Code",
  htmlFullScreen: "Full screen",
  htmlExitFullScreen: "Close full screen",
  htmlDownload: "Download",
  htmlCopy: "Copy",
  htmlCopied: "Copied",
  htmlGenerating: "Writing the page…",
  htmlFrameTitle: "Page preview",
  taskNeedsMacBridge:
    "This task needs the Mac mini bridge, which isn't set up yet, so it was stopped instead of pretending to run.",
  taskNeedsCloudBrowser:
    "This task needs the cloud browser, which isn't set up yet, so it was stopped instead of pretending to run.",
  taskQueuedBackground:
    "Started in the background. You can close this page; follow it in Tasks.",
  taskQueuedForTick:
    "Queued. It starts on the next scheduler tick; follow it in Tasks.",
  taskAwaitingApprovalFor: "Waiting for your approval before running {tool}.",
  taskApprovalDenied: "You declined {tool}; it was not run.",
  taskCancelledByOwner: "Cancelled by you.",
  taskSliceContinues:
    "This run reached its time limit; the task continues in a new run from the last saved step.",
  taskModelFailed:
    "The model call failed ({reason}), so the task stopped. Nothing was marked done.",
  taskModelRetrying:
    "The model is busy ({reason}); the task will retry from the last saved step.",
  taskModelGaveUp:
    "Every model lane stayed busy ({reason}) after {n} retries (Gemini, then the Copilot and Mac mini backups), so the task stopped. Nothing was marked done; start it again later.",
  taskNoModelReply:
    "The task ended without a model reply, so it was marked failed instead of done.",
  taskStudioUnverified: "The Studio job ended before its checks passed.",
  taskResultSucceeded: "✅ Task done: {title}",
  taskResultFailed: "❌ Task failed: {title}",
  taskResultAwaitingApproval: "⏸ Task needs your approval: {title}",
  taskResultApprovalAction: "Waiting to run: {tool}",
  taskResultApproveLink: "Approve or deny: {link}",
  taskResultApproveHint: "Approve or deny it in Tasks.",
  taskResultsChatTitle: "Task results",
  telegramChatTitle: "Telegram",
  telegramApprove: "Approve",
  telegramDeny: "Deny",
  telegramStartedBackground:
    "Started — this takes a while, so I'm working on it in the background. I'll message you here when it's done.",
  telegramNeedsApproval:
    "This needs your approval before I act, so I started it as a task. I'll send you an approve/deny link here.",
  telegramTurnFailed:
    "Sorry, I couldn't answer that right now ({reason}). Please try again in a moment.",
  telegramApproved: "Approved — continuing the task.",
  telegramDenied: "Denied — that step won't run.",
  taskToolInterrupted:
    "{tool} was mid-flight when the server restarted; it was not run again so nothing repeats.",
  taskDataBoundary:
    "Stopped: employer/Korn Ferry material cannot be queued to background tasks.",
  taskWaitingForChildren: "Waiting for {count} sub-tasks to finish.",
  taskStepStarted: "Run {n} started",
  taskStepModel: "Model step {n} ({model})",
  taskStepTool: "Ran {tool}",
  taskStepToolFailed: "{tool} failed",
  taskStepFinished: "Finished",
  taskApprovedByOwner: "Approved by you; continuing.",
  tasksPageTitle: "Tasks",
  tasksRunning: "Running",
  tasksWaitingOnYou: "Waiting on you",
  tasksDone: "Done",
  tasksEmpty: "Nothing here.",
  tasksCancel: "Cancel",
  tasksApprove: "Approve",
  tasksDeny: "Deny",
  tasksSteps: "Steps",
  tasksSubtasks: "Sub-tasks",
  tasksLoadFailed: "Tasks could not be loaded.",
  tasksStatusQueued: "Queued",
  tasksStatusRunning: "Running",
  tasksStatusAwaiting: "Needs approval",
  tasksStatusSucceeded: "Done",
  tasksStatusFailed: "Failed",
  tasksStatusCancelled: "Cancelled",
  // Phase 3 — model picker (D7, §5.6)
  modelGroupCloud: "Runs in the cloud",
  modelGroupMac: "Runs on your Mac mini",
  modelPayer_google_credit: "Google Cloud credit",
  modelPayer_claude_subscription:
    "Your Claude subscription — needs Mac mini online",
  modelPayer_chatgpt_plan: "Your ChatGPT plan — needs Mac mini online",
  modelPayer_ultra_plan: "Your Google AI Ultra plan — needs Mac mini online",
  modelPayer_copilot_subscription: "Your Copilot subscription",
  modelReason_needs_mac: "Needs Mac mini",
  modelReason_vertex_not_configured: "Google Cloud is not connected yet",
  modelReason_fallback_only: "Used only if Google Cloud fails",
  modelReason_copilot_not_configured: "Copilot backup is not set up",
  modelConnect: "Connect",
  modelHydrogenDescription: "Quick everyday answers",
  modelAutoPickedDescription: "Hydrogen for everyday, Neon for hard questions",
  modelFallbackFootnote:
    "If Google Cloud fails before replying, Claude Haiku 5.5 answers instead (paid by your Copilot subscription) and the reply says so.",
  modelTasksOnly: "Background tasks only",
  modelEffortLabel: "Thinking",
  modelEffortMenuLabel: "How hard it thinks",
  modelEffortAuto: "Auto",
  modelEffortAutoHint: "Auto picks the thinking level for each message.",
  effort_low: "Low",
  effort_medium: "Medium",
  effort_high: "High",
  effort_xhigh: "Extra high",
  modelSaveFailed: "Couldn't save the model for this chat. Try again.",
  routineModelLabel: "Runs with",
  // Phase 3c — Routines page
  routines_title: "Routines & connections",
  routines_subtitle:
    "Create recurring briefings, inspect background tasks, and connect your accounts in one tap.",
  routines_badgeVaultActive: "Vault active",
  routines_badgePreview: "Preview mode",
  routines_tabRoutines: "Routines ({count})",
  routines_tabTasks: "Tasks ({count})",
  routines_tabConnections: "Connections ({count})",
  routines_schedule_weekdays0800: "Weekdays at 08:00",
  routines_schedule_weekdays0730: "Weekdays at 07:30",
  routines_schedule_daily0900: "Every day at 09:00",
  routines_schedule_fridays1700: "Fridays at 17:00",
  routines_schedule_monthStart0830: "Month-end days 1–5 at 08:30",
  routines_schedule_custom: "Custom schedule…",
  routines_newHeading: "New routine",
  routines_whenLabel: "When to run ({timezone})",
  routines_customCronLabel: "Custom 5-field cron schedule",
  routines_timezoneLabel: "Time zone",
  routines_instructionsLabel: "Instructions for the assistant",
  routines_instructionsPlaceholder:
    "e.g. Summarise today's calendar and top priorities in 5 bullet points.",
  routines_saveButton: "Save routine",
  routines_saved: "Routine saved.",
  routines_createFailed: "Could not create routine.",
  routines_updateFailed: "Could not update routine.",
  routines_testRunQueued: "Test run queued in Background tasks.",
  routines_testRunFailed: "Could not queue the test run.",
  routines_empty:
    "No routines saved yet. Pick a preset above or create your own.",
  routines_statusActive: "Active",
  routines_statusPaused: "Paused",
  routines_testRun: "Test run",
  routines_pause: "Pause",
  routines_resume: "Resume",
  routines_pauseAria: "Pause routine",
  routines_resumeAria: "Resume routine",
  routines_deleteAria: "Delete routine",
  routines_nextWindow: "Next window: {next} · Last run: {last}",
  routines_lastRunNever: "never",
  routines_eventSourceLabel: "Source",
  routines_eventStatus_active: "active",
  routines_eventStatus_webhook_ready: "webhook ready",
  routines_eventStatus_extensible: "extensible",
  routines_eventFilterPlaceholder: "from:x.ai or *",
  routines_eventTitleLabel: "Title (optional)",
  routines_eventTitlePlaceholder: "e.g. Draft reply when x.ai emails me",
  routines_eventInstructionsLabel: "Instructions when triggered",
  routines_eventInstructionsPlaceholder:
    "Summarize the incoming email and prepare a short unsent reply draft if needed.",
  routines_eventDefaultTitle: "On {source}: {prompt}",
  routines_eventSaveFailed: "Could not save the event trigger.",
  routines_eventPollResult: "Checked inbox — {count} routine(s) triggered.",
  routines_eventFilterPrefix: "filter: {filter}",
  routines_eventDeleteAria: "Delete event trigger",
  routines_tasksSetupTitle:
    "Background task storage isn't connected on this preview database yet",
  routines_tasksSetupBody:
    "Normal chat works as usual. Persistent background runs unlock once the optional task tables are enabled on an isolated database.",
  routines_tasksEmpty: "No background tasks running right now.",
  routines_taskApprove: "Approve",
  routines_taskCancel: "Cancel",
  routines_taskApproved: "Task approved.",
  routines_vaultIncludedTitle: "Included automatically — no API keys needed",
  routines_vaultIncludedBody:
    "Chat (Gemini 4 on Google Cloud), web search, voice dictation, live speech and Image Studio all work out of the box with your sign-in.",
  routines_googleTitle: "Google Gmail, Calendar & Drive",
  routines_googleBody:
    "One-tap Google sign-in · read & unsent drafts only, never sends without your approval.",
  routines_checking: "Checking…",
  routines_connected: "Connected",
  routines_disconnect: "Disconnect",
  routines_connectGoogle: "Connect Google",
  routines_githubTitle: "GitHub Pull Requests",
  routines_optional: "(optional)",
  routines_githubBody:
    "Read PRs & issues and prepare unpublished draft reviews.",
  routines_setupChecklist: "Setup checklist",
  // Phase 3c — Skills page
  skills_subtitle:
    "Reusable playbooks loaded only when you include {code} in a message, keeping everyday chat fast and lean.",
  skills_builtIn: "Built-in",
  skills_copy: "Copy",
  skills_copied: "Copied {mention}",
  skills_deleteAria: "Delete {name}",
  skills_showInstructions: "Show instructions",
  skills_newHeading: "New custom skill",
  skills_nameLabel: "Name",
  skills_namePlaceholder: "e.g. Close Checklist",
  skills_summaryLabel: "Summary",
  skills_summaryPlaceholder: "One-line summary of when to use this playbook",
  skills_instructionsLabel: "Instructions",
  skills_instructionsPlaceholder:
    "Step-by-step guidance applied when @skill:name is used…",
  skills_saveButton: "Save skill",
  skills_saved: "Skill saved to library.",
  skills_saveFailed: "Could not save skill.",
  modelUnavailableBadge: "{model} needs the Mac mini — answered by {used}",
  modelCopilotFallbackBadge: "Answered by {model} (Copilot backup)",
  modelMacBridgeFallbackBadge: "Answered by {model} (backup)",
  modelConnectCardTitle: "{model} isn't available right now",
  modelConnectCardBody_needs_mac:
    "{model} runs only through your own subscription on the Mac mini, and the Mac mini link isn't set up yet. Until then I answer with Gemini on Google Cloud.",
  modelConnectCardBody_vertex_not_configured:
    "Google Cloud isn't connected yet, so {model} can't answer.",
  modelConnectCardBody_copilot_not_configured:
    "The Copilot backup isn't set up, so {model} can't step in.",
  modelConnectCardBody_fallback_only:
    "{model} is only used automatically when Google Cloud fails.",
  modelConnectCardAction: "Open Setup",
  // Phase 3 — Setup hub
  setupHubHeading: "Setup",
  setupHubSubtitle:
    "What is working, what is missing, and where to fix it. Nothing here stops the assistant on cost — Google Cloud only sends you alerts.",
  setupSection_models: "Models",
  setupSection_you_connect: "You connect",
  setupSection_set_up_for_you: "Set up for you",
  setupSection_devices: "Devices",
  setupSection_usage: "Usage",
  setupSectionHint_models: "Which AI models can answer, and who pays.",
  setupSectionHint_you_connect:
    "Accounts only you can link. One click each; you can disconnect any time.",
  setupSectionHint_set_up_for_you:
    "Services your developer adds once in the hosting settings. If one is missing, the note says which setting to add.",
  setupSectionHint_devices: "Computers the assistant can work on.",
  setupSectionHint_usage:
    "What Google Cloud has charged this month, and how many words (tokens) each model used.",
  setupStatus_ready: "Ready",
  setupStatus_action_needed: "Action needed",
  setupStatus_optional: "Optional",
  setupStatus_later: "Coming later",
  setupMissingSettings: "Missing setting: {vars}",
  setupHowToConnect: "How to connect",
  setupRow_model_cloud_label: "Gemini on Google Cloud",
  setupRow_model_cloud_ready:
    "Working. Chat, research, voice and images run on Gemini 4 Hydrogen and Neon, paid from your Google Cloud credit.",
  setupRow_model_cloud_missing:
    "The assistant can't reach Google Cloud yet, so chat won't answer. Ask your developer to add the Google Cloud connection settings.",
  setupRow_model_copilot_label: "Backup model (Claude Haiku via Copilot)",
  setupRow_model_copilot_ready:
    "Working. Steps in only if Google Cloud fails, paid by your Copilot subscription.",
  setupRow_model_copilot_missing:
    "No backup yet: if Google Cloud fails, the chat shows an error instead of answering.",
  setupRow_model_mac_claude_label: "Claude (your Claude subscription)",
  setupRow_model_mac_claude_ready: "Available through the Mac mini.",
  setupRow_model_mac_claude_missing:
    "Needs the Mac mini link, which is planned. Until then Claude is shown greyed out in the picker.",
  setupRow_model_mac_codex_label: "GPT (your ChatGPT plan)",
  setupRow_model_mac_codex_ready: "Available through the Mac mini.",
  setupRow_model_mac_codex_missing:
    "Needs the Mac mini link, which is planned. Until then GPT is shown greyed out in the picker.",
  setupRow_gmail_label: "Gmail",
  setupRow_gmail_ready:
    "Connected. Read and drafts only — nothing is sent without asking you.",
  setupRow_gmail_missing:
    "Not connected. Click Connect and sign in with Google.",
  setupRow_calendar_label: "Google Calendar",
  setupRow_calendar_ready: "Connected. The assistant can read your calendar.",
  setupRow_calendar_missing:
    "Not connected. Click Connect and sign in with Google.",
  setupRow_drive_label: "Google Drive",
  setupRow_drive_ready:
    "Connected. The assistant can find and read your files.",
  setupRow_drive_missing:
    "Not connected. Click Connect and sign in with Google.",
  setupRow_github_label: "GitHub",
  setupRow_github_ready:
    "Connected. Pull requests can be read and reviews drafted.",
  setupRow_github_missing:
    "Not connected. Click Connect and sign in with GitHub.",
  setupRowGoogleServiceOff:
    "Signed in, but {service} is switched off in Google Cloud. Turn it on once with the button.",
  setupRowGoogleSignInMissing:
    "Google sign-in isn't set up for this app yet, so Connect can't work. Ask your developer to add it.",
  setupRow_database_label: "Database",
  setupRow_database_ready: "Working. Chats, tasks and settings are saved.",
  setupRow_database_missing: "No database, so nothing is saved between visits.",
  setupRow_vault_label: "Locked vault for passwords and keys",
  setupRow_vault_ready: "Working. Connected accounts are stored encrypted.",
  setupRow_vault_missing:
    "The vault has no lock key, so accounts can't be connected safely.",
  setupRow_redis_label: "Fast memory (resume and rate limits)",
  setupRow_redis_ready:
    "Working. A reply can pick up again after the phone reconnects.",
  setupRow_redis_missing:
    "Not set up. Replies still work, but a dropped connection can't resume mid-reply.",
  setupRow_redis_unreachable:
    "Set up, but it isn't answering right now. Replies still work.",
  setupRow_files_label: "File storage",
  setupRow_files_ready:
    "Working. Uploads, images and videos are stored privately.",
  setupRow_files_missing:
    "No file storage, so uploads and generated images can't be saved.",
  setupRow_schedule_label: "Schedule (routines on time)",
  setupRow_schedule_ready:
    "Working. Routines start on time from the minute ticker.",
  setupRow_schedule_missing:
    "Routines can't start on their own yet. The scheduler's secret setting is missing.",
  setupRow_firecrawl_label: "Web page reader (Firecrawl)",
  setupRow_firecrawl_ready:
    "Working. The assistant can read and map web pages.",
  setupRow_firecrawl_missing:
    "Not set up, so the assistant can't read full web pages (search still works).",
  setupRow_telegram_label: "Telegram",
  setupRow_telegram_ready:
    "Working. You can chat and approve tasks from Telegram.",
  setupRow_telegram_missing:
    "Not set up, so Telegram messages don't reach the assistant.",
  setupRow_voice_label: "Voice conversations",
  setupRow_voice_ready: "Working. Hands-free voice runs on Gemini Live.",
  setupRow_voice_missing:
    "Voice is switched off or Google Cloud isn't connected.",
  setupRow_cloud_computer_label: "Cloud computer",
  setupRow_cloud_computer_ready:
    "Working. A private Linux computer wakes up when the assistant needs a browser.",
  setupRow_cloud_computer_missing:
    "Not set up. Browser tasks and the Copilot backup can't run.",
  setupRow_mac_mini_label: "Mac mini",
  setupRow_mac_mini_ready:
    "The old remote link is set up. Running Claude and GPT on it comes with the new Mac mini link (planned).",
  setupRow_mac_mini_missing:
    "Not linked yet. The new Mac mini link (planned) will let Claude and GPT run on your own subscriptions.",
  setupRow_gcp_spend_label: "Google Cloud spend this month",
  setupRow_gcp_spend_ready:
    "{spent} used this month · {left} left in your Google Cloud budget",
  setupRow_gcp_spend_ready_no_budget: "{spent} used this month",
  setupRow_gcp_spend_missing:
    "Not connected yet. Ask your developer to turn on the Google Cloud billing export and add its two settings. The exact figures are always on the Google Cloud billing page.",
  setupRow_budget_alert_label: "Google Cloud budget alert (email only)",
  setupRow_budget_alert_ready:
    "Set. Google Cloud emails you when spending passes your limits. It never stops the assistant.",
  setupRow_budget_alert_missing:
    "Recommended: create a budget alert in Google Cloud so you get an email when spending rises. It sends an email only; it never stops anything.",
  setupRow_budget_alert_unknown:
    "Can't check yet (billing isn't connected). Recommended: create a budget alert in Google Cloud — it emails you, it never stops anything.",
  setupOpenBilling: "Open Google Cloud billing",
  setupCreateBudgetAlert: "Create budget alert",
  setupOpenDevices: "Devices",
  setupTokensHeading: "Words used this month (tokens)",
  setupTokensColModel: "Model",
  setupTokensColLane: "Runs on / paid by",
  setupTokensColIn: "In",
  setupTokensColOut: "Out",
  setupTokensEmpty: "No model use recorded this month yet.",
  lane_vertex: "Google Cloud credit",
  lane_copilot: "Copilot subscription",
  lane_mac_claude: "Mac mini · Claude subscription",
  lane_mac_codex: "Mac mini · ChatGPT plan",
  lane_mac_agy: "Mac mini · Google AI Ultra plan",
  lane_media: "Google Cloud credit (images, video, voice)",
  // Phase 4: approvals, vault v2
  taskApprovalExpired:
    "Approval for {tool} expired after 30 minutes. The action was not taken.",
  taskApprovalRefused:
    "{tool} was not run: the approved action changed or was already used. It needs a new approval.",
  approvalAllowOnce: "Allow once",
  approvalAlwaysAllow: "Always allow",
  approvalDeny: "Deny",
  approvalEdit: "Edit",
  approvalSaveEdit: "Save changes",
  approvalCancelEdit: "Cancel",
  approvalDigestLabel: "Check code",
  approvalWhatHappens: "What will happen",
  approvalWarnIrreversible: "This can't be undone.",
  approvalWarnSharesOutside: "This shares your data outside this chat.",
  approvalWarnSpendsMoney: "This spends money.",
  approvalWarnStoresCredential: "This stores a password in your vault.",
  approvalWarnInstalls: "This installs something new.",
  approvalWarnUntrusted:
    "Suggested after reading {source}. That content did not come from you — check this carefully.",
  approvalWarnSuspicious:
    "The text contains instructions that look like an attempt to trick the assistant.",
  approvalHardFloorNote:
    "This kind of action always asks you. There is no “Always allow” for it.",
  approvalAlreadyDecided: "Already decided.",
  approvalDecidedElsewhere: "Answered elsewhere: {status}.",
  approvalExpiresIn: "Expires in {minutes} min",
  approvalWaitsForYou: "Waits until you answer",
  approvalEditInvalidates: "Changing it needs a new approval.",
  approvalClass_send: "Send",
  approvalClass_destructive: "Delete",
  approvalClass_purchase: "Purchase",
  approvalClass_install: "Install",
  approvalClass_credential: "Store a login",
  "approvalClass_local-control": "Control your Mac",
  approvalClass_spend: "Spending",
  approvalClass_write: "Change",
  approvalClass_read: "Read",
  approvalStatus_pending: "Waiting for you",
  approvalStatus_approved: "Approved",
  approvalStatus_denied: "Denied",
  approvalStatus_expired: "Expired — not done",
  approvalStatus_superseded: "Replaced by an edit",
  approvalStatus_executed: "Done",
  approvalOrigin_chat: "Chat",
  approvalOrigin_task: "Background task",
  approvalOrigin_routine: "Routine",
  approvalOrigin_telegram: "Telegram",
  approvalOrigin_webhook: "Webhook",
  approvalOrigin_voice: "Voice",
  approvalOrigin_vault: "Vault",
  approvalSource_web: "a web page",
  approvalSource_gmail: "an email",
  approvalSource_drive: "a Drive file",
  approvalSource_calendar: "a calendar event",
  approvalSource_github: "GitHub",
  approvalSource_webhook: "a webhook",
  approvalSource_attachment: "an attached file",
  "approvalSource_cloud-browser": "a page opened in the cloud browser",
  "approvalSource_outside-content": "outside content",
  approvalField_to: "To",
  approvalField_recipient: "To",
  approvalField_subject: "Subject",
  approvalField_body: "Message",
  approvalField_title: "Title",
  approvalField_startIso: "Starts",
  approvalField_endIso: "Ends",
  approvalField_attendees: "Guests",
  approvalField_location: "Place",
  approvalField_description: "Details",
  approvalField_owner: "Account",
  approvalField_repo: "Repository",
  approvalField_pullNumber: "Pull request",
  approvalField_event: "Decision",
  approvalField_fileName: "File",
  approvalField_fileId: "File ID",
  approvalField_command: "Command",
  approvalField_cwd: "Folder",
  approvalField_path: "File path",
  approvalField_content: "Content",
  approvalField_name: "Name",
  approvalField_site: "Website",
  approvalField_username: "Username",
  approvalField_password: "Password",
  approvalField_cronExpression: "Schedule",
  approvalField_timezone: "Time zone",
  approvalField_prompt: "Instructions",
  approvalField_channel: "Channel",
  approvalsTitle: "Approvals",
  approvalsSubtitle:
    "Everything waiting for your OK — from chat, background tasks, routines, Telegram and webhooks.",
  approvalsPendingHeading: "Waiting for you",
  approvalsDecidedHeading: "Decided",
  approvalsEmpty: "Nothing is waiting for your approval.",
  approvalsDecidedEmpty: "No decisions yet.",
  approvalsDecidedLine: "{status} · {via} · {when}",
  approvalsVia_web: "on the web",
  approvalsVia_telegram: "on Telegram",
  approvalsVia_mac: "on the Mac",
  approvalsVia_api: "through the API",
  approvalsVia_none: "automatically",
  approvalsExecutedYes: "Action done",
  approvalsExecutedNo: "Action not done",
  approvalsOpenChat: "Open chat",
  approvalsChatEditHint: "To change it, edit the card in the chat.",
  approvalsNavLabel: "Approvals",
  approvalsNavBadge: "{count} waiting for your approval",
  approvalsAgeMinutes: "{minutes} min ago",
  approvalsAgeHours: "{hours} h ago",
  approvalsJustNow: "just now",
  approvalsLoadError: "Couldn't load approvals.",
  approvalsApprovedToast: "Approved.",
  approvalsDeniedToast: "Denied.",
  approvalsEditedToast: "Changed — now approve the new version.",
  approvalsShowHistory: "Show history",
  approvalsHideHistory: "Hide history",
  vaultTitle: "Vault",
  vaultSubtitle:
    "Website logins and connection tokens, stored encrypted. The assistant uses them by name and never sees or shows the values.",
  vaultNotConfigured: "The vault is not set up: SECRET_VAULT_KEY is missing.",
  vaultNotConfiguredHelp:
    "Add SECRET_VAULT_KEY (at least 32 characters) in Vercel. It is its own key — the sign-in secret is not used for the vault.",
  vaultColName: "Name",
  vaultColKind: "Type",
  vaultColLastUsed: "Last used",
  vaultColKeyVersion: "Key",
  vaultKind_oauth: "Connected account",
  vaultKind_site_login: "Website login",
  vaultKind_connector: "Connection",
  vaultNeverUsed: "Never",
  vaultEmpty: "Nothing stored yet.",
  vaultAddLogin: "Add a website login",
  vaultReplaceLogin: "Replace",
  vaultFormName: "Name (letters, numbers, - and _)",
  vaultFormSite: "Website address",
  vaultFormUsername: "Username or email",
  vaultFormPassword: "Password",
  vaultFormSubmit: "Continue",
  vaultFormNote: "You confirm on the next card before anything is stored.",
  vaultFormInvalid:
    "Fill in every field. The name can use letters, numbers, - and _.",
  vaultStored: "Login stored.",
  vaultDelete: "Delete",
  vaultDeleteConfirm:
    "Delete {name}? The assistant won't be able to use it any more. This can't be undone.",
  vaultDeleted: "Deleted.",
  vaultReveal: "Show",
  vaultHide: "Hide",
  vaultRevealNote: "Shown for {seconds} seconds. Each view is recorded.",
  vaultNoApiKeys:
    "API keys for AI providers are never entered here. They live in the Vercel settings.",
  vaultConnectHint:
    "Gmail, Calendar, Drive and GitHub tokens arrive through Connect in Setup.",
  vaultRotationPending:
    "Key change in progress: run the rotation job, then remove SECRET_VAULT_KEY_PREVIOUS.",
  vaultLegacyKey: "Old key",
  vaultLoadError: "Couldn't load the vault.",
  vaultConfirmTitle: "Confirm before storing",
  setupRow_google_send_label: "Sending from Gmail and Calendar",
  setupRow_google_send_missing:
    "To send emails and invitations you approve (and delete Drive files you approve), reconnect Google once and accept the wider permissions.",
  setupReconnectForSending: "Reconnect for sending",
  setupRow_google_send_ready:
    "Sending is allowed. Every send still asks you first.",
  setupOpenVault: "Open vault",
  telegramApprovalPrompt:
    "Approval needed ({origin}): {summary}\nCheck code {digest}. If you don't answer within 30 minutes, nothing is done.",
  telegramAlreadyDecided: "Already decided — nothing changed.",
  telegramApprovalExpired: "This approval expired. Nothing was done.",
  rulesAllowAutomatically: "Allow automatically",
  rulesAskFirst: "Ask first",
  rulesHardFloorRejected:
    "Sends, deletions, purchases, installs and stored logins always ask.",
  rulesLimitReached: "You can have at most 20 rules of each kind.",
  approvalTitle_gmailSendMessage: "Send this email",
  approvalTitle_calendarSendInvite: "Send this invitation",
  approvalTitle_githubSubmitReview: "Publish this review",
  approvalTitle_driveTrashFile: "Delete this Drive file",
  approvalTitle_vaultStoreSiteLogin: "Store this login",
  approvalTitle_cloudExec: "Run this command",
  approvalTitle_macExec: "Run this command on the Mac mini",
  approvalTitle_generic: "Approve this action",
  approvalsEditHeading: "Change before approving",
  approvalsEditNotAllowed: "This can't be edited here.",
  approvalsShortDigest: "Code {digest}",
  taskApprovalEdited: "You changed the action — it needs a new approval.",
} as const;

type Widen<T> = T extends string
  ? string
  : T extends readonly [string, string, string, string]
    ? readonly [string, string, string, string]
    : T;

export type UiCopy = { [K in keyof typeof en]: Widen<(typeof en)[K]> };

const tr: UiCopy = {
  assistant: "Asistan",
  pageTitle: "Asistan",
  history: "Geçmiş",
  openHistory: "Geçmişi aç",
  toggleSidebar: "Kenar çubuğunu aç/kapat",
  toggleSidebarSr: "Kenar çubuğunu aç/kapat",
  chatOptions: "Sohbet seçenekleri",
  accountMenu: "Hesap menüsü",
  guestLabel: "Misafir",
  chooseFile: "Dosya seç",
  uploadFiles: "Dosya yükle",
  checkingChatAvailability: "Sohbet durumu kontrol ediliyor…",
  chatSetupIncomplete:
    "Sohbet kurulumu henüz tamamlanmadı. Sohbet hazır olana kadar mesajın burada kalacak.",
  chatNotReady: "Sohbet hazır değil",
  waitForResponseToast: "Lütfen yanıt tamamlanana kadar bekleyin.",
  uploadFilesFailedToast: "Dosyalar yüklenemedi",
  liveVoiceChat: "Canlı sesli sohbet",
  startLiveVoiceChat: "Canlı sesli sohbeti başlat",
  liveVoiceConversation: "Canlı sesli görüşme",
  newChat: "Yeni sohbet",
  private: "Özel",
  sharedLink: "Paylaşılan bağlantı",
  greetingTitle: "Bugün sana nasıl yardımcı olabilirim?",
  greetingSubtitle:
    "Gününü planla, bir konuyu açık biçimde anlattır ya da hava durumuna bak.",
  suggestions: [
    "Gününü planlamama yardım et",
    "Bunu açıkça anlat",
    "Hava durumuna bak",
    "Hayalî bir gelen kutusunu keşfet",
  ],
  usageAndSettings: "Kullanım ve ayarlar",
  routinesAndTasks: "Rutinler ve görevler",
  memory: "Bellek",
  skillsLibrary: "Beceri kitaplığı",
  teammatesRoster: "Takım arkadaşları",
  setupChecklist: "Kurulum kontrol listesi",
  signOut: "Çıkış yap",
  backToChat: "Sohbete dön",
  deleteAllChats: "Tüm sohbetleri sil…",
  searchedWeb: "Web'de arandı",
  searchingWeb: "Web'de aranıyor…",
  searchFailed: "Web araması tamamlanamadı.",
  searchNoResults: "Sonuç bulunamadı.",
  searchSources: "Kaynaklar",
  composerPlaceholder: "Bir şey sor…",
  editPlaceholder: "Mesajını düzenle…",
  editingMessage: "Mesaj düzenleniyor",
  cancel: "Vazgeç",
  send: "Gönder",
  stop: "Durdur",
  attachFile: "Dosya ekle",
  dictateMessage: "Mesaj yazdır",
  stopDictation: "Yazdırmayı durdur",
  dictateTooltip: "Mesaj kutusuna sesle yazdır",
  stopDictationTooltip: "Yazdırmayı bitirmek için dokun",
  copy: "Kopyala",
  edit: "Düzenle",
  upvoteResponse: "Yanıtı beğen",
  downvoteResponse: "Yanıtı beğenme",
  toggleDarkMode: "Koyu temaya geç",
  toggleLightMode: "Açık temaya geç",
  accountLabel: "Hesap",
  signedInFallback: "Giriş yapıldı",
  loginToAccount: "Hesabına giriş yap",
  homeLabel: "Ev konumu",
  homeCityAriaLabel: "Ev şehri",
  noCitySaved: "Kayıtlı şehir yok",
  homeCityPlaceholder: "örn. Londra, İstanbul",
  useCurrentLocation: "Mevcut konumumu kullan",
  clearSavedLocation: "Kayıtlı konumu temizle",
  locationNotFoundError: "Bu konum bulunamadı. Yakın bir şehir deneyin.",
  locationUnsupportedError: "Bu tarayıcı konum paylaşamıyor.",
  locationPermissionDeniedError:
    "Konum izni verilmedi. Hiçbir şey kaydedilmedi.",
  historyToday: "Bugün",
  historyYesterday: "Dün",
  historyLastWeek: "Son 7 gün",
  historyLastMonth: "Son 30 gün",
  historyOlder: "Daha eski",
  emptyHistoryHint:
    "Sohbete başladığında geçmiş konuşmaların burada görünecek.",
  preview: "Önizle",
  save: "Kaydet",
  approve: "Onayla",
  alwaysAllow: "Her zaman izin ver",
  neverAllow: "Asla izin verme",
  undoRule: "Geri al",
  modelMenuHeading: "Asistanın nasıl yanıtlayacağını seç",
  modelMenuLabel: "Yanıt tarzı",
  modelSearchPlaceholder: "Ara",
  modelAutoName: "Otomatik",
  modelAutoDescription: "Hydrogen günlük / Neon zor ve araştırma",
  modelNeonDescription:
    "Her zaman Gemini 4 Neon — derin analiz, araştırma ve görsel üretim",
  jumpToLatest: "Son mesaja git",
  retryResponse: "Yanıtı yeniden dene",
  statusThinking: "Düşünüyor…",
  statusReplying: "Yanıt yazıyor…",
  statusWorking: "Üzerinde çalışıyor…",
  statusError: "Yanıt tamamlanamadı. Gelen kısım korundu.",
  statusInterrupted: "Yarıda kesildi, tekrar dene",
  interruptedAfterTool:
    "Bu yanıt bir araç çalıştıktan sonra durdu. İşlemi tekrarlamadan devam etmek için bir mesaj gönder.",
  interruptedMidFlightRestart:
    "Sunucu yeniden başlatılırken yarıda kesildi — yarım kalan işlem iki kez gönderilmemesi için tekrar çalıştırılmadı.",
  mascot: "Maskot",
  mascotStateIdle: "bekliyor",
  mascotStateThinking: "düşünüyor",
  mascotStateWorking: "çalışıyor",
  mascotStateDone: "bitti",
  // Long-chat summary
  earlierInChatTitle: "Sohbetin önceki kısmı",
  earlierInChatSubtitle: "Yenileme ve tekrar denemelerde korunan kısa özet",
  // Approval cards & badges
  badgeNeverSends: "Asla göndermez",
  badgeNoInvites: "Davet göndermez",
  badgePrivateDraft: "Özel taslak · Paylaşılmaz",
  badgeUnpublishedDraft: "Yayınlanmaz · Taslak",
  riskLow: "Düşük risk",
  riskMedium: "İnceleme",
  riskHigh: "Yüksek etki",
  riskCritical: "Kritik inceleme",
  fieldTo: "Kime",
  fieldSubject: "Konu",
  fieldMessage: "İleti",
  fieldTitle: "Başlık",
  fieldStart: "Başlangıç",
  fieldEnd: "Bitiş",
  fieldDocTitle: "Belge adı",
  fieldRepo: "Depo",
  fieldSchedule: "Zamanlama",
  technicalDetails: "Teknik ayrıntı",
  parameterDetails: "Parametre detayları",
  approvalDeclinedNotice: "Vazgeçildi — hiçbir taslak kaydedilmedi.",
  approvalExpiredNotice:
    "Bu sohbette yeni bir mesaj gönderildiği için onay süresi doldu.",
  approvalBlockedByRuleNotice:
    "Ayarlardaki 'Asla izin verme' kuralınız nedeniyle engellendi.",
  approvalSaving: "Kaydediliyor…",
  approvalSavedGmailDraft: "Gmail taslağı kaydedildi (gönderilmedi).",
  approvalSavedCalendarDraft: "Takvim taslak etkinliği kaydedildi.",
  approvalSavedDriveDraft: "Google Drive taslak belgesi kaydedildi.",
  approvalSavedGeneric: "Kaydedildi.",
  approvalSaveFailed: "Taslak kaydedilemedi.",
  approvalEmailValidationError:
    "Lütfen geçerli bir alıcı e-postası, konu ve ileti metni girin.",
  titleGmailDraft: "Gmail taslağı kaydet",
  titleDriveDraft: "Google Drive taslak belgesi",
  titleCalendarDraft: "Takvim taslak etkinliği",
  titleGithubDraft: "GitHub PR taslak incelemesi",
  titleVideoClip: "Video klibi oluştur",
  titleScheduleTask: "Zamanlanmış rutin oluştur",
  titleWeatherApproval: "Hava durumu sorgusunu onayla",
  titleOutboundDraft: "Mesaj taslağı kaydet",
  // Subpage navigation
  subpageSettings: "Ayarlar",
  subpageSetup: "Kurulum",
  subpageTeammates: "Takım arkadaşları",
  subpageMemory: "Bellek",
  subpageRoutines: "Rutinler",
  subpageSkills: "Beceriler",
  // Settings: Appearance, Memory, Capabilities, Language, Approval mode & Usage
  appearanceHeading: "Görünüm ve kişiselleştirme",
  appearanceDescription:
    "Temayı, maskot vurgu rengini ve hava durumu ile yerel saat için varsayılan ev konumunu ayarlayın.",
  appearanceLabel: "Görünüm",
  themeSystem: "Sistem",
  themeLight: "Açık",
  themeDark: "Koyu",
  memorySectionDescription:
    "Kişisel bilgilerinizin toplu listesini yapıştırın, kayıtlı anıları arayın veya düzenleyin ya da tümünü dışa aktarın. Özel Postgres'te saklanır ve sohbet ile seste otomatik kullanılır.",
  memoryManageTitle: "Belleği yönet ve liste yapıştır",
  memoryManageSubtitleSingular:
    "kayıtlı bilgi · Ara, düzenle, sil ve dışa aktar",
  memoryManageSubtitlePlural: "kayıtlı bilgi · Ara, düzenle, sil ve dışa aktar",
  memoryStatusSetupRequired:
    "Kurulum gerekli — Postgres bellek deposu bağlı değil",
  memoryStatusUnavailable: "Bellek deposuna şu an ulaşılamıyor",
  memoryStatusDisabled: "Bellek ortam ayarıyla devre dışı",
  openButton: "Aç",
  capabilitiesHeading: "Kişisel uygulamalar ve yetenekler",
  capabilitiesDescription:
    "Sohbet, arama, ses ve görseller otomatik olarak çalışır.",
  voiceCapabilityTitle: "Sesle yazdırma ve Canlı konuşma",
  voiceCapabilityDesc:
    "Otomatik dahildir — eller serbest konuşun veya sohbete yazdırın",
  imageCapabilityTitle: "Görsel Stüdyosu",
  imageCapabilityDesc:
    "Otomatik dahildir — görsel üretmek için sohbette isteyin",
  googleCapabilityTitle: "Gmail, Takvim ve Drive",
  googleCapabilityDesc:
    "Yalnızca okuma ve gönderilmemiş taslaklar — izniniz olmadan e-posta veya davet göndermez",
  githubCapabilityTitle: "GitHub Pull Request'leri",
  githubCapabilityOptional: "(isteğe bağlı)",
  githubCapabilityDesc:
    "PR'ları okuyun ve yayınlanmamış taslak incelemeler hazırlayın",
  statusActive: "Aktif",
  statusReady: "Hazır",
  statusStandby: "Beklemede",
  statusChecking: "Kontrol ediliyor…",
  statusConnected: "Bağlı",
  disconnectButton: "Bağlantıyı kes",
  connectGoogleButton: "Google'ı Bağla",
  openSetupButton: "Kurulumu aç",
  toastGoogleConnected: "Google Gmail, Takvim ve Drive bağlandı.",
  toastGithubConnected: "GitHub bağlandı.",
  toastGoogleDisconnected: "Google Workspace bağlantısı kesildi.",
  toastGithubDisconnected: "GitHub bağlantısı kesildi.",
  // Setup checklist & Firecrawl card
  setupHeading: "Kurulum kontrol listesi",
  setupSubtitle:
    "Temel sohbet, canlı ses, web araması ve görseller otomatik çalışır. Taslak yardımı istediğinizde kişisel uygulamalarınızı aşağıdan bağlayabilirsiniz.",
  setupLoadError: "Kurulum durumu şu an yüklenemedi.",
  setupRetry: "Tekrar dene",
  setupReconnect: "Yeniden bağla",
  setupDisconnect: "Bağlantıyı kes",
  setupConnect: "Bağla",
  setupReady: "Hazır",
  setupConnected: "Bağlı",
  setupOptional: "İsteğe bağlı",
  setupOpen: "Aç",
  setupItemCoreAiLabel: "Sohbet, web araması, ses ve görseller",
  setupItemCoreAiReady:
    "Google Cloud Vertex AI üzerinden otomatik olarak aktif (Gemini 4 Hydrogen -> Neon yönlendirmesi — uygulama içi kota yok).",
  setupItemCoreAiAction:
    "Vercel proje ayarlarında Vertex AI WIF (GOOGLE_VERTEX_PROJECT_ID + GOOGLE_VERTEX_WORKLOAD_AUDIENCE) değişkenlerini tanımlayın.",
  setupItemCoreAiBtn: "Vercel'i aç",
  setupItemGcpBillingLabel: "Google Cloud Faturalandırma (Vertex)",
  setupItemGcpBillingUnavailable:
    "Gerçek maliyet ve krediler doğrudan Google Cloud Billing üzerinden takip edilir. Ay içi verileri burada da görmek isterseniz Cloud Billing + BigQuery Billing Export'u etkinleştirin.",
  setupItemGcpBillingBtnEnable: "Fatura API'lerini aç",
  setupItemGcpBillingBtnGrant: "Fatura görüntüleme izni ver",
  setupItemGcpBillingBtnExport: "Fatura aktarımını aç",
  setupItemGcpBillingBtnOpen: "Cloud Billing'i aç",
  setupItemCopilotLabel: "Copilot Claude Haiku 5.5 yedek modeli (Bulut VM)",
  setupItemCopilotReady:
    "Bulut VM köprüsü üzerinden aktif (COPILOT_GITHUB_TOKEN tanımlı — yalnızca Vertex hata veya zaman aşımı durumunda devreye girer).",
  setupItemCopilotNeedToken:
    "Vercel ve Bulut VM sunucu ortam değişkenlerine COPILOT_GITHUB_TOKEN (Copilot Requests izinli GitHub belirteci) ekleyin.",
  setupItemCopilotNeedVm:
    "Claude Haiku 5.5 yedek modelini açmak için Bulut Bilgisayar VM bağlantısını kurun ve COPILOT_GITHUB_TOKEN ekleyin.",
  setupItemCopilotBtn: "Copilot belirteci",
  setupItemDbVaultLabel: "Özel veritabanı ve şifreli kasa",
  setupItemDbVaultReady:
    "Neon Postgres üzerinde AES-256-GCM şifreleme ile otomatik olarak aktif.",
  setupItemDbVaultAction: "Vercel üzerinden bir Postgres veritabanı bağlayın.",
  setupItemVercelStoresBtn: "Vercel Depoları",
  setupItemGoogleLabel: "Google Gmail, Takvim ve Drive",
  setupItemGoogleConnected:
    "Bağlı (yalnızca okuma ve gönderilmemiş taslaklar — izniniz olmadan e-posta veya davet göndermez).",
  setupItemGoogleConnectPrompt:
    "Okuma ve taslak yardımı için Google hesabınızı bağlamak üzere Bağla'ya dokunun.",
  setupItemGoogleManualPrompt:
    "Tek dokunuşla Google bağlantısı için bir Google OAuth istemcisi oluşturun.",
  setupItemGoogleEnableApisBtn: "Google API'lerini aç",
  setupItemGoogleCredsBtn: "Google Cloud Kimlik Bilgileri",
  setupItemGithubLabel: "GitHub Pull Request'leri",
  setupItemGithubConnected:
    "Bağlı (pull request'leri okur ve taslak incelemeler hazırlar).",
  setupItemGithubConnectPrompt:
    "GitHub hesabınızı bağlamak için Bağla'ya dokunun.",
  setupItemGithubOptionalPrompt:
    "İsteğe bağlı — PR taslak incelemeleri istiyorsanız ince ayarlı bir GitHub belirteci oluşturun.",
  setupItemGithubCreateTokenBtn: "GitHub belirteci oluştur",
  setupItemFirecrawlLabel:
    "Firecrawl web araması, sayfa okuma ve site haritası",
  setupItemFirecrawlReady:
    "Vercel ortam değişkenlerindeki FIRECRAWL_API_KEY ile aktif — sunucu taraflı arama, temiz URL-Markdown okuma ve site haritası.",
  setupItemFirecrawlOptional:
    "İsteğe bağlı — Uygulama içinde API anahtarı giriş alanı yoktur. 2 adımda bağlayın: 1) firecrawl.dev üzerinden anahtar alın. 2) Vercel Ortam Değişkenleri sayfasında FIRECRAWL_API_KEY olarak ekleyip yeniden dağıtın (redeploy).",
  setupItemFirecrawlManageBtn: "Anahtarı yönet",
  firecrawlStep1Button: "1. Firecrawl anahtarı al",
  firecrawlStep2VercelButton: "2. Vercel Ortam Değişkenleri",
  firecrawlNotConnectedTitle: "Firecrawl bağlı değil",
  firecrawlSetupSteps:
    "Uygulama içinde API anahtarı girilecek bir alan yoktur. 2 adımda bağlayın: 1) firecrawl.dev üzerinden API anahtarı oluşturun. 2) Vercel Ortam Değişkenleri sayfasını açıp FIRECRAWL_API_KEY olarak ekleyin ve yeniden dağıtın (redeploy).",
  firecrawlErrorFallback: "Firecrawl isteği tamamlanamadı.",
  firecrawlCardSearchTitle: "Firecrawl web araması",
  firecrawlCardScrapeTitle: "Firecrawl sayfa okuma (Markdown)",
  firecrawlCardMapTitle: "Firecrawl site haritası / tarama",
  firecrawlDiscoveredUrlsSuffix: "sayfa bağlantısı keşfedildi.",
  setupItemGeminiLiveLabel: "Canlı sesli sohbet (Gemini 3.8 Live)",
  setupItemGeminiLiveVertexReady:
    "Google Cloud Vertex AI üzerinden otomatik olarak aktif — ayrı API anahtarı gerekmez.",
  setupItemGeminiLiveKeyReady:
    "Aktif — eller serbest sesli sohbet Gemini 3.8 Live üzerinde çalışır.",
  setupItemGeminiLiveAction:
    "Eller serbest sesli sohbet için Google Cloud Vertex AI WIF yapılandırın.",
  setupItemGeminiLiveBtn: "Vertex AI",
  setupItemCloudVmLabel: "Bulut Bilgisayar (Linux VM)",
  setupItemCloudVmReady:
    "Google Cloud üzerinde aktif (görev geldiğinde otomatik uyanır).",
  setupItemCloudVmOptional:
    "İsteğe bağlı — uzak Linux ve tarayıcı çalıştırmak için Google Cloud sandbox köprüsünü bağlayın.",
  setupItemMacBridgeLabel: "Mac mini Tailscale köprüsü (tmux)",
  setupItemMacBridgeReady:
    "Özel Tailscale SSH üzerinden bağlı (yönetici olmayan botrunner, kayıtlı tmux oturumları).",
  setupItemMacBridgeOptional:
    "İsteğe bağlı — bağımsız tailscaled kurun ve ops/mac-bridge/setup-mac-bridge.sh betiğini çalıştırın.",
  setupItemRedisLabel: "Arka plan akış devamı ve hız sınırları",
  setupItemRedisReady:
    "Vercel Redis üzerinden aktif (yalnızca geçici hız sınırları ve akış devamı — kalıcı veri tutulmaz).",
  setupItemRedisUnreachable: "Redis adresi tanımlı ancak depoya ulaşılamadı.",
  setupItemRedisOptional:
    "İsteğe bağlı — mobilde yarım kalan akışların devamı için Vercel'de bir Redis deposu ekleyin.",
  usageHeading: "Vertex AI ve Kullanım Özeti",
  usageDescription:
    "Gerçek maliyet ve krediler doğrudan Google Cloud Billing üzerinden takip edilir; uygulama içinde yapay bütçe limiti veya kalan kredi tahmini üretilmez.",
  usageMtdCloudSpend: "Ay İçi Bulut Kullanımı",
  usageSourceGcpLive: "Google Cloud gerçek veri",
  usageUnavailableShort: "Geçici olarak kullanılamıyor",
  usageRemainingBudget: "Kalan Bulut Bütçesi",
  usageCloudBudgetSuffix: "GCP bütçesi",
  usageTotalTokensMonth: "Toplam Token (Ay)",
  usageInputTokensMonth: "Giriş Token (Ay)",
  usageOutputTokensMonth: "Çıkış Token (Ay)",
  usageModelCallsSuffix: "model çağrısı",
  usageThisMonth: "Bu ay",
  usageCloudBillingManagedNote:
    "Google Cloud Billing bağlı değil. Gerçek maliyet ve kredi bilgileri doğrudan Google Cloud Billing üzerinde yer alır — aşağıda yalnızca model bazlı token sayıları gösterilir.",
  usageOpenCloudBilling: "Google Cloud Billing'i aç",
  usageOpenInSetup: "Kurulumda aç",
  usageRefreshError:
    "Kullanım tablosu şu an yenilenemedi; sohbet kesintisiz devam eder.",
  usageColModel: "Model",
  usageColInputOutput: "Giriş / Çıkış",
  usageColTotalTokens: "Toplam Token",
  usageCallsSuffix: "çağrı",
  usageInputShort: "G",
  usageOutputShort: "Ç",
  languageLabel: "Arayüz dili",
  languageAuto: "Otomatik",
  languageEnglish: "English",
  languageTurkish: "Türkçe",
  approvalSettingsHeading: "İşlem onayları ve güvenlik",
  approvalSettingsDescription:
    "Asistanın taslak oluşturmadan veya dış işlemleri çalıştırmadan önce ne zaman soracağını seçin ve araç bazlı kuralları yönetin.",
  approvalModeAskEveryTime: "Her seferinde sor",
  approvalModeAskEveryTimeDesc:
    "Herhangi bir taslak kaydetmeden veya dış işlem çalıştırmadan önce onay kartı göster.",
  approvalModeDraftFirst: "Taslak hazırla, göndermeden önce sor",
  approvalModeDraftFirstDesc:
    "Gönderilmeyen özel taslakları otomatik kaydet; göndermeden veya dış işlem yapmadan önce mutlaka sor.",
  toolRulesHeading: "Kayıtlı araç onay kuralları",
  toolRulesEmpty:
    "Henüz özel bir araç kuralı yok. Herhangi bir onay kartında 'Her zaman izin ver' veya 'Asla izin verme' seçeneğini kullanabilirsiniz.",
  ruleBadgeAlwaysAllow: "Her zaman izin ver",
  ruleBadgeNeverAllow: "Asla izin verme",
  // Cloud computer & Screen handoff
  cloudComputerTitle: "Bulut Bilgisayar",
  cloudSleepingBadge: "Uykuda (boşta)",
  cloudWakingBadge: "Uyanıyor…",
  cloudRunningBadge: "Çalışıyor",
  cloudStatusDone: "Tamamlandı",
  cloudNeedsApproval: "Onay gerekiyor",
  cloudOpen: "Aç",
  cloudClosePreview: "Önizlemeyi gizle",
  cloudDownload: "İndir",
  cloudShowTerminal: "Terminal çıktısını göster",
  cloudHideTerminal: "Terminal çıktısını gizle",
  screenHandoffTitle: "Bulut Bilgisayar ekranında işlem gerekiyor",
  screenHandoffSafetyNote:
    "Şifre, 2FA kodu veya kurtarma anahtarlarını asla sohbete yazmayın. Adımı doğrudan Bulut Bilgisayar ekranında tamamlayın.",
  screenHandoffReasonLogin: "Giriş gerekiyor",
  screenHandoffReasonTwoFactor: "2FA doğrulaması",
  screenHandoffReasonCaptcha: "İnsan doğrulaması",
  screenHandoffOpenScreen: "Bulut Ekranını Aç",
  screenHandoffImHere: "Buradayım",
  screenHandoffNotNow: "Şimdi değil",
  screenHandoffConfirmed:
    "Teşekkürler — ekranda olduğunuz kaydedildi. Devam etmeye hazır.",
  screenHandoffDeferred:
    "Şimdilik duraklatıldı — bu sayfada başka işlem yapılmayacak.",
  // Routines: Smart quiet check-ins & Event triggers
  eventTriggersHeading: "Olay tetiklemeli rutinler",
  eventTriggersDescription:
    "Yeni bir olay geldiğinde rutini otomatik çalıştır (yeni Gmail e-postası ile başlar; Slack ve GitHub için genişletilebilir).",
  eventSourceGmail: "Yeni Gmail e-postası",
  eventSourceGithub: "GitHub olayı",
  eventSourceSlack: "Slack olayı",
  eventFilterLabel: "Olay filtresi (isteğe bağlı, örn. from:x.ai veya *)",
  saveEventTrigger: "Olay tetikleyicisini kaydet",
  checkNowButton: "Şimdi kontrol et",
  quietCheckInBadge:
    "Sessiz mod + 20 dk aktif sohbet atlama + sessiz geri çekilme",
  // Live Voice overlay
  liveVoiceConnecting: "Bağlanıyor…",
  liveVoiceListening: "Dinliyor",
  liveVoiceSpeakingInterrupt: "Konuşuyor · bölmek için dokun",
  liveVoiceReconnecting: "Yeniden bağlanıyor…",
  liveVoicePaused: "Duraklatıldı",
  liveVoiceUnavailable: "Ses kullanılamıyor",
  liveVoiceEnded: "Sona erdi",
  liveVoiceMicMuted: "Mikrofon kapalı",
  liveVoiceGettingReady: "Hazırlanıyor…",
  liveVoiceTapContinue: "Devam etmek için asistana dokun",
  liveVoiceUnmutePrompt: "Konuşmaya devam etmek için sesi aç",
  liveVoiceTalkPrompt: "Doğal konuşabilirsin. İstediğin an araya girebilirsin.",
  liveVoiceConnectCardHint: "Sohbette hesabı bağlamak için dokun",
  liveVoiceApprovalCardHint: "Sohbetteki onay kartını incelemek için dokun",
  replyErrorTimeoutFirstByte:
    "Model zamanında yanıt vermeye başlamadı, bu yüzden yanıt durduruldu.",
  replyErrorTimeoutIdle: "Model bu yanıtın ortasında metin göndermeyi bıraktı.",
  replyErrorDeadline: "Bu yanıt, tek bir tur için sunucu süre sınırına ulaştı.",
  replyErrorProviderUnavailable:
    "Model sağlayıcısı (Google Vertex AI) şu anda kullanılamıyor.",
  replyErrorToolFailed:
    "\u201c{tool}\u201d aracı başarısız oldu, bu yüzden yanıt tamamlanamadı.",
  replyErrorTruncated: "Bu yanıt modelin en uzun çıktı sınırına ulaştı.",
  replyErrorEmptyReply: "Model boş bir yanıt döndürdü.",
  replyErrorBridgeOffline:
    "Mac mini'n uykuda ya da çevrimdışı görünüyor — ona ulaşamadım.",
  replyErrorUnknown:
    "Yanıt şu anda tamamlanamadı. Mesajın kayıtlı — yeniden denemek için aşağıdaki düğmeye dokun.",
  replyErrorWorkBoundary:
    "Engellendi: Korn Ferry veya işveren gizli verileri kişisel Google AI modellerine gönderilemez.",
  replyErrorBilling:
    "Sağlayıcı (Google Cloud / Vertex AI) hesap kredi sınırına ulaşıldı. Sohbetin kayıtlı; kapasite açıldığında buradan devam edebilirsin.",
  replyErrorAuth:
    "Sohbet bağlantısının hesap ayarları kontrol edilmeli. Mesajın kayıtlı.",
  replyErrorContext:
    "Bu istek mevcut bağlama sığmıyor. Sohbetin kayıtlı; daha kısa bir istekle devam edebilirsin.",
  replyErrorRate:
    "Vertex AI kota veya anlık istek hızı sınırına (429) ulaşıldı. Biraz sonra aynı sohbetten yeniden deneyebilirsin.",
  replyErrorPartialKept: "Gelen kısım yukarıda korundu.",
  replyErrorPartialNone: "Kısmi yanıt korunmadı.",
  replyErrorRefLabel: "Referans",
  continueResponse: "Devam et",
  htmlViewPreview: "Önizleme",
  htmlViewCode: "Kod",
  htmlFullScreen: "Tam ekran",
  htmlExitFullScreen: "Tam ekrandan çık",
  htmlDownload: "İndir",
  htmlCopy: "Kopyala",
  htmlCopied: "Kopyalandı",
  htmlGenerating: "Sayfa yazılıyor…",
  htmlFrameTitle: "Sayfa önizlemesi",
  taskNeedsMacBridge:
    "Bu görev Mac mini köprüsünü gerektiriyor; köprü henüz kurulmadığı için görev çalışıyormuş gibi yapılmadı, durduruldu.",
  taskNeedsCloudBrowser:
    "Bu görev bulut tarayıcıyı gerektiriyor; tarayıcı henüz kurulmadığı için görev çalışıyormuş gibi yapılmadı, durduruldu.",
  taskQueuedBackground:
    "Arka planda başladı. Bu sayfayı kapatabilirsin; Görevler'den takip et.",
  taskQueuedForTick:
    "Sıraya alındı. Bir sonraki zamanlayıcı turunda başlayacak; Görevler'den takip et.",
  taskAwaitingApprovalFor: "{tool} çalıştırılmadan önce onayını bekliyor.",
  taskApprovalDenied: "{tool} için onay vermedin; çalıştırılmadı.",
  taskCancelledByOwner: "Sen iptal ettin.",
  taskSliceContinues:
    "Bu çalıştırma süre sınırına ulaştı; görev son kaydedilen adımdan yeni bir çalıştırmada devam ediyor.",
  taskModelFailed:
    "Model çağrısı başarısız oldu ({reason}), bu yüzden görev durdu. Hiçbir şey tamamlandı olarak işaretlenmedi.",
  taskModelRetrying:
    "Model şu an meşgul ({reason}); görev son kaydedilen adımdan yeniden denenecek.",
  taskModelGaveUp:
    "Tüm model hatları {n} denemeden sonra da meşguldü ({reason}; Gemini, ardından Copilot ve Mac mini yedekleri), bu yüzden görev durdu. Hiçbir şey tamamlandı olarak işaretlenmedi; daha sonra yeniden başlat.",
  taskNoModelReply:
    "Görev model yanıtı olmadan bitti, bu yüzden tamamlandı değil başarısız olarak işaretlendi.",
  taskStudioUnverified:
    "Studio görevi, kontroller başarıyla tamamlanmadan sona erdi.",
  taskResultSucceeded: "✅ Görev tamamlandı: {title}",
  taskResultFailed: "❌ Görev başarısız oldu: {title}",
  taskResultAwaitingApproval: "⏸ Görev onayını bekliyor: {title}",
  taskResultApprovalAction: "Çalıştırılmayı bekleyen: {tool}",
  taskResultApproveLink: "Onayla ya da reddet: {link}",
  taskResultApproveHint:
    "Görevler sayfasından onaylayabilir ya da reddedebilirsin.",
  taskResultsChatTitle: "Görev sonuçları",
  telegramChatTitle: "Telegram",
  telegramApprove: "Onayla",
  telegramDeny: "Reddet",
  telegramStartedBackground:
    "Başladım — bu biraz sürecek, arka planda üzerinde çalışıyorum. Bitince sana buradan yazacağım.",
  telegramNeedsApproval:
    "Bunu yapmadan önce onayın gerekiyor, bu yüzden bir görev olarak başlattım. Onay/ret bağlantısını buraya göndereceğim.",
  telegramTurnFailed:
    "Üzgünüm, şu an buna yanıt veremedim ({reason}). Birazdan tekrar dener misin?",
  telegramApproved: "Onaylandı — göreve devam ediyorum.",
  telegramDenied: "Reddedildi — o adım çalıştırılmayacak.",
  taskToolInterrupted:
    "{tool} sunucu yeniden başlarken yarıdaydı; bir şey tekrarlanmasın diye yeniden çalıştırılmadı.",
  taskDataBoundary:
    "Durduruldu: işveren/Korn Ferry materyali arka plan görevlerine gönderilemez.",
  taskWaitingForChildren: "{count} alt görevin bitmesi bekleniyor.",
  taskStepStarted: "{n}. çalıştırma başladı",
  taskStepModel: "Model adımı {n} ({model})",
  taskStepTool: "{tool} çalıştırıldı",
  taskStepToolFailed: "{tool} başarısız oldu",
  taskStepFinished: "Bitti",
  taskApprovedByOwner: "Onayladın; devam ediliyor.",
  tasksPageTitle: "Görevler",
  tasksRunning: "Çalışıyor",
  tasksWaitingOnYou: "Seni bekliyor",
  tasksDone: "Bitti",
  tasksEmpty: "Burada bir şey yok.",
  tasksCancel: "İptal et",
  tasksApprove: "Onayla",
  tasksDeny: "Reddet",
  tasksSteps: "Adımlar",
  tasksSubtasks: "Alt görevler",
  tasksLoadFailed: "Görevler yüklenemedi.",
  tasksStatusQueued: "Sırada",
  tasksStatusRunning: "Çalışıyor",
  tasksStatusAwaiting: "Onay gerekiyor",
  tasksStatusSucceeded: "Bitti",
  tasksStatusFailed: "Başarısız",
  tasksStatusCancelled: "İptal edildi",
  // Phase 3 — model seçici (D7, §5.6)
  modelGroupCloud: "Bulutta çalışır",
  modelGroupMac: "Mac mini'nizde çalışır",
  modelPayer_google_credit: "Google Cloud kredisi",
  modelPayer_claude_subscription: "Claude aboneliğiniz — Mac mini açık olmalı",
  modelPayer_chatgpt_plan: "ChatGPT planınız — Mac mini açık olmalı",
  modelPayer_ultra_plan: "Google AI Ultra planınız — Mac mini açık olmalı",
  modelPayer_copilot_subscription: "Copilot aboneliğiniz",
  modelReason_needs_mac: "Mac mini gerekli",
  modelReason_vertex_not_configured: "Google Cloud henüz bağlı değil",
  modelReason_fallback_only:
    "Yalnızca Google Cloud başarısız olursa kullanılır",
  modelReason_copilot_not_configured: "Copilot yedeği kurulu değil",
  modelConnect: "Bağla",
  modelHydrogenDescription: "Hızlı günlük yanıtlar",
  modelAutoPickedDescription:
    "Günlük işler için Hydrogen, zor sorular için Neon",
  modelFallbackFootnote:
    "Google Cloud yanıt vermeden önce başarısız olursa yerine Claude Haiku 5.5 yanıtlar (Copilot aboneliğinizden ödenir) ve yanıtta bu belirtilir.",
  modelTasksOnly: "Yalnızca arka plan görevleri",
  modelEffortLabel: "Düşünme",
  modelEffortMenuLabel: "Ne kadar düşüneceği",
  modelEffortAuto: "Otomatik",
  modelEffortAutoHint:
    "Otomatik, her mesaj için düşünme düzeyini kendisi seçer.",
  effort_low: "Düşük",
  effort_medium: "Orta",
  effort_high: "Yüksek",
  effort_xhigh: "Çok yüksek",
  modelSaveFailed: "Bu sohbetin modeli kaydedilemedi. Tekrar deneyin.",
  routineModelLabel: "Şununla çalışır",
  // Phase 3c — Routines page
  routines_title: "Rutinler ve bağlantılar",
  routines_subtitle:
    "Düzenli özetler oluşturun, arka plan görevlerini inceleyin ve hesaplarınızı tek dokunuşla bağlayın.",
  routines_badgeVaultActive: "Kasa etkin",
  routines_badgePreview: "Önizleme modu",
  routines_tabRoutines: "Rutinler ({count})",
  routines_tabTasks: "Görevler ({count})",
  routines_tabConnections: "Bağlantılar ({count})",
  routines_schedule_weekdays0800: "Hafta içi 08:00'de",
  routines_schedule_weekdays0730: "Hafta içi 07:30'da",
  routines_schedule_daily0900: "Her gün 09:00'da",
  routines_schedule_fridays1700: "Cuma günleri 17:00'de",
  routines_schedule_monthStart0830: "Ay sonu kapanışı: ayın 1–5'i 08:30'da",
  routines_schedule_custom: "Özel zamanlama…",
  routines_newHeading: "Yeni rutin",
  routines_whenLabel: "Ne zaman çalışsın ({timezone})",
  routines_customCronLabel: "Özel 5 alanlı cron zamanlaması",
  routines_timezoneLabel: "Saat dilimi",
  routines_instructionsLabel: "Asistan için talimatlar",
  routines_instructionsPlaceholder:
    "örn. Bugünkü takvimi ve öncelikleri 5 madde hâlinde özetle.",
  routines_saveButton: "Rutini kaydet",
  routines_saved: "Rutin kaydedildi.",
  routines_createFailed: "Rutin oluşturulamadı.",
  routines_updateFailed: "Rutin güncellenemedi.",
  routines_testRunQueued:
    "Deneme çalıştırması Arka plan görevleri sırasına eklendi.",
  routines_testRunFailed: "Deneme çalıştırması sıraya eklenemedi.",
  routines_empty:
    "Henüz kayıtlı rutin yok. Yukarıdan hazır bir şablon seçin ya da kendinizinkini oluşturun.",
  routines_statusActive: "Etkin",
  routines_statusPaused: "Duraklatıldı",
  routines_testRun: "Deneme çalıştır",
  routines_pause: "Duraklat",
  routines_resume: "Sürdür",
  routines_pauseAria: "Rutini duraklat",
  routines_resumeAria: "Rutini sürdür",
  routines_deleteAria: "Rutini sil",
  routines_nextWindow: "Sonraki zaman: {next} · Son çalışma: {last}",
  routines_lastRunNever: "hiç",
  routines_eventSourceLabel: "Kaynak",
  routines_eventStatus_active: "etkin",
  routines_eventStatus_webhook_ready: "webhook hazır",
  routines_eventStatus_extensible: "genişletilebilir",
  routines_eventFilterPlaceholder: "from:x.ai veya *",
  routines_eventTitleLabel: "Başlık (isteğe bağlı)",
  routines_eventTitlePlaceholder:
    "örn. x.ai bana e-posta gönderdiğinde yanıt taslağı hazırla",
  routines_eventInstructionsLabel: "Tetiklendiğinde talimatlar",
  routines_eventInstructionsPlaceholder:
    "Gelen e-postayı özetle ve gerekirse gönderilmemiş kısa bir yanıt taslağı hazırla.",
  routines_eventDefaultTitle: "{source} olayında: {prompt}",
  routines_eventSaveFailed: "Olay tetikleyicisi kaydedilemedi.",
  routines_eventPollResult:
    "Gelen kutusu kontrol edildi — {count} rutin tetiklendi.",
  routines_eventFilterPrefix: "filtre: {filter}",
  routines_eventDeleteAria: "Olay tetikleyicisini sil",
  routines_tasksSetupTitle:
    "Arka plan görev deposu bu önizleme veritabanına henüz bağlı değil",
  routines_tasksSetupBody:
    "Normal sohbet her zamanki gibi çalışır. Kalıcı arka plan çalıştırmaları, isteğe bağlı görev tabloları yalıtılmış bir veritabanında etkinleştirildiğinde açılır.",
  routines_tasksEmpty: "Şu anda çalışan arka plan görevi yok.",
  routines_taskApprove: "Onayla",
  routines_taskCancel: "İptal et",
  routines_taskApproved: "Görev onaylandı.",
  routines_vaultIncludedTitle: "Otomatik olarak dahil — API anahtarı gerekmez",
  routines_vaultIncludedBody:
    "Sohbet (Google Cloud'da Gemini 4), web araması, sesle yazdırma, canlı konuşma ve Görsel Stüdyo oturum açmanızla hemen çalışır.",
  routines_googleTitle: "Google Gmail, Takvim ve Drive",
  routines_googleBody:
    "Tek dokunuşla Google girişi · yalnızca okuma ve gönderilmemiş taslaklar; onayınız olmadan asla göndermez.",
  routines_checking: "Kontrol ediliyor…",
  routines_connected: "Bağlı",
  routines_disconnect: "Bağlantıyı kes",
  routines_connectGoogle: "Google'ı bağla",
  routines_githubTitle: "GitHub Çekme İstekleri",
  routines_optional: "(isteğe bağlı)",
  routines_githubBody:
    "PR'leri ve sorunları okur, yayımlanmamış taslak incelemeler hazırlar.",
  routines_setupChecklist: "Kurulum listesi",
  // Phase 3c — Skills page
  skills_subtitle:
    "Yalnızca bir mesaja {code} eklediğinizde yüklenen yeniden kullanılabilir yönergeler; günlük sohbet hızlı ve hafif kalır.",
  skills_builtIn: "Yerleşik",
  skills_copy: "Kopyala",
  skills_copied: "{mention} kopyalandı",
  skills_deleteAria: "{name} becerisini sil",
  skills_showInstructions: "Talimatları göster",
  skills_newHeading: "Yeni özel beceri",
  skills_nameLabel: "Ad",
  skills_namePlaceholder: "örn. Kapanış Kontrol Listesi",
  skills_summaryLabel: "Özet",
  skills_summaryPlaceholder:
    "Bu yönergenin ne zaman kullanılacağını anlatan tek satır",
  skills_instructionsLabel: "Talimatlar",
  skills_instructionsPlaceholder:
    "@skill:ad kullanıldığında uygulanan adım adım yönergeler…",
  skills_saveButton: "Beceriyi kaydet",
  skills_saved: "Beceri kitaplığa kaydedildi.",
  skills_saveFailed: "Beceri kaydedilemedi.",
  modelUnavailableBadge: "{model} için Mac mini gerekli — {used} yanıtladı",
  modelCopilotFallbackBadge: "{model} yanıtladı (Copilot yedeği)",
  modelMacBridgeFallbackBadge: "{model} yanıtladı (yedek)",
  modelConnectCardTitle: "{model} şu an kullanılamıyor",
  modelConnectCardBody_needs_mac:
    "{model} yalnızca Mac mini'deki kendi aboneliğinizle çalışır ve Mac mini bağlantısı henüz kurulmadı. O zamana kadar Google Cloud'daki Gemini ile yanıtlıyorum.",
  modelConnectCardBody_vertex_not_configured:
    "Google Cloud henüz bağlı değil, bu yüzden {model} yanıt veremez.",
  modelConnectCardBody_copilot_not_configured:
    "Copilot yedeği kurulu değil, bu yüzden {model} devreye giremez.",
  modelConnectCardBody_fallback_only:
    "{model} yalnızca Google Cloud başarısız olduğunda otomatik kullanılır.",
  modelConnectCardAction: "Kurulumu aç",
  // Phase 3 — Kurulum merkezi
  setupHubHeading: "Kurulum",
  setupHubSubtitle:
    "Neyin çalıştığı, neyin eksik olduğu ve nereden düzeltileceği. Buradaki hiçbir şey asistanı maliyet yüzünden durdurmaz — Google Cloud yalnızca uyarı gönderir.",
  setupSection_models: "Modeller",
  setupSection_you_connect: "Sizin bağladıklarınız",
  setupSection_set_up_for_you: "Sizin için kurulanlar",
  setupSection_devices: "Cihazlar",
  setupSection_usage: "Kullanım",
  setupSectionHint_models:
    "Hangi yapay zekâ modellerinin yanıt verebildiği ve kimin ödediği.",
  setupSectionHint_you_connect:
    "Yalnızca sizin bağlayabileceğiniz hesaplar. Her biri tek tık; istediğiniz zaman bağlantıyı kesebilirsiniz.",
  setupSectionHint_set_up_for_you:
    "Geliştiricinizin barındırma ayarlarına bir kez eklediği hizmetler. Biri eksikse not, hangi ayarın ekleneceğini söyler.",
  setupSectionHint_devices: "Asistanın üzerinde çalışabildiği bilgisayarlar.",
  setupSectionHint_usage:
    "Google Cloud'un bu ay ne kadar ücretlendirdiği ve her modelin kaç kelime (token) kullandığı.",
  setupStatus_ready: "Hazır",
  setupStatus_action_needed: "İşlem gerekli",
  setupStatus_optional: "İsteğe bağlı",
  setupStatus_later: "Daha sonra",
  setupMissingSettings: "Eksik ayar: {vars}",
  setupHowToConnect: "Nasıl bağlanır",
  setupRow_model_cloud_label: "Google Cloud'da Gemini",
  setupRow_model_cloud_ready:
    "Çalışıyor. Sohbet, araştırma, ses ve görseller Gemini 4 Hydrogen ve Neon ile çalışır; Google Cloud kredinizden ödenir.",
  setupRow_model_cloud_missing:
    "Asistan henüz Google Cloud'a ulaşamıyor, bu yüzden sohbet yanıt vermez. Geliştiricinizden Google Cloud bağlantı ayarlarını eklemesini isteyin.",
  setupRow_model_copilot_label: "Yedek model (Copilot ile Claude Haiku)",
  setupRow_model_copilot_ready:
    "Çalışıyor. Yalnızca Google Cloud başarısız olursa devreye girer; Copilot aboneliğinizden ödenir.",
  setupRow_model_copilot_missing:
    "Henüz yedek yok: Google Cloud başarısız olursa sohbet yanıt yerine hata gösterir.",
  setupRow_model_mac_claude_label: "Claude (Claude aboneliğiniz)",
  setupRow_model_mac_claude_ready: "Mac mini üzerinden kullanılabilir.",
  setupRow_model_mac_claude_missing:
    "Planlanan Mac mini bağlantısı gerekiyor. O zamana kadar Claude seçicide gri görünür.",
  setupRow_model_mac_codex_label: "GPT (ChatGPT planınız)",
  setupRow_model_mac_codex_ready: "Mac mini üzerinden kullanılabilir.",
  setupRow_model_mac_codex_missing:
    "Planlanan Mac mini bağlantısı gerekiyor. O zamana kadar GPT seçicide gri görünür.",
  setupRow_gmail_label: "Gmail",
  setupRow_gmail_ready:
    "Bağlı. Yalnızca okuma ve taslak — size sormadan hiçbir şey gönderilmez.",
  setupRow_gmail_missing:
    "Bağlı değil. Bağla'ya tıklayıp Google ile giriş yapın.",
  setupRow_calendar_label: "Google Takvim",
  setupRow_calendar_ready: "Bağlı. Asistan takviminizi okuyabilir.",
  setupRow_calendar_missing:
    "Bağlı değil. Bağla'ya tıklayıp Google ile giriş yapın.",
  setupRow_drive_label: "Google Drive",
  setupRow_drive_ready: "Bağlı. Asistan dosyalarınızı bulup okuyabilir.",
  setupRow_drive_missing:
    "Bağlı değil. Bağla'ya tıklayıp Google ile giriş yapın.",
  setupRow_github_label: "GitHub",
  setupRow_github_ready:
    "Bağlı. Çekme istekleri okunabilir ve inceleme taslakları hazırlanabilir.",
  setupRow_github_missing:
    "Bağlı değil. Bağla'ya tıklayıp GitHub ile giriş yapın.",
  setupRowGoogleServiceOff:
    "Giriş yapıldı, ancak {service} Google Cloud'da kapalı. Düğmeyle bir kez açın.",
  setupRowGoogleSignInMissing:
    "Bu uygulama için Google ile giriş henüz kurulmadı, bu yüzden Bağla çalışmaz. Geliştiricinizden eklemesini isteyin.",
  setupRow_database_label: "Veritabanı",
  setupRow_database_ready:
    "Çalışıyor. Sohbetler, görevler ve ayarlar kaydediliyor.",
  setupRow_database_missing:
    "Veritabanı yok, bu yüzden ziyaretler arasında hiçbir şey kaydedilmez.",
  setupRow_vault_label: "Şifreler ve anahtarlar için kilitli kasa",
  setupRow_vault_ready:
    "Çalışıyor. Bağlı hesaplar şifrelenmiş olarak saklanıyor.",
  setupRow_vault_missing:
    "Kasanın kilit anahtarı yok, bu yüzden hesaplar güvenle bağlanamaz.",
  setupRow_redis_label: "Hızlı bellek (devam etme ve hız sınırları)",
  setupRow_redis_ready:
    "Çalışıyor. Telefon yeniden bağlandığında yanıt kaldığı yerden sürer.",
  setupRow_redis_missing:
    "Kurulu değil. Yanıtlar yine çalışır, ancak kopan bağlantı yanıtın ortasından devam edemez.",
  setupRow_redis_unreachable:
    "Kurulu, ancak şu an yanıt vermiyor. Yanıtlar yine çalışır.",
  setupRow_files_label: "Dosya deposu",
  setupRow_files_ready:
    "Çalışıyor. Yüklemeler, görseller ve videolar gizli olarak saklanıyor.",
  setupRow_files_missing:
    "Dosya deposu yok, bu yüzden yüklemeler ve üretilen görseller kaydedilemez.",
  setupRow_schedule_label: "Zamanlayıcı (rutinler zamanında)",
  setupRow_schedule_ready:
    "Çalışıyor. Rutinler dakikalık zamanlayıcıyla zamanında başlar.",
  setupRow_schedule_missing:
    "Rutinler henüz kendiliğinden başlayamıyor. Zamanlayıcının gizli ayarı eksik.",
  setupRow_firecrawl_label: "Web sayfası okuyucu (Firecrawl)",
  setupRow_firecrawl_ready:
    "Çalışıyor. Asistan web sayfalarını okuyup haritalayabilir.",
  setupRow_firecrawl_missing:
    "Kurulu değil, bu yüzden asistan web sayfalarının tamamını okuyamaz (arama yine çalışır).",
  setupRow_telegram_label: "Telegram",
  setupRow_telegram_ready:
    "Çalışıyor. Telegram'dan sohbet edebilir ve görevleri onaylayabilirsiniz.",
  setupRow_telegram_missing:
    "Kurulu değil, bu yüzden Telegram mesajları asistana ulaşmaz.",
  setupRow_voice_label: "Sesli konuşmalar",
  setupRow_voice_ready: "Çalışıyor. Eller serbest ses Gemini Live ile çalışır.",
  setupRow_voice_missing: "Ses kapalı ya da Google Cloud bağlı değil.",
  setupRow_cloud_computer_label: "Bulut bilgisayar",
  setupRow_cloud_computer_ready:
    "Çalışıyor. Asistanın tarayıcıya ihtiyacı olduğunda gizli bir Linux bilgisayar uyanır.",
  setupRow_cloud_computer_missing:
    "Kurulu değil. Tarayıcı görevleri ve Copilot yedeği çalışamaz.",
  setupRow_mac_mini_label: "Mac mini",
  setupRow_mac_mini_ready:
    "Eski uzaktan bağlantı kurulu. Claude ve GPT'yi üzerinde çalıştırmak yeni Mac mini bağlantısıyla gelecek (planlandı).",
  setupRow_mac_mini_missing:
    "Henüz bağlı değil. Yeni Mac mini bağlantısı (planlandı) Claude ve GPT'nin kendi aboneliklerinizle çalışmasını sağlayacak.",
  setupRow_gcp_spend_label: "Bu ayki Google Cloud harcaması",
  setupRow_gcp_spend_ready:
    "Bu ay {spent} kullanıldı · Google Cloud bütçenizde {left} kaldı",
  setupRow_gcp_spend_ready_no_budget: "Bu ay {spent} kullanıldı",
  setupRow_gcp_spend_missing:
    "Henüz bağlı değil. Geliştiricinizden Google Cloud fatura dışa aktarımını açmasını ve iki ayarını eklemesini isteyin. Kesin rakamlar her zaman Google Cloud fatura sayfasındadır.",
  setupRow_budget_alert_label: "Google Cloud bütçe uyarısı (yalnızca e-posta)",
  setupRow_budget_alert_ready:
    "Kurulu. Harcama sınırlarınızı geçince Google Cloud size e-posta gönderir. Asistanı asla durdurmaz.",
  setupRow_budget_alert_missing:
    "Önerilir: harcama artınca e-posta almak için Google Cloud'da bir bütçe uyarısı oluşturun. Yalnızca e-posta gönderir; hiçbir şeyi durdurmaz.",
  setupRow_budget_alert_unknown:
    "Henüz kontrol edilemiyor (fatura bağlı değil). Önerilir: Google Cloud'da bir bütçe uyarısı oluşturun — size e-posta gönderir, hiçbir şeyi durdurmaz.",
  setupOpenBilling: "Google Cloud faturalandırmayı aç",
  setupCreateBudgetAlert: "Bütçe uyarısı oluştur",
  setupOpenDevices: "Cihazlar",
  setupTokensHeading: "Bu ay kullanılan kelimeler (token)",
  setupTokensColModel: "Model",
  setupTokensColLane: "Nerede çalışır / kim öder",
  setupTokensColIn: "Giriş",
  setupTokensColOut: "Çıkış",
  setupTokensEmpty: "Bu ay henüz model kullanımı kaydedilmedi.",
  lane_vertex: "Google Cloud kredisi",
  lane_copilot: "Copilot aboneliği",
  lane_mac_claude: "Mac mini · Claude aboneliği",
  lane_mac_codex: "Mac mini · ChatGPT planı",
  lane_mac_agy: "Mac mini · Google AI Ultra planı",
  lane_media: "Google Cloud kredisi (görsel, video, ses)",
  // Phase 4: approvals, vault v2
  taskApprovalExpired:
    "{tool} için onay 30 dakika içinde verilmedi. İşlem yapılmadı.",
  taskApprovalRefused:
    "{tool} çalıştırılmadı: onaylanan işlem değişmiş ya da zaten kullanılmış. Yeniden onay gerekiyor.",
  approvalAllowOnce: "Bir kez izin ver",
  approvalAlwaysAllow: "Her zaman izin ver",
  approvalDeny: "Reddet",
  approvalEdit: "Düzenle",
  approvalSaveEdit: "Değişiklikleri kaydet",
  approvalCancelEdit: "Vazgeç",
  approvalDigestLabel: "Kontrol kodu",
  approvalWhatHappens: "Ne yapılacak",
  approvalWarnIrreversible: "Bu işlem geri alınamaz.",
  approvalWarnSharesOutside: "Bu işlem verilerini bu sohbetin dışına gönderir.",
  approvalWarnSpendsMoney: "Bu işlem para harcar.",
  approvalWarnStoresCredential: "Bu işlem kasana bir parola kaydeder.",
  approvalWarnInstalls: "Bu işlem yeni bir şey kurar.",
  approvalWarnUntrusted:
    "Bu öneri {source} okunduktan sonra geldi. O içerik senden gelmedi — dikkatle kontrol et.",
  approvalWarnSuspicious:
    "Metin, asistanı kandırmaya çalışan talimatlar içeriyor gibi görünüyor.",
  approvalHardFloorNote:
    "Bu tür işlemler her zaman sana sorulur. “Her zaman izin ver” seçeneği yoktur.",
  approvalAlreadyDecided: "Bu zaten yanıtlandı.",
  approvalDecidedElsewhere: "Başka bir yerden yanıtlandı: {status}.",
  approvalExpiresIn: "{minutes} dk içinde süresi dolar",
  approvalWaitsForYou: "Sen yanıtlayana kadar bekler",
  approvalEditInvalidates: "Değiştirirsen yeniden onay gerekir.",
  approvalClass_send: "Gönderme",
  approvalClass_destructive: "Silme",
  approvalClass_purchase: "Satın alma",
  approvalClass_install: "Kurulum",
  approvalClass_credential: "Giriş bilgisi kaydetme",
  "approvalClass_local-control": "Mac'ini kontrol etme",
  approvalClass_spend: "Harcama",
  approvalClass_write: "Değişiklik",
  approvalClass_read: "Okuma",
  approvalStatus_pending: "Onayını bekliyor",
  approvalStatus_approved: "Onaylandı",
  approvalStatus_denied: "Reddedildi",
  approvalStatus_expired: "Süresi doldu — yapılmadı",
  approvalStatus_superseded: "Düzenlemeyle değiştirildi",
  approvalStatus_executed: "Yapıldı",
  approvalOrigin_chat: "Sohbet",
  approvalOrigin_task: "Arka plan görevi",
  approvalOrigin_routine: "Rutin",
  approvalOrigin_telegram: "Telegram",
  approvalOrigin_webhook: "Webhook",
  approvalOrigin_voice: "Sesli",
  approvalOrigin_vault: "Kasa",
  approvalSource_web: "bir web sayfası",
  approvalSource_gmail: "bir e-posta",
  approvalSource_drive: "bir Drive dosyası",
  approvalSource_calendar: "bir takvim etkinliği",
  approvalSource_github: "GitHub",
  approvalSource_webhook: "bir webhook",
  approvalSource_attachment: "ekli bir dosya",
  "approvalSource_cloud-browser": "bulut tarayıcıda açılan bir sayfa",
  "approvalSource_outside-content": "dış içerik",
  approvalField_to: "Kime",
  approvalField_recipient: "Kime",
  approvalField_subject: "Konu",
  approvalField_body: "İleti",
  approvalField_title: "Başlık",
  approvalField_startIso: "Başlangıç",
  approvalField_endIso: "Bitiş",
  approvalField_attendees: "Davetliler",
  approvalField_location: "Yer",
  approvalField_description: "Ayrıntılar",
  approvalField_owner: "Hesap",
  approvalField_repo: "Depo",
  approvalField_pullNumber: "Çekme isteği",
  approvalField_event: "Karar",
  approvalField_fileName: "Dosya",
  approvalField_fileId: "Dosya kimliği",
  approvalField_command: "Komut",
  approvalField_cwd: "Klasör",
  approvalField_path: "Dosya yolu",
  approvalField_content: "İçerik",
  approvalField_name: "Ad",
  approvalField_site: "Web sitesi",
  approvalField_username: "Kullanıcı adı",
  approvalField_password: "Parola",
  approvalField_cronExpression: "Zamanlama",
  approvalField_timezone: "Saat dilimi",
  approvalField_prompt: "Yönerge",
  approvalField_channel: "Kanal",
  approvalsTitle: "Onaylar",
  approvalsSubtitle:
    "Sohbet, arka plan görevleri, rutinler, Telegram ve webhook'lardan onayını bekleyen her şey.",
  approvalsPendingHeading: "Onayını bekleyenler",
  approvalsDecidedHeading: "Yanıtlananlar",
  approvalsEmpty: "Onayını bekleyen bir şey yok.",
  approvalsDecidedEmpty: "Henüz yanıtlanan bir şey yok.",
  approvalsDecidedLine: "{status} · {via} · {when}",
  approvalsVia_web: "web'den",
  approvalsVia_telegram: "Telegram'dan",
  approvalsVia_mac: "Mac'ten",
  approvalsVia_api: "API üzerinden",
  approvalsVia_none: "otomatik",
  approvalsExecutedYes: "İşlem yapıldı",
  approvalsExecutedNo: "İşlem yapılmadı",
  approvalsOpenChat: "Sohbeti aç",
  approvalsChatEditHint: "Değiştirmek için sohbetteki kartı düzenle.",
  approvalsNavLabel: "Onaylar",
  approvalsNavBadge: "Onayını bekleyen {count} işlem",
  approvalsAgeMinutes: "{minutes} dk önce",
  approvalsAgeHours: "{hours} sa önce",
  approvalsJustNow: "az önce",
  approvalsLoadError: "Onaylar yüklenemedi.",
  approvalsApprovedToast: "Onaylandı.",
  approvalsDeniedToast: "Reddedildi.",
  approvalsEditedToast: "Değiştirildi — şimdi yeni hâlini onayla.",
  approvalsShowHistory: "Geçmişi göster",
  approvalsHideHistory: "Geçmişi gizle",
  vaultTitle: "Kasa",
  vaultSubtitle:
    "Web sitesi girişleri ve bağlantı anahtarları şifreli saklanır. Asistan bunları adıyla kullanır; değerlerini asla görmez ya da göstermez.",
  vaultNotConfigured: "Kasa kurulmamış: SECRET_VAULT_KEY eksik.",
  vaultNotConfiguredHelp:
    "Vercel'de SECRET_VAULT_KEY ekle (en az 32 karakter). Bu ayrı bir anahtardır — giriş anahtarı kasa için kullanılmaz.",
  vaultColName: "Ad",
  vaultColKind: "Tür",
  vaultColLastUsed: "Son kullanım",
  vaultColKeyVersion: "Anahtar",
  vaultKind_oauth: "Bağlı hesap",
  vaultKind_site_login: "Web sitesi girişi",
  vaultKind_connector: "Bağlantı",
  vaultNeverUsed: "Hiç",
  vaultEmpty: "Henüz kayıtlı bir şey yok.",
  vaultAddLogin: "Web sitesi girişi ekle",
  vaultReplaceLogin: "Değiştir",
  vaultFormName: "Ad (harf, rakam, - ve _)",
  vaultFormSite: "Web sitesi adresi",
  vaultFormUsername: "Kullanıcı adı veya e-posta",
  vaultFormPassword: "Parola",
  vaultFormSubmit: "Devam et",
  vaultFormNote: "Bir şey kaydedilmeden önce bir sonraki kartta onaylarsın.",
  vaultFormInvalid:
    "Tüm alanları doldur. Ad yalnızca harf, rakam, - ve _ içerebilir.",
  vaultStored: "Giriş bilgisi kaydedildi.",
  vaultDelete: "Sil",
  vaultDeleteConfirm:
    "{name} silinsin mi? Asistan artık onu kullanamaz. Bu işlem geri alınamaz.",
  vaultDeleted: "Silindi.",
  vaultReveal: "Göster",
  vaultHide: "Gizle",
  vaultRevealNote: "{seconds} saniye gösterilir. Her görüntüleme kayda geçer.",
  vaultNoApiKeys:
    "Yapay zekâ sağlayıcılarının API anahtarları buraya girilmez. Vercel ayarlarında durur.",
  vaultConnectHint:
    "Gmail, Takvim, Drive ve GitHub anahtarları Kurulum'daki Bağlan düğmesiyle gelir.",
  vaultRotationPending:
    "Anahtar değişimi sürüyor: döndürme işini çalıştır, sonra SECRET_VAULT_KEY_PREVIOUS'u kaldır.",
  vaultLegacyKey: "Eski anahtar",
  vaultLoadError: "Kasa yüklenemedi.",
  vaultConfirmTitle: "Kaydetmeden önce onayla",
  setupRow_google_send_label: "Gmail ve Takvim'den gönderme",
  setupRow_google_send_missing:
    "Onayladığın e-postaları ve davetleri göndermek (ve onayladığın Drive dosyalarını silmek) için Google'ı bir kez yeniden bağla ve daha geniş izinleri kabul et.",
  setupReconnectForSending: "Göndermek için yeniden bağla",
  setupRow_google_send_ready:
    "Gönderme açık. Her gönderim yine önce sana sorulur.",
  setupOpenVault: "Kasayı aç",
  telegramApprovalPrompt:
    "Onay gerekiyor ({origin}): {summary}\nKontrol kodu {digest}. 30 dakika içinde yanıtlamazsan hiçbir şey yapılmaz.",
  telegramAlreadyDecided: "Bu zaten yanıtlandı — bir şey değişmedi.",
  telegramApprovalExpired: "Bu onayın süresi doldu. Hiçbir şey yapılmadı.",
  rulesAllowAutomatically: "Otomatik izin ver",
  rulesAskFirst: "Önce sor",
  rulesHardFloorRejected:
    "Gönderme, silme, satın alma, kurulum ve giriş bilgisi kaydetme her zaman sorulur.",
  rulesLimitReached: "Her türden en fazla 20 kural olabilir.",
  approvalTitle_gmailSendMessage: "Bu e-postayı gönder",
  approvalTitle_calendarSendInvite: "Bu daveti gönder",
  approvalTitle_githubSubmitReview: "Bu incelemeyi yayınla",
  approvalTitle_driveTrashFile: "Bu Drive dosyasını sil",
  approvalTitle_vaultStoreSiteLogin: "Bu giriş bilgisini kaydet",
  approvalTitle_cloudExec: "Bu komutu çalıştır",
  approvalTitle_macExec: "Bu komutu Mac mini'de çalıştır",
  approvalTitle_generic: "Bu işlemi onayla",
  approvalsEditHeading: "Onaylamadan önce değiştir",
  approvalsEditNotAllowed: "Bu burada düzenlenemez.",
  approvalsShortDigest: "Kod {digest}",
  taskApprovalEdited: "İşlemi değiştirdin — yeniden onay gerekiyor.",
};

export const uiCopy: { readonly en: UiCopy; readonly tr: UiCopy } = {
  en,
  tr,
};

export type UiLocale = keyof typeof uiCopy;

export const DEFAULT_UI_LOCALE: UiLocale = "en";

export function getCopy(locale: UiLocale = DEFAULT_UI_LOCALE): UiCopy {
  return uiCopy[locale] ?? uiCopy.en;
}

export function formatMemorySummaryStatus(
  summary:
    | {
        status?: string;
        toolsEnabled?: boolean;
        profileFacts?: readonly unknown[];
      }
    | null
    | undefined,
  opts: { loading?: boolean; hasError?: boolean; locale?: UiLocale } = {}
): string {
  const copy = getCopy(opts.locale ?? DEFAULT_UI_LOCALE);
  if (opts.hasError) {
    return copy.memoryStatusUnavailable;
  }
  if (opts.loading || !summary) {
    return copy.statusChecking;
  }
  if (summary.status === "setup_required") {
    return copy.memoryStatusSetupRequired;
  }
  if (summary.toolsEnabled === false) {
    return copy.memoryStatusDisabled;
  }
  const count = summary.profileFacts?.length ?? 0;
  return `${count} ${
    count === 1
      ? copy.memoryManageSubtitleSingular
      : copy.memoryManageSubtitlePlural
  }`;
}

export type CloudBillingMissingCode =
  | "wif_not_configured"
  | "oidc_unavailable"
  | "api_disabled"
  | "billing_permission_denied"
  | "bigquery_export_missing"
  | "timeout"
  | "http_error";

export function formatCloudBillingUnavailableReason(
  gcp:
    | {
        missingCode?: CloudBillingMissingCode | null;
        missingDetail?: string | null;
        missingReason?: string | null;
        projectId?: string | null;
        billingAccountId?: string | null;
      }
    | null
    | undefined,
  locale: UiLocale = DEFAULT_UI_LOCALE
): string {
  const projectLabel = gcp?.projectId || "GCP";
  const acctLabel =
    gcp?.billingAccountId ||
    (locale === "tr" ? "faturalandırma hesabınız" : "your billing account");
  const detail = gcp?.missingDetail?.trim() || "Cloud Billing API";
  switch (gcp?.missingCode) {
    case "wif_not_configured":
      return locale === "tr"
        ? "Vertex AI Workload Identity Federation (GOOGLE_VERTEX_PROJECT_ID + GOOGLE_VERTEX_WORKLOAD_AUDIENCE) bu ortamda tanımlı değil."
        : "Vertex AI Workload Identity Federation (GOOGLE_VERTEX_PROJECT_ID + GOOGLE_VERTEX_WORKLOAD_AUDIENCE) is not configured in this environment.";
    case "oidc_unavailable":
      return locale === "tr"
        ? "Sunucu ortamında aktif Vercel OIDC belirteci alınamadı; canlı Google Cloud fatura verisi yalnızca Vercel sunucusunda sorgulanabilir."
        : "Active Vercel OIDC token is not available in this runtime; live Google Cloud billing figures require the Vercel server environment.";
    case "api_disabled":
      return locale === "tr"
        ? `${detail} henüz Vertex projesinde (${projectLabel}) etkinleştirilmemiş.`
        : `${detail} is not yet enabled on the Vertex project (${projectLabel}).`;
    case "billing_permission_denied":
      return locale === "tr"
        ? `Vertex WIF servis hesabında '${detail}' okuma yetkisi eksik (${acctLabel} üzerinde 'roles/billing.viewer' izni gerekli).`
        : `Vertex WIF service account is missing read permission for '${detail}' ('roles/billing.viewer' required on ${acctLabel}).`;
    case "bigquery_export_missing":
      return locale === "tr"
        ? "Cloud Billing -> BigQuery standart maliyet dışa aktarımı (gcp_billing_export_v1) henüz etkinleştirilmemiş."
        : "Cloud Billing -> BigQuery standard cost export (gcp_billing_export_v1) is not enabled yet on this project.";
    case "timeout":
      return locale === "tr"
        ? "Google Cloud fatura sorgusu zaman aşımına uğradı; uygulama içi token kayıtları gösteriliyor."
        : "Google Cloud billing query timed out; showing in-app monthly token logs.";
    case "http_error":
      return locale === "tr"
        ? `${detail} yanıt vermedi.`
        : `${detail} did not respond.`;
    default:
      if (gcp?.missingReason?.trim()) {
        if (locale === "en") {
          if (
            /gcp_billing_export|etkinleştirilmemiş/i.test(gcp.missingReason)
          ) {
            return "Google Cloud Billing / BigQuery export is not enabled yet on this project.";
          }
          if (/yetkisi eksik|roles\/billing/i.test(gcp.missingReason)) {
            return `Vertex WIF service account needs Billing Viewer permission on ${acctLabel}.`;
          }
          if (/zaman aşımı/i.test(gcp.missingReason)) {
            return "Google Cloud billing query timed out; showing in-app monthly token logs.";
          }
          if (/OIDC|tanımlı değil/i.test(gcp.missingReason)) {
            return "Live Google Cloud billing credentials (WIF / OIDC) are unavailable in this runtime.";
          }
        }
        return gcp.missingReason.trim();
      }
      return locale === "tr"
        ? "Canlı Google Cloud fatura verisi şu an alınamıyor."
        : "Live Google Cloud billing figures are currently unavailable.";
  }
}

export type DictionaryValidationReport = {
  missingInTr: string[];
  missingInEn: string[];
  emptyInEn: string[];
  emptyInTr: string[];
  lengthMismatchKeys: string[];
};

/**
 * Validates any EN/TR dictionary pair and flags missing, extra, empty, or
 * array-length-mismatched keys so EN and TR never drift out of sync.
 */
export function validateBilingualDictionary(
  enDict: Record<string, unknown>,
  trDict: Record<string, unknown>
): DictionaryValidationReport {
  const enKeys = new Set(Object.keys(enDict));
  const trKeys = new Set(Object.keys(trDict));

  const missingInTr = [...enKeys].filter((k) => !trKeys.has(k)).sort();
  const missingInEn = [...trKeys].filter((k) => !enKeys.has(k)).sort();
  const emptyInEn: string[] = [];
  const emptyInTr: string[] = [];
  const lengthMismatchKeys: string[] = [];

  for (const key of enKeys) {
    const ev = enDict[key];
    if (typeof ev === "string" && ev.trim().length === 0) {
      emptyInEn.push(key);
    } else if (
      Array.isArray(ev) &&
      ev.some((item) => typeof item !== "string" || item.trim().length === 0)
    ) {
      emptyInEn.push(key);
    }
  }

  for (const key of trKeys) {
    const tv = trDict[key];
    if (typeof tv === "string" && tv.trim().length === 0) {
      emptyInTr.push(key);
    } else if (
      Array.isArray(tv) &&
      tv.some((item) => typeof item !== "string" || item.trim().length === 0)
    ) {
      emptyInTr.push(key);
    }
  }

  for (const key of enKeys) {
    if (!trKeys.has(key)) {
      continue;
    }
    const ev = enDict[key];
    const tv = trDict[key];
    if (
      (Array.isArray(ev) || Array.isArray(tv)) &&
      (!Array.isArray(ev) || !Array.isArray(tv) || ev.length !== tv.length)
    ) {
      lengthMismatchKeys.push(key);
    }
  }

  return {
    missingInTr,
    missingInEn,
    emptyInEn: emptyInEn.sort(),
    emptyInTr: emptyInTr.sort(),
    lengthMismatchKeys: lengthMismatchKeys.sort(),
  };
}

export type SetupChecklistItemLike = {
  id: string;
  label: string;
  summary: string;
  status: "ready" | "action_needed" | "optional";
  actionKind: "none" | "connect_google" | "connect_github" | "external_link";
  externalUrl?: string;
  externalLabel?: string;
  secondaryExternalUrl?: string;
  secondaryExternalLabel?: string;
  connectedProvider?: "google" | "github";
  variant?: string;
  meta?: {
    disabledServices?: string[];
    projectNumber?: string | null;
    billingUsedUsd?: number;
    billingRemainingUsd?: number | null;
    billingMissingCode?: CloudBillingMissingCode | null;
    billingMissingDetail?: string | null;
    billingMissingReason?: string | null;
    billingProjectId?: string | null;
    billingAccountId?: string | null;
  };
};

/**
 * Localizes any Setup checklist item into the active UI locale (`en` or `tr`)
 * using `lib/ui-copy.ts` so the Setup/Kurulum page never renders hardcoded
 * English leftovers in Turkish mode.
 */
export function formatSetupChecklistItemCopy(
  item: SetupChecklistItemLike,
  locale: UiLocale = DEFAULT_UI_LOCALE
): {
  label: string;
  summary: string;
  externalLabel?: string;
  secondaryExternalLabel?: string;
} {
  const copy = getCopy(locale);
  const v = item.variant;
  switch (item.id) {
    case "core_ai":
      return {
        label: copy.setupItemCoreAiLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemCoreAiReady
            : copy.setupItemCoreAiAction,
        externalLabel:
          item.actionKind === "external_link"
            ? copy.setupItemCoreAiBtn
            : undefined,
      };

    case "gcp_billing": {
      const m = item.meta;
      let summary: string;
      if (item.status === "ready" && m?.billingUsedUsd !== undefined) {
        const used = `$${m.billingUsedUsd.toFixed(2)}`;
        if (
          typeof m.billingRemainingUsd === "number" &&
          Number.isFinite(m.billingRemainingUsd)
        ) {
          const rem = `$${m.billingRemainingUsd.toFixed(2)}`;
          summary =
            locale === "tr"
              ? `Canlı Google Cloud fatura akışı aktif — bu ay ${used} kullanıldı, ${rem} bütçe kaldı (1 saat önbellekli).`
              : `Live Google Cloud billing active — ${used} used this month, ${rem} budget remaining (1h cached).`;
        } else {
          summary =
            locale === "tr"
              ? `Canlı Google Cloud fatura akışı aktif — bu ay ${used} kullanım kaydedildi (1 saat önbellekli).`
              : `Live Google Cloud billing active — ${used} usage recorded this month (1h cached).`;
        }
      } else if (m?.billingMissingCode || m?.billingMissingReason) {
        summary = formatCloudBillingUnavailableReason(
          {
            missingCode: m.billingMissingCode,
            missingDetail: m.billingMissingDetail,
            missingReason: m.billingMissingReason,
            projectId: m.billingProjectId,
            billingAccountId: m.billingAccountId,
          },
          locale
        );
      } else {
        summary = copy.setupItemGcpBillingUnavailable;
      }

      const rawBtn = (item.externalLabel ?? "").toLowerCase();
      const externalLabel = rawBtn.includes("grant")
        ? copy.setupItemGcpBillingBtnGrant
        : rawBtn.includes("export")
          ? copy.setupItemGcpBillingBtnExport
          : rawBtn.includes("open")
            ? copy.setupItemGcpBillingBtnOpen
            : copy.setupItemGcpBillingBtnEnable;
      return {
        label: copy.setupItemGcpBillingLabel,
        summary,
        externalLabel,
      };
    }

    case "copilot_fallback":
      return {
        label: copy.setupItemCopilotLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemCopilotReady
            : v === "copilot_need_token"
              ? copy.setupItemCopilotNeedToken
              : copy.setupItemCopilotNeedVm,
        externalLabel: copy.setupItemCopilotBtn,
      };

    case "database_vault":
      return {
        label: copy.setupItemDbVaultLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemDbVaultReady
            : copy.setupItemDbVaultAction,
        externalLabel:
          item.actionKind === "external_link"
            ? copy.setupItemVercelStoresBtn
            : undefined,
      };

    case "google_workspace": {
      if (v === "service_disabled" && item.meta?.disabledServices?.length) {
        const list = item.meta.disabledServices.join(", ");
        const proj = item.meta.projectNumber
          ? locale === "tr"
            ? ` (#${item.meta.projectNumber} numaralı projede)`
            : ` on project #${item.meta.projectNumber}`
          : "";
        return {
          label: copy.setupItemGoogleLabel,
          summary:
            locale === "tr"
              ? `Google hesabı bağlı — ${list} API'lerini${proj} bir kez etkinleştirin.`
              : `Google account connected — enable ${list} API${proj} once.`,
          externalLabel: copy.setupItemGoogleEnableApisBtn,
        };
      }
      if (item.connectedProvider === "google" || item.status === "ready") {
        return {
          label: copy.setupItemGoogleLabel,
          summary: copy.setupItemGoogleConnected,
        };
      }
      if (item.actionKind === "connect_google") {
        return {
          label: copy.setupItemGoogleLabel,
          summary: copy.setupItemGoogleConnectPrompt,
        };
      }
      return {
        label: copy.setupItemGoogleLabel,
        summary: item.externalLabel?.toLowerCase().includes("enable")
          ? item.summary
          : copy.setupItemGoogleManualPrompt,
        externalLabel: item.externalLabel?.toLowerCase().includes("enable")
          ? copy.setupItemGoogleEnableApisBtn
          : copy.setupItemGoogleCredsBtn,
      };
    }

    case "github":
      return {
        label: copy.setupItemGithubLabel,
        summary:
          item.connectedProvider === "github" || item.status === "ready"
            ? copy.setupItemGithubConnected
            : item.actionKind === "connect_github"
              ? copy.setupItemGithubConnectPrompt
              : copy.setupItemGithubOptionalPrompt,
        externalLabel:
          item.actionKind === "external_link"
            ? copy.setupItemGithubCreateTokenBtn
            : undefined,
      };

    case "firecrawl":
      return {
        label: copy.setupItemFirecrawlLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemFirecrawlReady
            : copy.setupItemFirecrawlOptional,
        externalLabel:
          item.status === "ready"
            ? copy.setupItemFirecrawlManageBtn
            : copy.firecrawlStep1Button,
        secondaryExternalLabel:
          item.status === "ready" ? undefined : copy.firecrawlStep2VercelButton,
      };

    case "gemini_live":
      return {
        label: copy.setupItemGeminiLiveLabel,
        summary:
          v === "vertex_ready" || item.status === "ready"
            ? v === "gemini_key_fallback"
              ? copy.setupItemGeminiLiveKeyReady
              : copy.setupItemGeminiLiveVertexReady
            : copy.setupItemGeminiLiveAction,
        externalLabel:
          item.actionKind === "external_link"
            ? copy.setupItemGeminiLiveBtn
            : undefined,
      };

    case "cloud_computer":
      return {
        label: copy.setupItemCloudVmLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemCloudVmReady
            : copy.setupItemCloudVmOptional,
      };

    case "mac_bridge":
      return {
        label: copy.setupItemMacBridgeLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemMacBridgeReady
            : copy.setupItemMacBridgeOptional,
      };

    case "redis_store":
      return {
        label: copy.setupItemRedisLabel,
        summary:
          item.status === "ready"
            ? copy.setupItemRedisReady
            : v === "unreachable"
              ? copy.setupItemRedisUnreachable
              : copy.setupItemRedisOptional,
        externalLabel:
          item.actionKind === "external_link"
            ? copy.setupItemVercelStoresBtn
            : undefined,
      };

    default:
      return {
        label: item.label,
        summary: item.summary,
        externalLabel: item.externalLabel,
        secondaryExternalLabel: item.secondaryExternalLabel,
      };
  }
}

/** Fills `{name}` placeholders in a copy string. */
export function fillCopy(
  template: string,
  values: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}
