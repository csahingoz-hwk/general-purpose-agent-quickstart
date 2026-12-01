import { classifyCloudCommand } from "@/lib/cloud-computer/client";
import { classifyMacCommand } from "@/lib/mac-bridge/policy";

/**
 * Step 1 of the approval pipeline (REDESIGN_PLAN §6.3): what kind of action
 * is this? Every state-changing tool call, from any surface (chat, background
 * task, routine, Telegram turn, webhook), is classified here — and only here.
 * The tool-level command classifiers (Cloud Computer, Mac bridge) are inputs
 * to this function, so a command can never be "allowed" by the tool while the
 * pipeline asks, or the other way round.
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

export type ClassifiedAction = ToolClassEntry & {
  toolName: string;
  /** False when the tool is unknown and the class came from its name. */
  known: boolean;
  /** Set when a hard rule refuses the action outright (BLOCK). */
  blockedReason: string | null;
  /** Why this class was chosen (plain words, shown in audit / logs). */
  reasons: string[];
};

const SEND_CMD =
  /\b(?:git\s+push|gh\s+(?:pr|issue|release)\s+(?:create|merge|comment|close|edit)|npm\s+publish|pnpm\s+publish|twine\s+upload|curl\b[^\n]*(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--data|-d\s|-F\s|--upload-file)|wget\b[^\n]*--post-|scp\b|rsync\b|sendmail\b|mail\s+-s)/i;
const DESTRUCTIVE_CMD =
  /\b(?:rm\b|mv\b|git\s+reset\s+--hard|git\s+clean\b|git\s+branch\s+-D|git\s+push\s+(?:-f|--force))/i;
const INSTALL_CMD =
  /\b(?:brew\s+(?:install|uninstall|upgrade)|npm\s+install\s+-g|pnpm\s+add\s+-g)\b/i;
const CREDENTIAL_CMD = /\bssh-keygen\b/i;

/** Sub-class a command the tool's own classifier marked "needs approval". */
function classifyRiskyCommand(command: string): ActionClass {
  if (CREDENTIAL_CMD.test(command)) {
    return "credential";
  }
  if (/\bgit\s+push\s+(?:-f|--force)\b/i.test(command)) {
    return "destructive";
  }
  if (SEND_CMD.test(command)) {
    return "send";
  }
  if (INSTALL_CMD.test(command)) {
    return "install";
  }
  if (DESTRUCTIVE_CMD.test(command)) {
    return "destructive";
  }
  // Unknown risky command: treat as destructive (hard floor) — never weaker.
  return "destructive";
}

function commandFrom(input: unknown): string {
  if (input && typeof input === "object" && "command" in input) {
    const value = (input as { command?: unknown }).command;
    return typeof value === "string" ? value : "";
  }
  return "";
}

function classifyByName(toolName: string): ToolClassEntry {
  if (/purchase|checkout|buy|order|pay(?:ment)?/i.test(toolName)) {
    return { actionClass: "purchase", reversible: false, ownAccount: false };
  }
  if (
    /send|publish|post|push|invite|share|reply|submit|tweet/i.test(toolName)
  ) {
    return send;
  }
  if (/delete|remove|trash|revoke|drop|overwrite|wipe|purge/i.test(toolName)) {
    return destructive;
  }
  if (/install|pair|connect|plugin|mcp/i.test(toolName)) {
    return { actionClass: "install", reversible: false, ownAccount: false };
  }
  if (/credential|password|secret|login|token/i.test(toolName)) {
    return { actionClass: "credential", reversible: true, ownAccount: true };
  }
  if (/spend|sandbox/i.test(toolName)) {
    return { actionClass: "spend", reversible: false, ownAccount: true };
  }
  // Unknown and not obviously risky: a write that the review never waves
  // through on its own (known=false raises the score).
  return { actionClass: "write", reversible: false, ownAccount: true };
}

/**
 * Classify one proposed action. Pure and synchronous: the same tool + input
 * always gets the same class on every surface.
 */
export function classifyAction(opts: {
  toolName: string;
  input: unknown;
}): ClassifiedAction {
  const { toolName, input } = opts;

  if (toolName === "cloudExec" || toolName === "macExec") {
    const command = commandFrom(input);
    const decision =
      toolName === "cloudExec"
        ? classifyCloudCommand(command)
        : classifyMacCommand(command);
    if (decision.tier === "blocked") {
      return {
        toolName,
        actionClass: toolName === "macExec" ? "local-control" : "write",
        reversible: false,
        ownAccount: true,
        known: true,
        blockedReason: decision.reason,
        reasons: [decision.reason],
      };
    }
    if (decision.tier === "needs_approval") {
      const actionClass = classifyRiskyCommand(command);
      return {
        toolName,
        actionClass,
        reversible: false,
        ownAccount: actionClass !== "send",
        known: true,
        blockedReason: null,
        reasons: [decision.reason],
      };
    }
    // Ordinary command inside a sandboxed workspace (Cloud Computer
    // /workspace, Mac botrunner worktrees): a private write. Personal-zone
    // control of the owner's Mac (Phase 6) is "local-control" and asks.
    return {
      toolName,
      actionClass: "write",
      reversible: true,
      ownAccount: true,
      defaultAsk: false,
      known: true,
      blockedReason: null,
      reasons: [
        toolName === "cloudExec"
          ? "Runs a command inside the sandboxed /workspace."
          : "Runs a command inside the Mac mini workspace.",
      ],
    };
  }

  const entry = TOOL_ACTION_CLASSES[toolName];
  if (entry) {
    return {
      toolName,
      ...entry,
      known: true,
      blockedReason: null,
      reasons: [],
    };
  }
  return {
    toolName,
    ...classifyByName(toolName),
    known: false,
    blockedReason: null,
    reasons: ["Unknown tool: classified from its name."],
  };
}
