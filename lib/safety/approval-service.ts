import { readCheckpoint } from "@/lib/tasks/checkpoint";
import type { BackgroundTaskRecord } from "@/lib/tasks/runner";
import {
  type ApprovalDecidedVia,
  type ApprovalOrigin,
  type ApprovalRecord,
  type ApprovalStore,
  approvalExpiresAt,
} from "./approvals";
import { computeActionDigest } from "./digest";
import {
  buildApprovalPreview,
  decideAction,
  summarizeAction,
} from "./pipeline";

/**
 * One way to answer an approval, whatever the surface (web inbox, chat card,
 * Tasks page, Telegram button, Mac notification later): decide the `Approval`
 * row first (first answer wins), then continue whatever was waiting on it.
 */

/** Tool-call id used for a task paused before its first step. */
export const TASK_START_CALL_ID = "task-start";

const TASK_ORIGINS: ReadonlySet<ApprovalOrigin> = new Set([
  "task",
  "routine",
  "telegram",
  "webhook",
  "voice",
]);

export function isTaskOrigin(origin: ApprovalOrigin): boolean {
  return TASK_ORIGINS.has(origin);
}

export type ContinueTask = (opts: {
  userId: string;
  taskId: string;
  decision: "approved" | "denied";
  approvalId: string;
  note?: "expired";
}) => Promise<BackgroundTaskRecord | null>;

export type OnVaultApproved = (opts: {
  userId: string;
  approval: ApprovalRecord;
  sealed: string | null;
}) => Promise<void>;

export type AnswerResult =
  | {
      ok: true;
      approval: ApprovalRecord;
      task: BackgroundTaskRecord | null;
    }
  | {
      ok: false;
      reason: "not_found" | "already_decided" | "expired" | "digest_mismatch";
      approval: ApprovalRecord | null;
    };

export async function answerApproval(opts: {
  approvals: ApprovalStore;
  userId: string;
  approvalId: string;
  decision: "approved" | "denied";
  via: ApprovalDecidedVia;
  expectedDigest?: string;
  expectedDigestPrefix?: string;
  continueTask?: ContinueTask;
  onVaultApproved?: OnVaultApproved;
  now?: Date;
}): Promise<AnswerResult> {
  const decided = await opts.approvals.decide({
    userId: opts.userId,
    id: opts.approvalId,
    decision: opts.decision,
    via: opts.via,
    expectedDigest: opts.expectedDigest,
    expectedDigestPrefix: opts.expectedDigestPrefix,
    now: opts.now,
  });
  if (!decided.ok) {
    return decided;
  }
  const approval = decided.approval;
  let task: BackgroundTaskRecord | null = null;

  if (isTaskOrigin(approval.origin) && opts.continueTask) {
    if (
      approval.toolCallId === TASK_START_CALL_ID &&
      opts.decision === "approved"
    ) {
      // Starting the task is the approved action: consume it now.
      await opts.approvals.consume({
        userId: opts.userId,
        id: approval.id,
        actionDigest: approval.actionDigest,
        now: opts.now,
      });
    }
    task = await opts.continueTask({
      userId: opts.userId,
      taskId: approval.originId,
      decision: opts.decision,
      approvalId: approval.id,
    });
  }

  if (
    approval.origin === "vault" &&
    opts.decision === "approved" &&
    opts.onVaultApproved
  ) {
    const consumed = await opts.approvals.consume({
      userId: opts.userId,
      id: approval.id,
      actionDigest: approval.actionDigest,
      now: opts.now,
    });
    if (consumed.ok) {
      await opts.onVaultApproved({
        userId: opts.userId,
        approval: consumed.approval,
        sealed: consumed.sealed,
      });
      return { ok: true, approval: consumed.approval, task };
    }
  }
  return { ok: true, approval, task };
}

/**
 * Tick (idempotent): pending rows past `expiresAt` become `expired`; a task
 * waiting on one gets a note and continues without the action.
 */
export async function expireDueApprovals(opts: {
  approvals: ApprovalStore;
  continueTask?: ContinueTask;
  now?: Date;
  limit?: number;
}): Promise<{ expired: number; tasksNoted: number }> {
  const rows = await opts.approvals.expireDue({
    now: opts.now,
    limit: opts.limit,
  });
  let tasksNoted = 0;
  for (const row of rows) {
    if (!isTaskOrigin(row.origin) || !opts.continueTask) {
      continue;
    }
    const task = await opts
      .continueTask({
        userId: row.userId,
        taskId: row.originId,
        decision: "denied",
        approvalId: row.id,
        note: "expired",
      })
      .catch(() => null);
    if (task) {
      tasksNoted += 1;
    }
  }
  return { expired: rows.length, tasksNoted };
}

