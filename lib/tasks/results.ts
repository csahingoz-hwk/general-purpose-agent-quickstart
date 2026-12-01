import { createHash } from "node:crypto";
import type { ToolExecutionJournalStore } from "@/lib/safety/approval-preferences";
import type { TelegramInlineButton } from "@/lib/telegram-hardened";
import { fillCopy, getCopy, type UiLocale } from "@/lib/ui-copy";
import { readCheckpoint } from "./checkpoint";
import type { BackgroundTaskRecord } from "./runner";

/**
 * Results back to the owner (A2.6). When a background task or routine run
 * ends as `succeeded`, `failed` or `awaiting_approval`, post one short
 * assistant message into the chat it came from (or the owner's "Task
 * results" chat) and send the same text to the owner's linked Telegram chat.
 *
 * Exactly once per (task id, status): each delivery channel is claimed in the
 * existing execution journal (chatId = task id, toolCallId = result key)
 * before it runs, and the chat message id is derived from the same key, so a
 * second call — a retried slice, a duplicate dispatch — finds the entry and
 * does nothing. A paused task that pauses again on a *different* tool gets a
 * new key (the pending tool call id is part of it).
 */

export type ResultStatus = "succeeded" | "failed" | "awaiting_approval";

export type ResultDeliveryDeps = {
  journal: ToolExecutionJournalStore;
  bootId?: string;
  locale: (task: BackgroundTaskRecord) => UiLocale | Promise<UiLocale>;
  /** Base URL for the Tasks link (no secrets in it). Null: no link. */
  appBaseUrl: string | null;
  /** Chat the result goes to: the task's chat if it still exists, else the results chat. */
  resolveChatId: (
    task: BackgroundTaskRecord,
    locale: UiLocale
  ) => Promise<string | null>;
  saveAssistantMessage: (opts: {
    chatId: string;
    messageId: string;
    text: string;
  }) => Promise<void>;
  getOwnerTelegramChatId: (userId: string) => Promise<string | null>;
  sendTelegram: (opts: {
    chatId: string;
    text: string;
    buttons?: TelegramInlineButton[][];
  }) => Promise<{ ok: boolean; error?: string }>;
  approvalButtons?: (
    task: BackgroundTaskRecord,
    locale: UiLocale
  ) =>
    | TelegramInlineButton[][]
    | undefined
    | Promise<TelegramInlineButton[][] | undefined>;
  log?: (event: string, fields: Record<string, unknown>) => void;
};

export type ChannelOutcome =
  | "sent"
  | "duplicate"
  | "skipped"
  | "not_linked"
  | "failed";

export type ResultDeliveryOutcome = {
  key: string;
  chat: ChannelOutcome;
  telegram: ChannelOutcome;
};

const MAX_RESULT_CHARS = 3500;

function isResultStatus(status: string): status is ResultStatus {
  return (
    status === "succeeded" ||
    status === "failed" ||
    status === "awaiting_approval"
  );
}

function pendingApproval(task: BackgroundTaskRecord) {
  if (!task.checkpoint) {
    return null;
  }
  return readCheckpoint(task.checkpoint, task.prompt).awaitingApproval;
}

/** `succeeded` | `failed` | `awaiting_approval:<pending tool call or start>`. */
export function resultKey(task: BackgroundTaskRecord): string {
  if (task.status === "awaiting_approval") {
    return `awaiting_approval:${pendingApproval(task)?.toolCallId ?? "start"}`;
  }
  return task.status;
}

