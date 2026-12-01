import type { ApprovalStore } from "./approvals";
import { computeActionDigest } from "./digest";
import {
  buildApprovalPreview,
  decideAction,
  summarizeAction,
} from "./pipeline";

/**
 * Chat surface of the one approval pipeline. The chat card (AI SDK tool
 * approval) and the `Approval` row are the same decision:
 *
 * - the wrapper creates the row when the card appears (needsApproval);
 * - when the owner answers on the card, `syncChatApprovalResponses` records
 *   it on the row (first answer wins — an answer already given in the inbox
 *   or on Telegram stands);
 * - an edited card ("Edit" then Allow) is a changed action: the old row is
 *   superseded and the new content, which the owner approved by clicking, gets
 *   its own row bound to the new digest;
 * - the tool runs only by consuming an approved row whose digest matches.
 */

type PartLike = {
  type?: unknown;
  toolName?: unknown;
  toolCallId?: unknown;
  state?: unknown;
  input?: unknown;
  approval?: { id?: unknown; approved?: unknown };
};

type MessageLike = { role?: unknown; parts?: unknown };

function toolNameOf(part: PartLike): string | null {
  const type = typeof part.type === "string" ? part.type : "";
  if (type === "dynamic-tool") {
    return typeof part.toolName === "string" ? part.toolName : null;
  }
  return type.startsWith("tool-") ? type.slice(5) : null;
}

function partsOf(messages: readonly MessageLike[]): PartLike[] {
  const out: PartLike[] = [];
  for (const m of messages) {
    if (m.role !== "assistant" || !Array.isArray(m.parts)) {
      continue;
    }
    out.push(...(m.parts as PartLike[]));
  }
  return out;
}

export async function syncChatApprovalResponses(opts: {
  approvals: ApprovalStore;
  userId: string;
  chatId: string;
  /** Saved messages before this request (to find newly answered cards). */
  before: readonly MessageLike[];
  after: readonly MessageLike[];
  now?: Date;
}): Promise<{ decided: number; superseded: number; alreadyDecided: number }> {
  const result = { decided: 0, superseded: 0, alreadyDecided: 0 };
  const waiting = new Set(
    partsOf(opts.before)
      .filter((p) => p.state === "approval-requested")
      .map((p) => String(p.toolCallId))
  );
  for (const part of partsOf(opts.after)) {
    const toolCallId =
      typeof part.toolCallId === "string" ? part.toolCallId : "";
    if (
      part.state !== "approval-responded" ||
      !toolCallId ||
      !waiting.has(toolCallId) ||
      typeof part.approval?.approved !== "boolean"
    ) {
      continue;
    }
    const toolName = toolNameOf(part);
    if (!toolName) {
      continue;
    }
    const approved = part.approval.approved;
    const digest = computeActionDigest(toolName, part.input);
    const row = await opts.approvals.findForCall({
      userId: opts.userId,
      origin: "chat",
      originId: opts.chatId,
      toolCallId,
    });

    if (row && row.actionDigest === digest) {
      const decided = await opts.approvals.decide({
        userId: opts.userId,
        id: row.id,
        decision: approved ? "approved" : "denied",
        via: "web",
        now: opts.now,
      });
      if (decided.ok) {
        result.decided += 1;
      } else {
        result.alreadyDecided += 1;
      }
      continue;
    }

    // Edited on the card (new digest), or no row yet: the owner approved
    // exactly this content by clicking. Bind a row to the new digest.
    const decision = await decideAction({ toolName, input: part.input });
    if (decision.verdict === "block") {
      continue;
    }
    const replacement = {
      userId: opts.userId,
      actionClass: decision.actionClass,
      toolName,
      actionDigest: decision.digest,
      summary: summarizeAction(toolName, part.input),
      preview: buildApprovalPreview(decision, part.input),
      origin: "chat" as const,
      originId: opts.chatId,
      toolCallId,
      expiresAt: null,
      now: opts.now,
    };
    let newId: string | null = null;
    if (row && row.status === "pending") {
      const replaced = await opts.approvals.supersede({
        userId: opts.userId,
        id: row.id,
        replacement,
      });
      if (replaced.ok) {
        newId = replaced.approval.id;
        result.superseded += 1;
      }
    } else if (!row) {
      newId = (await opts.approvals.create(replacement)).id;
    }
    if (newId) {
      const decided = await opts.approvals.decide({
        userId: opts.userId,
        id: newId,
        decision: approved ? "approved" : "denied",
        via: "web",
        now: opts.now,
      });
      if (decided.ok) {
        result.decided += 1;
      }
    } else {
      result.alreadyDecided += 1;
    }
  }
  return result;
}

const SOURCE_BY_TOOL: Record<string, string> = {
  webSearch: "web",
  firecrawlSearch: "web",
  firecrawlScrape: "web",
  firecrawlCrawlMap: "web",
  gmailReadMessages: "gmail",
  driveReadFiles: "drive",
  calendarReadEvents: "calendar",
  githubReadPullRequests: "github",
  cloudBrowseUrl: "cloud-browser",
};

/** Names of the untrusted sources a chat turn read (shown on the card). */
export function untrustedSourcesForTurn(opts: {
  toolNames: readonly string[];
  hasUntrustedAttachment?: boolean;
}): string[] {
  const out = new Set<string>();
  for (const name of opts.toolNames) {
    const source = SOURCE_BY_TOOL[name];
    if (source) {
      out.add(source);
    }
  }
  if (opts.hasUntrustedAttachment) {
    out.add("attachment");
  }
  return [...out];
}

/** The owner's own words on a turn: user text parts only, never tool output. */
export function ownerMessagesFrom(messages: readonly MessageLike[]): string[] {
  const out: string[] = [];
  for (const m of messages) {
    if (m.role !== "user" || !Array.isArray(m.parts)) {
      continue;
    }
    for (const p of m.parts as Array<{ type?: unknown; text?: unknown }>) {
      if (p.type === "text" && typeof p.text === "string") {
        out.push(p.text);
      }
    }
  }
  return out.slice(-6);
}
