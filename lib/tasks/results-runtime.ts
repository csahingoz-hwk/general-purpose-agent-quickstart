import "server-only";
import {
  getChatById,
  getTelegramLinkStatus,
  saveChat,
  saveMessages,
} from "@/lib/db/queries";
import {
  createPostgresApprovalPreferencesStore,
  createPostgresExecutionJournalStore,
  PROCESS_BOOT_ID,
} from "@/lib/safety/approval-preferences";
import {
  buildTaskApprovalButtons,
  sendTelegramText,
} from "@/lib/telegram-hardened";
import { getCopy, type UiLocale } from "@/lib/ui-copy";
import {
  deliverTaskResult,
  type ResultDeliveryDeps,
  taskResultsChatId,
} from "./results";
import type { BackgroundTaskRecord } from "./runner";
import { taskLocale } from "./runtime";

/** Owner's UI language when set, else the task prompt's language. */
export async function ownerLocale(
  task: Pick<BackgroundTaskRecord, "userId" | "prompt">
): Promise<UiLocale> {
  const settings = await createPostgresApprovalPreferencesStore()
    .getSettings(task.userId)
    .catch(() => null);
  const ui = settings?.uiLocale;
  return taskLocale(task.prompt, ui === "en" || ui === "tr" ? ui : null);
}

/** Public base URL for links (no secrets): AUTH_URL on Cloud Run, else Vercel's production host. */
export function appBaseUrl(
  env: Record<string, string | undefined> = process.env
): string | null {
  const basePath = (env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");
  const explicit = (env.AUTH_URL ?? env.NEXTAUTH_URL ?? "").trim();
  if (explicit) {
    return `${explicit.replace(/\/+$/, "")}${basePath}`;
  }
  const host = (env.VERCEL_PROJECT_PRODUCTION_URL ?? "").trim();
  return host ? `https://${host.replace(/\/+$/, "")}${basePath}` : null;
}

/** Make sure a chat row exists for the owner; tolerate a concurrent insert. */
export async function ensureOwnerChat(opts: {
  id: string;
  userId: string;
  title: string;
}): Promise<string | null> {
  const existing = await getChatById({ id: opts.id });
  if (existing) {
    return existing.userId === opts.userId ? existing.id : null;
  }
  try {
    await saveChat({
      id: opts.id,
      userId: opts.userId,
      title: opts.title,
      visibility: "private",
    });
  } catch {
    const again = await getChatById({ id: opts.id });
    return again && again.userId === opts.userId ? again.id : null;
  }
  return opts.id;
}

export async function saveAssistantText(opts: {
  chatId: string;
  messageId: string;
  text: string;
}): Promise<void> {
  await saveMessages({
    messages: [
      {
        id: opts.messageId,
        chatId: opts.chatId,
        role: "assistant",
        parts: [{ type: "text", text: opts.text }],
        attachments: [],
        createdAt: new Date(),
      },
    ],
  });
}

export function createProductionResultDeps(): ResultDeliveryDeps {
  return {
    journal: createPostgresExecutionJournalStore(),
    bootId: PROCESS_BOOT_ID,
    locale: ownerLocale,
    appBaseUrl: appBaseUrl(),
    resolveChatId: async (task, locale) => {
      if (task.chatId) {
        const chat = await getChatById({ id: task.chatId }).catch(() => null);
        if (chat && chat.userId === task.userId) {
          return chat.id;
        }
      }
      return await ensureOwnerChat({
        id: taskResultsChatId(task.userId),
        userId: task.userId,
        title: getCopy(locale).taskResultsChatTitle,
      });
    },
    saveAssistantMessage: saveAssistantText,
    getOwnerTelegramChatId: async (userId) => {
      if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) {
        return null;
      }
      const status = await getTelegramLinkStatus({ userId }).catch(() => null);
      return status?.telegramChatId ?? null;
    },
    sendTelegram: ({ chatId, text, buttons }) =>
      sendTelegramText({ chatId, text, buttons }),
    approvalButtons: (task, locale) => {
      const copy = getCopy(locale);
      return buildTaskApprovalButtons({
        task,
        secret: process.env.TELEGRAM_WEBHOOK_SECRET,
        labels: { approve: copy.telegramApprove, deny: copy.telegramDeny },
      });
    },
    log: (event, fields) => console.info(`[tasks] ${event}`, fields),
  };
}

export async function deliverTaskResultInProduction(
  task: BackgroundTaskRecord
): Promise<void> {
  await deliverTaskResult(task, createProductionResultDeps());
}
