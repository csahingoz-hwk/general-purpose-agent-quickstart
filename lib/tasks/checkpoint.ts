import type { ModelMessage } from "ai";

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

/**
 * What the Tasks UI and task APIs return: the row without the raw model
 * conversation (which can hold tool outputs), plus the pending approval.
 */
export function toPublicTask<T extends { checkpoint: unknown; prompt: string }>(
  task: T
): Omit<T, "checkpoint"> & {
  awaitingApproval: TaskCheckpoint["awaitingApproval"];
  modelCalls: number;
  toolSteps: number;
} {
  const { checkpoint, ...rest } = task;
  const cp = readCheckpoint(checkpoint, task.prompt);
  return {
    ...rest,
    awaitingApproval: cp.awaitingApproval,
    modelCalls: cp.modelCalls,
    toolSteps: cp.toolSteps,
  };
}
