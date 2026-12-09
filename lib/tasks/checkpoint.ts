import type { ModelMessage } from "ai";
import {
  createSignedFileToken,
  verifySignedFileToken,
} from "@/lib/files/signed-url";

/**
 * What the executor saves on the `BackgroundTask` row after every model step
 * and every tool call. Enough to resume on another instance after a crash,
 * redeploy or deadline without repeating a side effect:
 *
 * - the model conversation so far (assistant tool calls are saved BEFORE any
 *   of them runs, so a resume knows which calls were already requested);
 * - per-call approval decisions;
 * - counters used to prove real work happened (no fake success, A2.7).
 *
 * Side-effect safety does not rely on this alone: every tool call also goes
 * through the `ToolExecutionJournal` keyed by (task id, tool call id).
 */
export type TaskCheckpoint = {
  version: 1;
  messages: ModelMessage[];
  modelCalls: number;
  toolSteps: number;
  slices: number;
  approvals: Record<string, "approved" | "denied">;
  /**
   * Phase 4: the `Approval` row behind each asked tool call. An "approved"
   * decision runs the call only by consuming this row with a matching
   * digest (lib/safety/approvals.ts).
   */
  approvalIds?: Record<string, string>;
  /** Why a call was refused/denied (expired, edited, denied elsewhere). */
  approvalNotes?: Record<string, string>;
  awaitingApproval: {
    toolCallId: string;
    toolName: string;
    inputPreview: string;
    /** The pending `Approval` row (Phase 4). Absent: a pre-start pause. */
    approvalId?: string;
  } | null;
  /** Pre-start pause (delegateTask on risky input): its `Approval` row. */
  startApprovalId?: string;
  consecutiveTransientErrors: number;
  /** Owner approved the whole task before it started (delegate pause). */
  preApproved?: boolean;
  /** Child task ids whose results were already handed to the model. */
  reportedChildren?: string[];
  /**
   * Phase 5: the lane that answered each successful model step (e.g.
   * `gemini-4-neon`, `claude-haiku-5.5`, `mac-bridge`), in order.
   */
  servedBy?: string[];
};

export function initialCheckpoint(prompt: string): TaskCheckpoint {
  return {
    version: 1,
    messages: [{ role: "user", content: prompt }],
    modelCalls: 0,
    toolSteps: 0,
    slices: 0,
    approvals: {},
    awaitingApproval: null,
    consecutiveTransientErrors: 0,
  };
}

export function readCheckpoint(value: unknown, prompt: string): TaskCheckpoint {
  if (
    value &&
    typeof value === "object" &&
    (value as { version?: unknown }).version === 1 &&
    Array.isArray((value as { messages?: unknown }).messages)
  ) {
    const cp = value as TaskCheckpoint;
    return {
      ...initialCheckpoint(prompt),
      ...cp,
      approvals: { ...(cp.approvals ?? {}) },
      approvalIds: { ...(cp.approvalIds ?? {}) },
      approvalNotes: { ...(cp.approvalNotes ?? {}) },
      messages: cp.messages.length
        ? cp.messages
        : initialCheckpoint(prompt).messages,
    };
  }
  return initialCheckpoint(prompt);
}

export type PendingToolCall = {
  toolCallId: string;
  toolName: string;
  input: unknown;
};

/**
 * Tool calls from the last assistant message that have no result yet.
 * Provider-executed calls are skipped (the provider already ran them).
 */
export function pendingToolCalls(messages: ModelMessage[]): PendingToolCall[] {
  let lastAssistant = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      lastAssistant = i;
      break;
    }
  }
  if (lastAssistant < 0) {
    return [];
  }
  const assistant = messages[lastAssistant];
  if (typeof assistant.content === "string") {
    return [];
  }
  const answered = new Set<string>();
  for (const m of messages.slice(lastAssistant + 1)) {
    if (m.role === "tool") {
      for (const part of m.content) {
        if (part.type === "tool-result") {
          answered.add(part.toolCallId);
        }
      }
    }
  }
  const calls: PendingToolCall[] = [];
  for (const part of assistant.content) {
    if (
      part.type === "tool-call" &&
      !part.providerExecuted &&
      !answered.has(part.toolCallId)
    ) {
      calls.push({
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        input: part.input,
      });
    }
  }
  return calls;
}

