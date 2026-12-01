import { deterministicUuid } from "@/lib/tasks/results";
import { taskLocale } from "@/lib/tasks/runtime";
import { fillCopy, getCopy, type UiLocale } from "@/lib/ui-copy";

/**
 * Telegram conversations (Phase 2 item 6 / A2.6).
 *
 * Owner text from the linked Telegram chat runs a normal assistant turn — the
 * same model routing, tools and owner policies as web chat (production
 * wiring: conversation-runtime.ts) — inside one persistent conversation per
 * Telegram chat. That conversation is a regular Chat row with a stable id, so
 * it also shows in the web app. The reply goes back to Telegram in chunks of
 * at most 4,096 characters.
 *
 * Long work goes to the background: when the model starts a task, when the
 * owner asks for it ("in the background" / "arka planda"), or when the turn
 * runs past its time limit, a durable task starts and the reply says so; the
 * result arrives later through results-back (lib/tasks/results.ts). A tool
 * that needs approval is handed to a task too, which pauses and sends signed
 * approve / deny buttons.
 */

export type ConversationRole = "user" | "assistant";

export type TelegramAssistantTurnResult = {
  text: string;
  /** A tool asked for owner approval and did not run. */
  pendingApproval: boolean;
  /** Background tasks the model started during the turn (delegateTask). */
  startedTaskIds: string[];
  /**
   * Of those, tasks paused for approval at creation (risky / sending work).
   * Their approve / deny buttons are sent by results-back.
   */
  approvalTaskIds?: string[];
};

export type TelegramConversationDeps = {
  ensureConversationChat: (opts: {
    chatId: string;
    userId: string;
    title: string;
  }) => Promise<string | null>;
  loadHistory: (
    chatId: string
  ) => Promise<Array<{ role: ConversationRole; text: string }>>;
  saveMessage: (opts: {
    chatId: string;
    messageId: string;
    role: ConversationRole;
    text: string;
  }) => Promise<void>;
  runAssistantTurn: (opts: {
    userId: string;
    chatId: string;
    text: string;
    history: Array<{ role: ConversationRole; text: string }>;
    locale: UiLocale;
    abortSignal: AbortSignal;
  }) => Promise<TelegramAssistantTurnResult>;
  startBackgroundTask: (opts: {
    userId: string;
    chatId: string;
    text: string;
    locale: UiLocale;
  }) => Promise<{ id: string }>;
  send: (opts: {
    chatId: string;
    text: string;
  }) => Promise<{ ok: boolean; sent?: number; error?: string }>;
  /** Turn time limit before the work moves to a background task. */
  turnTimeoutMs?: number;
  log?: (event: string, fields: Record<string, unknown>) => void;
};

export type TelegramTurnOutcome = {
  outcome: "replied" | "background" | "approval" | "failed";
  reply: string;
  chatId: string | null;
  taskId?: string;
  sent: number;
};

export const DEFAULT_TELEGRAM_TURN_TIMEOUT_MS = 50_000;

const BACKGROUND_REQUEST_PATTERN =
  /\b(?:in\s+the\s+background|as\s+a\s+background\s+task|take\s+your\s+time|deep\s+research)\b|(?<![\p{L}])(?:arka\s*planda|derinlemesine\s+araştır|acele\s+etme)(?![\p{L}])/iu;

export function wantsBackgroundWork(text: string): boolean {
  return BACKGROUND_REQUEST_PATTERN.test(text);
}

/** One conversation per (owner, Telegram chat), with a stable Chat id. */
export function telegramConversationChatId(
  userId: string,
  telegramChatId: string
): string {
  return deterministicUuid(`telegram-chat:${userId}:${telegramChatId}`);
}

export function telegramUserMessageId(
  userId: string,
  telegramChatId: string,
  updateId: string | null
): string {
  return updateId
    ? deterministicUuid(
        `telegram-update:${userId}:${telegramChatId}:${updateId}`
      )
    : crypto.randomUUID();
}

class TurnTimeout extends Error {
  constructor() {
    super("telegram_turn_timeout");
    this.name = "TurnTimeout";
  }
}

function errorReason(err: unknown): string {
  if (err instanceof Error) {
    const m = err.message.match(/\b(429|rate|timeout|unavailable)\b/i);
    return m ? m[1].toLowerCase() : err.name;
  }
  return "unknown";
}

