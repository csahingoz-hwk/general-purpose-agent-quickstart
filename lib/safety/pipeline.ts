import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import {
  type ActionClass,
  type ClassifiedAction,
  classifyAction,
  isHardFloorClass,
} from "./action-classes";
import type {
  ApprovalPreview,
  ApprovalPreviewField,
  ApprovalWarning,
} from "./approvals";
import { autoReview, type ModelReviewer } from "./auto-review";
import { computeActionDigest } from "./digest";
import { detectPromptInjection } from "./untrusted-content";

/**
 * THE approval decision (REDESIGN_PLAN §6.3). Every state-changing action
 * from every surface — chat, background tasks (Phase 2 executor), routines,
 * Telegram turns, webhooks, voice — is decided here and nowhere else:
 *
 *   classify → hard rules (BLOCK) → hard floor (ASK) → owner rules
 *   (Ask first beats Allow automatically) → auto review → ALLOW | ASK | BLOCK
 *
 * Execution then happens once, bound to the action digest (approvals.ts
 * `consume` + the execution journal).
 */

export type RuleDecision = "allow_automatically" | "ask_first";
export type RuleScope = "tool" | "class";
export type OwnerRuleLike = {
  scope: RuleScope;
  /** Tool name (scope "tool") or action class (scope "class"). */
  target: string;
  decision: RuleDecision;
};

export type OwnerApprovalModeLike = "ask_every_time" | "draft_without_asking";

/**
 * Unsent draft-only tools. Under `draft_without_asking` the owner has given a
 * standing "allow automatically" for these (a private draft never leaves the
 * account); every send still asks.
 */
export const UNSENT_DRAFT_TOOLS: ReadonlySet<string> = new Set([
  "gmailCreateDraft",
  "calendarCreateDraftEvent",
  "driveCreateDraftDoc",
  "githubCreateDraftReview",
]);

export type PipelineStage =
  | "read"
  | "hard_rule"
  | "hard_floor"
  | "owner_rule"
  | "auto_review";

export type PipelineVerdict = "allow" | "ask" | "block";

export type PipelineDecision = {
  verdict: PipelineVerdict;
  stage: PipelineStage;
  action: ClassifiedAction;
  actionClass: ActionClass;
  digest: string;
  hardFloor: boolean;
  /** "Always allow" button: never on hard-floor classes or unknown tools. */
  canAlwaysAllow: boolean;
  riskLevel: "low" | "medium" | "high" | "critical";
  reasons: string[];
  warnings: ApprovalWarning[];
  untrustedSources: string[];
  blockedReason: string | null;
};

export type PipelineContext = {
  toolName: string;
  input: unknown;
  rules?: readonly OwnerRuleLike[];
  approvalMode?: OwnerApprovalModeLike;
  /** The tool's own static `needsApproval` (an input, not a second path). */
  toolDefaultAsk?: boolean;
  /** Names of untrusted sources in this turn (web, gmail, webhook:x …). */
  untrustedSources?: readonly string[];
  /** The owner's own words on this turn (never tool output). */
  ownerMessages?: readonly string[];
  reviewer?: ModelReviewer | null;
};

function serialize(input: unknown): string {
  try {
    return JSON.stringify(input ?? {});
  } catch {
    return "";
  }
}