/**
 * The `Approval` row a paused task is waiting on. Tasks paused by the Phase 4
 * executor already carry it; a task paused before it started (risky
 * delegateTask) or by an older build gets one now (same digest rules).
 */
export async function ensureTaskApprovalRow(opts: {
  approvals: ApprovalStore;
  task: BackgroundTaskRecord;
  origin: ApprovalOrigin;
  now?: Date;
}): Promise<ApprovalRecord | null> {
  const { task } = opts;
  if (task.status !== "awaiting_approval") {
    return null;
  }
  const cp = readCheckpoint(task.checkpoint, task.prompt);
  const now = opts.now ?? new Date();
  const pending = cp.awaitingApproval;
  if (pending?.approvalId) {
    return await opts.approvals.get({
      userId: task.userId,
      id: pending.approvalId,
    });
  }

  const toolCallId = pending?.toolCallId ?? TASK_START_CALL_ID;
  const existing = await opts.approvals.findForCall({
    userId: task.userId,
    origin: opts.origin,
    originId: task.id,
    toolCallId,
  });
  if (existing) {
    return existing;
  }

  if (!pending) {
    const input = { kind: task.kind, title: task.title, prompt: task.prompt };
    const decision = await decideAction({
      toolName: "delegateTask",
      input,
      untrustedSources: task.origin === "webhook" ? ["webhook"] : [],
    });
    return await opts.approvals.create({
      userId: task.userId,
      actionClass: decision.actionClass,
      toolName: "delegateTask",
      actionDigest: computeTaskStartDigest(task),
      summary: `Start background task: ${task.title}`.slice(0, 300),
      preview: {
        ...buildApprovalPreview(decision, {
          title: task.title,
          prompt: task.prompt.slice(0, 1500),
        }),
        editable: [],
        canAlwaysAllow: false,
        taskTitle: task.title,
      },
      origin: opts.origin,
      originId: task.id,
      toolCallId: TASK_START_CALL_ID,
      expiresAt: approvalExpiresAt(opts.origin, now),
      now,
    });
  }

  // Older checkpoint: find the paused call's input to bind the digest.
  const callInput = findToolCallInput(cp.messages, pending.toolCallId);
  const decision = await decideAction({
    toolName: pending.toolName,
    input: callInput,
  });
  return await opts.approvals.create({
    userId: task.userId,
    actionClass: decision.actionClass,
    toolName: pending.toolName,
    actionDigest: computeActionDigest(pending.toolName, callInput),
    summary: summarizeAction(pending.toolName, callInput),
    preview: buildApprovalPreview(decision, callInput, {
      taskTitle: task.title,
    }),
    origin: opts.origin,
    originId: task.id,
    toolCallId: pending.toolCallId,
    expiresAt: approvalExpiresAt(opts.origin, now),
    now,
  });
}

export function computeTaskStartDigest(
  task: Pick<BackgroundTaskRecord, "kind" | "title" | "prompt">
): string {
  return computeActionDigest("telegramTaskApproval", {
    kind: task.kind,
    title: task.title,
    prompt: task.prompt,
  });
}

export function findToolCallInput(
  messages: readonly unknown[],
  toolCallId: string
): unknown {
  for (const m of messages) {
    const msg = m as { role?: string; content?: unknown };
    if (msg.role !== "assistant" || !Array.isArray(msg.content)) {
      continue;
    }
    for (const part of msg.content as Record<string, unknown>[]) {
      if (part.type === "tool-call" && part.toolCallId === toolCallId) {
        return part.input;
      }
    }
  }
  return {};
}

export type EditResult =
  | { ok: true; previous: ApprovalRecord; approval: ApprovalRecord }
  | {
      ok: false;
      reason:
        | "not_found"
        | "already_decided"
        | "not_editable"
        | "edit_in_chat"
        | "task_not_waiting"
        | "blocked";
      message?: string;
    };