/** The final answer: text of the last assistant message, if it made no calls. */
export function finalAssistantText(messages: ModelMessage[]): string | null {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") {
    return null;
  }
  if (typeof last.content === "string") {
    return last.content;
  }
  if (last.content.some((p) => p.type === "tool-call" && !p.providerExecuted)) {
    return null;
  }
  return last.content
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");
}

/** JSON round-trip so a checkpoint never holds class instances or undefined. */
export function toJsonSafe(value: unknown): unknown {
  if (value === undefined) {
    return null;
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

const FILE_OUTPUT_TOOLS = new Set([
  "buildHtmlPageOrDashboard",
  "cloudExportFileToChat",
  "generateInfographic",
  "runStudioJob",
]);
const PRIVATE_DOWNLOAD =
  /^\/api\/files\/([\w-]+\.[\w-]+)(?:\?disposition=attachment)?$/;

type FileResult = {
  status?: unknown;
  downloadUrl?: unknown;
  artifacts?: unknown;
} | null;

function downloadCandidates(result: FileResult): unknown[] {
  if (result?.status === "verified" && Array.isArray(result.artifacts)) {
    return result.artifacts
      .slice(0, 8)
      .map((artifact) => artifact?.downloadUrl);
  }
  return result?.status === "ok" ? [result.downloadUrl] : [];
}

export function latestStudioCheck(messages: ModelMessage[]) {
  for (const message of messages.toReversed()) {
    if (message.role !== "tool") {
      continue;
    }
    const studio = message.content.findLast(
      (part) => part.type === "tool-result" && part.toolName === "runStudioJob"
    );
    if (studio?.type === "tool-result") {
      return studio.output.type === "json" &&
        (studio.output.value as FileResult)?.status === "verified"
        ? "verified"
        : "failed";
    }
  }
  return null;
}

function taskDownloads(checkpoint: TaskCheckpoint, userId: string) {
  const files = new Map<string, { filename: string; href: string }>();
  for (const message of checkpoint.messages) {
    if (message.role !== "tool") {
      continue;
    }
    for (const part of message.content) {
      if (
        part.type !== "tool-result" ||
        !FILE_OUTPUT_TOOLS.has(part.toolName) ||
        part.output.type !== "json"
      ) {
        continue;
      }
      for (const url of downloadCandidates(part.output.value as FileResult)) {
        const token =
          typeof url === "string" ? PRIVATE_DOWNLOAD.exec(url)?.[1] : undefined;
        if (!token) {
          continue;
        }
        // A stored tool result can renew its download only for the task owner.
        const verified = verifySignedFileToken(token, {
          expectedUserId: userId,
          ignoreExpiry: true,
        });
        if (verified.valid) {
          files.set(verified.payload.fid, {
            filename: verified.payload.name,
            href: `/api/files/${createSignedFileToken(verified.payload)}?disposition=attachment`,
          });
        }
      }
    }
  }
  return [...files.values()];
}

/** Owner-facing task read model. Raw checkpoint contents remain server-side. */
export function toPublicTask<
  T extends { checkpoint: unknown; prompt: string; userId: string },
>(task: T) {
  const { checkpoint, ...rest } = task;
  const cp = readCheckpoint(checkpoint, task.prompt);
  return {
    ...rest,
    awaitingApproval: cp.awaitingApproval,
    modelCalls: cp.modelCalls,
    toolSteps: cp.toolSteps,
    downloads: taskDownloads(cp, task.userId),
  };
}