/** Name-based (v5-style) UUID from a seed: stable ids for idempotent rows. */
export function deterministicUuid(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  const variant = ((Number.parseInt(h[16] ?? "0", 16) & 0x3) | 0x8).toString(
    16
  );
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Deterministic message id for (task, key): a replay can't add a second row. */
export function resultMessageId(taskId: string, key: string): string {
  return deterministicUuid(`task-result:${taskId}:${key}`);
}

/** The owner's "Task results" chat (one per owner, stable id). */
export function taskResultsChatId(userId: string): string {
  return deterministicUuid(`task-results-chat:${userId}`);
}

function truncate(text: string, max: number): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function tasksLink(
  appBaseUrl: string | null,
  taskId: string
): string | null {
  if (!appBaseUrl) {
    return null;
  }
  return `${appBaseUrl.replace(/\/+$/, "")}/tasks?task=${encodeURIComponent(taskId)}`;
}

export function formatTaskResultMessage(
  task: BackgroundTaskRecord,
  locale: UiLocale,
  appBaseUrl: string | null
): string {
  const copy = getCopy(locale);
  const title = truncate(task.title, 160);
  if (task.status === "succeeded") {
    return [
      fillCopy(copy.taskResultSucceeded, { title }),
      truncate(task.output ?? "", MAX_RESULT_CHARS),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (task.status === "failed") {
    return [
      fillCopy(copy.taskResultFailed, { title }),
      truncate(task.error ?? "", 1200),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  const pending = pendingApproval(task);
  const link = tasksLink(appBaseUrl, task.id);
  return [
    fillCopy(copy.taskResultAwaitingApproval, { title }),
    pending
      ? fillCopy(copy.taskResultApprovalAction, {
          tool: `${pending.toolName}${pending.inputPreview ? ` — ${truncate(pending.inputPreview, 300)}` : ""}`,
        })
      : "",
    link
      ? fillCopy(copy.taskResultApproveLink, { link })
      : copy.taskResultApproveHint,
  ]
    .filter(Boolean)
    .join("\n");
}

async function claim(
  deps: ResultDeliveryDeps,
  task: BackgroundTaskRecord,
  channel: "chat" | "telegram",
  key: string
): Promise<boolean> {
  const begun = await deps.journal.beginExecution({
    userId: task.userId,
    chatId: task.id,
    toolCallId: `result:${key}:${channel}`,
    toolName: `taskResult.${channel}`,
    digest: createHash("sha256")
      .update(`${task.id}:${key}:${channel}`)
      .digest("hex"),
    bootId: deps.bootId,
  });
  return begun.allowed;
}

async function settle(
  deps: ResultDeliveryDeps,
  task: BackgroundTaskRecord,
  channel: "chat" | "telegram",
  key: string,
  ok: boolean
) {
  await deps.journal
    .finishExecution({
      chatId: task.id,
      toolCallId: `result:${key}:${channel}`,
      status: ok ? "completed" : "failed",
    })
    .catch(() => undefined);
}

export async function deliverTaskResult(
  task: BackgroundTaskRecord,
  deps: ResultDeliveryDeps
): Promise<ResultDeliveryOutcome | null> {
  // Sub-tasks report to their parent, not to the owner.
  if (!isResultStatus(task.status) || task.parentTaskId) {
    return null;
  }
  const log = deps.log ?? (() => undefined);
  const key = resultKey(task);
  const locale = await deps.locale(task);
  const text = formatTaskResultMessage(task, locale, deps.appBaseUrl);
  const outcome: ResultDeliveryOutcome = {
    key,
    chat: "skipped",
    telegram: "skipped",
  };

  // 1. The chat (a real assistant message row, visible on reload).
  try {
    if (await claim(deps, task, "chat", key)) {
      const chatId = await deps.resolveChatId(task, locale);
      if (chatId) {
        await deps.saveAssistantMessage({
          chatId,
          messageId: resultMessageId(task.id, key),
          text,
        });
        outcome.chat = "sent";
      }
      await settle(deps, task, "chat", key, Boolean(chatId));
    } else {
      outcome.chat = "duplicate";
    }
  } catch (err) {
    outcome.chat = "failed";
    await settle(deps, task, "chat", key, false);
    log("task.result_chat_failed", {
      taskId: task.id,
      error: err instanceof Error ? err.name : "unknown",
    });
  }

  // 2. Telegram (linked owner chat only).
  try {
    const telegramChatId = await deps.getOwnerTelegramChatId(task.userId);
    if (!telegramChatId) {
      outcome.telegram = "not_linked";
    } else if (await claim(deps, task, "telegram", key)) {
      const sent = await deps.sendTelegram({
        chatId: telegramChatId,
        text,
        buttons:
          task.status === "awaiting_approval"
            ? await Promise.resolve(deps.approvalButtons?.(task, locale)).catch(
                () => undefined
              )
            : undefined,
      });
      outcome.telegram = sent.ok ? "sent" : "failed";
      await settle(deps, task, "telegram", key, sent.ok);
      if (!sent.ok) {
        log("task.result_telegram_failed", {
          taskId: task.id,
          error: sent.error ?? "unknown",
        });
      }
    } else {
      outcome.telegram = "duplicate";
    }
  } catch (err) {
    outcome.telegram = "failed";
    await settle(deps, task, "telegram", key, false);
    log("task.result_telegram_failed", {
      taskId: task.id,
      error: err instanceof Error ? err.name : "unknown",
    });
  }

  log("task.result_delivered", { taskId: task.id, ...outcome });
  return outcome;
}
