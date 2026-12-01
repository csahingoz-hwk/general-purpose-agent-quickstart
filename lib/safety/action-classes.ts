import { classifyCloudCommand } from "@/lib/cloud-computer/client";
import { classifyMacCommand } from "@/lib/mac-bridge/policy";
import {
  type ActionClass,
  TOOL_ACTION_CLASSES,
  type ToolClassEntry,
} from "./action-class-table";

export {
  ACTION_CLASSES,
  type ActionClass,
  HARD_FLOOR_CLASSES,
  isActionClass,
  isHardFloorClass,
  TOOL_ACTION_CLASSES,
  type ToolClassEntry,
} from "./action-class-table";

/**
 * Step 1 of the approval pipeline (REDESIGN_PLAN §6.3): what kind of action
 * is this? Every state-changing tool call, from any surface (chat, background
 * task, routine, Telegram turn, webhook), is classified here — and only here.
 * The tool-level command classifiers (Cloud Computer, Mac bridge) are inputs
 * to this function, so a command can never be "allowed" by the tool while the
 * pipeline asks, or the other way round.
 */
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