/**
 * Inbox "Edit" (A4.2): the owner changes editable fields of a paused task's
 * action. The old row is superseded; a NEW pending row with the new digest is
 * created and must be approved before anything runs. The old approval can
 * never run the changed action (its digest no longer matches).
 */
export async function editApproval(opts: {
  approvals: ApprovalStore;
  taskStore: Pick<
    import("@/lib/tasks/runner").DurableTaskStore,
    "getTask" | "updatePausedCheckpoint"
  >;
  userId: string;
  approvalId: string;
  fields: Record<string, string>;
  /** Localised note for the task's step list. */
  stepMessage?: string;
  now?: Date;
}): Promise<EditResult> {
  const row = await opts.approvals.get({
    userId: opts.userId,
    id: opts.approvalId,
  });
  if (!row) {
    return { ok: false, reason: "not_found" };
  }
  if (row.status !== "pending") {
    return { ok: false, reason: "already_decided" };
  }
  if (!isTaskOrigin(row.origin)) {
    return { ok: false, reason: "edit_in_chat" };
  }
  const editable = new Set(row.preview.editable);
  const keys = Object.keys(opts.fields);
  if (keys.length === 0 || keys.some((k) => !editable.has(k))) {
    return { ok: false, reason: "not_editable" };
  }
  const task = await opts.taskStore.getTask({
    userId: opts.userId,
    id: row.originId,
  });
  if (
    !task ||
    task.status !== "awaiting_approval" ||
    !opts.taskStore.updatePausedCheckpoint
  ) {
    return { ok: false, reason: "task_not_waiting" };
  }
  const cp = readCheckpoint(task.checkpoint, task.prompt);
  if (
    !cp.awaitingApproval ||
    cp.awaitingApproval.toolCallId !== row.toolCallId ||
    (cp.awaitingApproval.approvalId &&
      cp.awaitingApproval.approvalId !== row.id)
  ) {
    return { ok: false, reason: "task_not_waiting" };
  }

  // Rewrite the paused call's input inside the checkpoint.
  let newInput: Record<string, unknown> | null = null;
  for (const m of cp.messages) {
    const msg = m as { role?: string; content?: unknown };
    if (msg.role !== "assistant" || !Array.isArray(msg.content)) {
      continue;
    }
    for (const part of msg.content as Record<string, unknown>[]) {
      if (part.type === "tool-call" && part.toolCallId === row.toolCallId) {
        const base =
          part.input && typeof part.input === "object"
            ? (part.input as Record<string, unknown>)
            : {};
        const patch: Record<string, unknown> = {};
        for (const k of keys) {
          const value = String(opts.fields[k] ?? "").slice(0, 20_000);
          patch[k] = Array.isArray(base[k])
            ? value
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean)
            : value;
        }
        newInput = { ...base, ...patch };
        part.input = newInput;
      }
    }
  }
  if (!newInput) {
    return { ok: false, reason: "task_not_waiting" };
  }

  const decision = await decideAction({
    toolName: row.toolName,
    input: newInput,
    untrustedSources: row.preview.untrustedSources,
  });
  if (decision.verdict === "block") {
    return {
      ok: false,
      reason: "blocked",
      message: decision.blockedReason ?? undefined,
    };
  }
  const now = opts.now ?? new Date();
  const replaced = await opts.approvals.supersede({
    userId: opts.userId,
    id: row.id,
    replacement: {
      userId: opts.userId,
      actionClass: decision.actionClass,
      toolName: row.toolName,
      actionDigest: decision.digest,
      summary: summarizeAction(row.toolName, newInput),
      preview: buildApprovalPreview(decision, newInput, {
        taskTitle: row.preview.taskTitle,
      }),
      origin: row.origin,
      originId: row.originId,
      toolCallId: row.toolCallId,
      expiresAt: approvalExpiresAt(row.origin, now),
      now,
    },
  });
  if (!replaced.ok) {
    return { ok: false, reason: replaced.reason };
  }
  cp.awaitingApproval = {
    ...cp.awaitingApproval,
    approvalId: replaced.approval.id,
    inputPreview: JSON.stringify(newInput).slice(0, 600),
  };
  await opts.taskStore.updatePausedCheckpoint({
    userId: opts.userId,
    id: task.id,
    checkpoint: cp,
    stepMessage:
      opts.stepMessage ??
      "Action edited by the owner — waiting for a new approval.",
  });
  return { ok: true, previous: replaced.previous, approval: replaced.approval };
}