export async function runTelegramConversationTurn(
  input: {
    userId: string;
    telegramChatId: string;
    text: string;
    updateId: string | null;
  },
  deps: TelegramConversationDeps
): Promise<TelegramTurnOutcome> {
  const log = deps.log ?? (() => undefined);
  const text = input.text.trim();
  // Reply in the language the owner wrote in (Turkish works end to end).
  const locale = taskLocale(text, null);
  const copy = getCopy(locale);
  const chatId = await deps.ensureConversationChat({
    chatId: telegramConversationChatId(input.userId, input.telegramChatId),
    userId: input.userId,
    title: copy.telegramChatTitle,
  });

  const reply = async (
    outcome: TelegramTurnOutcome["outcome"],
    message: string,
    taskId?: string
  ): Promise<TelegramTurnOutcome> => {
    if (chatId) {
      await deps
        .saveMessage({
          chatId,
          messageId: crypto.randomUUID(),
          role: "assistant",
          text: message,
        })
        .catch(() => undefined);
    }
    const sent = await deps
      .send({ chatId: input.telegramChatId, text: message })
      .catch((err: unknown) => ({
        ok: false,
        sent: 0,
        error: err instanceof Error ? err.name : "send_failed",
      }));
    if (!sent.ok) {
      log("telegram.reply_failed", { error: sent.error ?? "unknown" });
    }
    return { outcome, reply: message, chatId, taskId, sent: sent.sent ?? 0 };
  };

  if (!chatId) {
    return await reply(
      "failed",
      fillCopy(copy.telegramTurnFailed, { reason: "chat" })
    );
  }

  const history = await deps.loadHistory(chatId).catch(() => []);
  // Best effort: a storage hiccup must not cost the owner the answer.
  await deps
    .saveMessage({
      chatId,
      messageId: telegramUserMessageId(
        input.userId,
        input.telegramChatId,
        input.updateId
      ),
      role: "user",
      text,
    })
    .catch((err: unknown) =>
      log("telegram.save_user_failed", {
        error: err instanceof Error ? err.name : "unknown",
      })
    );

  const toBackground = async (
    outcome: "background" | "approval",
    message: string
  ): Promise<TelegramTurnOutcome> => {
    const task = await deps.startBackgroundTask({
      userId: input.userId,
      chatId,
      text,
      locale,
    });
    return await reply(outcome, message, task.id);
  };

  if (wantsBackgroundWork(text)) {
    return await toBackground("background", copy.telegramStartedBackground);
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new TurnTimeout()),
    deps.turnTimeoutMs ?? DEFAULT_TELEGRAM_TURN_TIMEOUT_MS
  );
  let turn: TelegramAssistantTurnResult;
  try {
    turn = await deps.runAssistantTurn({
      userId: input.userId,
      chatId,
      text,
      history,
      locale,
      abortSignal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.reason instanceof TurnTimeout) {
      log("telegram.turn_timeout", { chatId });
      return await toBackground("background", copy.telegramStartedBackground);
    }
    log("telegram.turn_failed", { chatId, reason: errorReason(err) });
    return await reply(
      "failed",
      fillCopy(copy.telegramTurnFailed, { reason: errorReason(err) })
    );
  } finally {
    clearTimeout(timer);
  }

  if (turn.pendingApproval) {
    return await toBackground("approval", copy.telegramNeedsApproval);
  }
  const answer = turn.text.trim();
  if (turn.approvalTaskIds?.length) {
    return await reply(
      "approval",
      answer
        ? `${answer}\n\n${copy.telegramNeedsApproval}`
        : copy.telegramNeedsApproval,
      turn.approvalTaskIds[0]
    );
  }
  if (turn.startedTaskIds.length > 0) {
    return await reply(
      "background",
      answer
        ? `${answer}\n\n${copy.telegramStartedBackground}`
        : copy.telegramStartedBackground,
      turn.startedTaskIds[0]
    );
  }
  if (!answer) {
    return await reply(
      "failed",
      fillCopy(copy.telegramTurnFailed, { reason: "empty" })
    );
  }
  return await reply("replied", answer);
}