function warningsFor(
  actionClass: ActionClass,
  untrustedSources: readonly string[],
  suspicious: boolean
): ApprovalWarning[] {
  const out: ApprovalWarning[] = [];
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

function matchingRules(
  rules: readonly OwnerRuleLike[],
  action: ClassifiedAction
): OwnerRuleLike[] {
  return rules.filter(
    (r) =>
      (r.scope === "tool" && r.target === action.toolName) ||
      (r.scope === "class" && r.target === action.actionClass)
  );
}

export async function decideAction(
  ctx: PipelineContext
): Promise<PipelineDecision> {
  const action = classifyAction({ toolName: ctx.toolName, input: ctx.input });
  const digest = computeActionDigest(ctx.toolName, ctx.input);
  const untrustedSources = [...new Set(ctx.untrustedSources ?? [])];
  const serialized = serialize(ctx.input);
  const injection = detectPromptInjection(serialized);
  const hardFloor = isHardFloorClass(action.actionClass);
  const warnings = warningsFor(
    action.actionClass,
    untrustedSources,
    injection.suspicious
  );
  const tainted = untrustedSources.length > 0 || injection.suspicious;
  const base = {
    action,
    actionClass: action.actionClass,
    digest,
    hardFloor,
    warnings,
    untrustedSources,
  };
  const askRisk = (): PipelineDecision["riskLevel"] =>
    tainted
      ? "critical"
      : hardFloor ||
          action.actionClass === "local-control" ||
          action.actionClass === "spend"
        ? "high"
        : "medium";

  // 1. Hard rules: refused outright, no card can lift it.
  if (action.blockedReason) {
    return {
      ...base,
      verdict: "block",
      stage: "hard_rule",
      canAlwaysAllow: false,
      riskLevel: "critical",
      reasons: [...action.reasons],
      blockedReason: action.blockedReason,
    };
  }
  if (action.actionClass !== "read" && containsRestrictedWorkData(serialized)) {
    const reason =
      "Blocked: employer/Korn Ferry material is never used by this assistant.";
    return {
      ...base,
      verdict: "block",
      stage: "hard_rule",
      canAlwaysAllow: false,
      riskLevel: "critical",
      reasons: [reason],
      blockedReason: reason,
    };
  }

  // Reads change nothing (an explicit "Ask first" rule still applies).
  const rules = matchingRules(ctx.rules ?? [], action);
  const toolDefaultAsk = ctx.toolDefaultAsk ?? action.defaultAsk ?? false;
  if (action.actionClass === "read") {
    const askFirst = rules.some((r) => r.decision === "ask_first");
    return {
      ...base,
      verdict: askFirst ? "ask" : "allow",
      stage: askFirst ? "owner_rule" : "read",
      canAlwaysAllow: askFirst,
      riskLevel: "low",
      reasons: askFirst ? ["Owner rule: Ask first."] : ["Read only."],
      blockedReason: null,
    };
  }

  // 2. Hard floor (D9): send, destructive, purchase, install, credential.
  if (hardFloor) {
    return {
      ...base,
      verdict: "ask",
      stage: "hard_floor",
      canAlwaysAllow: false,
      riskLevel: askRisk(),
      reasons: [
        `${action.actionClass} actions always ask (no rule can change this).`,
        ...action.reasons,
      ],
      blockedReason: null,
    };
  }

  // 3. Owner rules: Ask first beats Allow automatically.
  const askFirst =
    rules.some((r) => r.decision === "ask_first") ||
    (ctx.approvalMode !== "draft_without_asking" &&
      toolDefaultAsk &&
      !rules.some((r) => r.decision === "allow_automatically"));
  if (askFirst) {
    return {
      ...base,
      verdict: "ask",
      stage: "owner_rule",
      canAlwaysAllow: action.known,
      riskLevel: askRisk(),
      reasons: ["Owner rule: Ask first."],
      blockedReason: null,
    };
  }
  const allowRule =
    rules.some((r) => r.decision === "allow_automatically") ||
    (ctx.approvalMode === "draft_without_asking" &&
      UNSENT_DRAFT_TOOLS.has(ctx.toolName));
  if (allowRule) {
    // Untrusted content on the turn raises the rule's ALLOW to ASK.
    return tainted
      ? {
          ...base,
          verdict: "ask",
          stage: "owner_rule",
          canAlwaysAllow: false,
          riskLevel: "critical",
          reasons: [
            "Owner rule: Allow automatically — raised to Ask because this turn contains untrusted content.",
          ],
          blockedReason: null,
        }
      : {
          ...base,
          verdict: "allow",
          stage: "owner_rule",
          canAlwaysAllow: false,
          riskLevel: "low",
          reasons: ["Owner rule: Allow automatically."],
          blockedReason: null,
        };
  }

  // 4. Auto review: the reversible own-account middle ground.
  const review = await autoReview({
    action,
    input: ctx.input,
    ownerMessages: [...(ctx.ownerMessages ?? [])],
    untrustedSources: tainted
      ? untrustedSources.length > 0
        ? untrustedSources
        : ["suspicious-input"]
      : [],
    reviewer: ctx.reviewer,
    toolDefaultAsk,
  });
  return {
    ...base,
    verdict: review.verdict,
    stage: "auto_review",
    canAlwaysAllow: review.verdict === "ask" && action.known,
    riskLevel: review.verdict === "ask" ? askRisk() : "low",
    reasons: review.reasons,
    blockedReason: null,
  };
}

// ---------------------------------------------------------------------------
// What the card shows: exactly what will happen, never a secret.
// ---------------------------------------------------------------------------

const SECRET_KEY =
  /pass(?:word)?|secret|token|plaintext|api[_-]?key|authorization|cookie|credential/i;
export const MASKED_VALUE = "••••••";

const PREVIEW_KEYS: Record<string, string[]> = {
  gmailSendMessage: ["to", "subject", "body"],
  gmailCreateDraft: ["recipient", "to", "subject", "body"],
  draftOutboundMessage: ["channel", "recipient", "subject", "body"],
  calendarSendInvite: [
    "title",
    "startIso",
    "endIso",
    "attendees",
    "location",
    "description",
  ],
  calendarCreateDraftEvent: ["title", "startIso", "endIso", "description"],
  githubSubmitReview: ["owner", "repo", "pullNumber", "event", "body"],
  githubCreateDraftReview: ["owner", "repo", "pullNumber", "body"],
  driveTrashFile: ["fileName", "fileId"],
  cloudExec: ["command", "cwd"],
  macExec: ["command", "cwd"],
  cloudWriteFile: ["path", "content"],
  vaultStoreSiteLogin: ["name", "site", "username", "password"],
  scheduleTask: ["title", "cronExpression", "timezone", "prompt"],
};

const EDITABLE_KEYS: Record<string, string[]> = {
  gmailSendMessage: ["to", "subject", "body"],
  gmailCreateDraft: ["recipient", "subject", "body"],
  draftOutboundMessage: ["recipient", "subject", "body"],
  calendarSendInvite: ["title", "attendees", "location", "description"],
  calendarCreateDraftEvent: ["title", "description"],
  githubSubmitReview: ["event", "body"],
  githubCreateDraftReview: ["body"],
  cloudWriteFile: ["path", "content"],
  cloudExec: ["command"],
  macExec: ["command"],
  scheduleTask: ["title", "prompt"],
};

function fieldValue(key: string, value: unknown): string {
  if (SECRET_KEY.test(key)) {
    return MASKED_VALUE;
  }
  if (typeof value === "string") {
    return value.slice(0, 4000);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((v) =>
        typeof v === "string" || typeof v === "number" ? String(v) : ""
      )
      .filter(Boolean)
      .join(", ")
      .slice(0, 2000);
  }
  return "";
}

export function previewFieldsFor(
  toolName: string,
  input: unknown
): ApprovalPreviewField[] {
  const rec =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const keys = PREVIEW_KEYS[toolName] ?? Object.keys(rec).slice(0, 12);
  const out: ApprovalPreviewField[] = [];
  for (const key of keys) {
    if (!(key in rec)) {
      continue;
    }
    const value = fieldValue(key, rec[key]);
    if (value) {
      out.push({ key, value });
    }
  }
  return out;
}

export function editableKeysFor(toolName: string): string[] {
  return [...(EDITABLE_KEYS[toolName] ?? [])];
}

export function buildApprovalPreview(
  decision: PipelineDecision,
  input: unknown,
  extras?: { taskTitle?: string }
): ApprovalPreview {
  const toolName = decision.action.toolName;
  return {
    toolName,
    fields: previewFieldsFor(toolName, input),
    editable: editableKeysFor(toolName),
    warnings: decision.warnings,
    hardFloor: decision.hardFloor,
    canAlwaysAllow: decision.canAlwaysAllow,
    riskLevel: decision.riskLevel,
    untrustedSources: decision.untrustedSources,
    ...(extras?.taskTitle ? { taskTitle: extras.taskTitle.slice(0, 200) } : {}),
  };
}

/** One plain line for audit lists and logs (no secret values). */
export function summarizeAction(toolName: string, input: unknown): string {
  const fields = previewFieldsFor(toolName, input);
  const get = (k: string) => fields.find((f) => f.key === k)?.value ?? "";
  switch (toolName) {
    case "gmailSendMessage":
      return `Send email to ${get("to")}: ${get("subject")}`.slice(0, 300);
    case "calendarSendInvite":
      return `Send invitation "${get("title")}" to ${get("attendees")}`.slice(
        0,
        300
      );
    case "githubSubmitReview":
      return `Submit ${get("event") || "review"} on ${get("owner")}/${get("repo")}#${get("pullNumber")}`.slice(
        0,
        300
      );
    case "driveTrashFile":
      return `Delete Drive file ${get("fileName") || get("fileId")}`.slice(
        0,
        300
      );
    case "cloudExec":
    case "macExec":
      return `Run: ${get("command")}`.slice(0, 300);
    case "vaultStoreSiteLogin":
      return `Store login ${get("name")} for ${get("site")}`.slice(0, 300);
    default: {
      const first = fields[0];
      return `${toolName}${first ? `: ${first.value}` : ""}`.slice(0, 300);
    }
  }
}
