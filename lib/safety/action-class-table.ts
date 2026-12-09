/**
 * Browser-safe part of the approval pipeline's classification: the action
 * classes, the hard floor and the per-tool table. No server imports, so the
 * approval card and the inbox can use it. The full classifier (with the
 * Cloud Computer / Mac command classifiers) is lib/safety/action-classes.ts.
 */
export const ACTION_CLASSES = [
  "send",
  "destructive",
  "purchase",
  "install",
  "credential",
  "local-control",
  "spend",
  "write",
  "read",
] as const;

export type ActionClass = (typeof ACTION_CLASSES)[number];

/**
 * D9 + §6.3: sends, destructive actions and purchases always ASK; installs and
 * credentials always ASK too. No owner rule and no review result can skip it,
 * and "Always allow" is never offered for these.
 */
export const HARD_FLOOR_CLASSES: ReadonlySet<ActionClass> = new Set([
  "send",
  "destructive",
  "purchase",
  "install",
  "credential",
]);

export function isActionClass(value: unknown): value is ActionClass {
  return (
    typeof value === "string" &&
    (ACTION_CLASSES as readonly string[]).includes(value)
  );
}

export function isHardFloorClass(actionClass: ActionClass): boolean {
  return HARD_FLOOR_CLASSES.has(actionClass);
}

export type ToolClassEntry = {
  actionClass: ActionClass;
  /** Undo is possible (draft, private doc, memory note, workspace file). */
  reversible: boolean;
  /** Stays inside the owner's own accounts / workspace. */
  ownAccount: boolean;
  /**
   * The tool's design default: true = shows a card unless the owner set
   * "Allow automatically" (drafts, schedules); false = a private change that
   * runs without a card (memory note, document). Replaces the per-tool
   * `needsApproval` flags as the single source.
   */
  defaultAsk?: boolean;
};

const read: ToolClassEntry = {
  actionClass: "read",
  reversible: true,
  ownAccount: true,
};
/** Drafts, schedules: a card by default (owner can allow automatically). */
const ownWrite: ToolClassEntry = {
  actionClass: "write",
  reversible: true,
  ownAccount: true,
  defaultAsk: true,
};
/** Private, reversible changes that run without a card. */
const privateWrite: ToolClassEntry = {
  actionClass: "write",
  reversible: true,
  ownAccount: true,
  defaultAsk: false,
};
const send: ToolClassEntry = {
  actionClass: "send",
  reversible: false,
  ownAccount: false,
};
const destructive: ToolClassEntry = {
  actionClass: "destructive",
  reversible: false,
  ownAccount: true,
};

/** Known tools. Anything else falls back to name heuristics (never "read"). */
export const TOOL_ACTION_CLASSES: Readonly<Record<string, ToolClassEntry>> = {
  // Reads and lookups: no side effects.
  getWeather: read,
  getCurrentTime: read,
  getFixtures: read,
  demoInbox: read,
  listMySchedules: read,
  recallMemories: read,
  askUserQuestion: read,
  requestScreenHandoff: read,
  webSearch: read,
  searchWeb: read,
  gmailReadMessages: read,
  driveReadFiles: read,
  calendarReadEvents: read,
  githubReadPullRequests: read,
  firecrawlSearch: read,
  firecrawlScrape: read,
  firecrawlCrawlMap: read,
  cloudReadFile: read,
  cloudBrowseUrl: read,
  requestSuggestions: read,
  // Reversible writes inside the owner's own accounts (the auto-review
  // middle ground): drafts, private docs, memory, workspace files, schedules.
  setHomeLocation: privateWrite,
  setSoul: privateWrite,
  createDocument: privateWrite,
  editDocument: privateWrite,
  updateDocument: privateWrite,
  saveProfileFact: privateWrite,
  addJournalEntry: privateWrite,
  gmailCreateDraft: ownWrite,
  calendarCreateDraftEvent: ownWrite,
  driveCreateDraftDoc: ownWrite,
  githubCreateDraftReview: ownWrite,
  draftOutboundMessage: ownWrite,
  scheduleTask: ownWrite,
  cancelSchedule: ownWrite,
  delegateTask: privateWrite,
  delegateSubtask: privateWrite,
  enqueueBackgroundTask: privateWrite,
  buildHtmlPageOrDashboard: privateWrite,
  runStudioJob: privateWrite,
  generateInfographic: privateWrite,
  createExcalidrawDiagram: privateWrite,
  generateImageAsset: privateWrite,
  generateVideoClip: ownWrite,
  cloudWriteFile: privateWrite,
  cloudExportFileToChat: privateWrite,
  // Phase 4 real sends (hard floor).
  gmailSendMessage: send,
  calendarSendInvite: send,
  githubSubmitReview: send,
  // Destructive (hard floor).
  driveTrashFile: destructive,
  // Credentials (hard floor): storing or replacing a login in the vault.
  vaultStoreSiteLogin: {
    actionClass: "credential",
    reversible: true,
    ownAccount: true,
  },
  // Local control of the Mac (personal zone defaults to ask, D16).
  // Coding-agent CLI inside the Mac workspace zone (botrunner worktrees).
  macRunAgentCli: privateWrite,
};

export type ClassWarning =
  | { code: "irreversible" }
  | { code: "shares_outside" }
  | { code: "spends_money" }
  | { code: "stores_credential" }
  | { code: "installs_software" }
  | { code: "untrusted_source"; source: string }
  | { code: "suspicious_instructions" };

/** The fixed warnings each class carries on its card (§6.3). */
export function classWarnings(
  actionClass: ActionClass,
  untrustedSources: readonly string[] = [],
  suspicious = false
): ClassWarning[] {
  const out: ClassWarning[] = [];
  if (actionClass === "destructive" || actionClass === "purchase") {
    out.push({ code: "irreversible" });
  }
  if (actionClass === "send") {
    out.push({ code: "shares_outside" });
  }
  if (actionClass === "purchase") {
    out.push({ code: "spends_money" });
  }
  if (actionClass === "credential") {
    out.push({ code: "stores_credential" });
  }
  if (actionClass === "install") {
    out.push({ code: "installs_software" });
  }
  for (const source of untrustedSources) {
    out.push({ code: "untrusted_source", source });
  }
  if (suspicious) {
    out.push({ code: "suspicious_instructions" });
  }
  return out;
}

/** Static class of a tool for display (commands are classified server-side). */
export function displayClassForTool(toolName: string): ActionClass {
  return TOOL_ACTION_CLASSES[toolName]?.actionClass ?? "write";
}
