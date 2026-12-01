"use server";

import type { UIMessage } from "ai";
import { cookies } from "next/headers";
import { auth } from "@/app/(auth)/auth";
import type { VisibilityType } from "@/components/chat/visibility-selector";
import { isPickable, normalizeEffort } from "@/lib/ai/catalog";
import { acquireChatLock } from "@/lib/db/chat-lock";
import {
  deleteMessagesByChatIdAfterTimestamp,
  getChatById,
  getMessageById,
  updateChatModelSettings,
  updateChatVisibilityById,
} from "@/lib/db/queries";
import { getTextFromMessage } from "@/lib/utils";

export async function saveChatModelAsCookie(model: string) {
  if (!(await auth())) {
    throw new Error("Unauthorized");
  }
  const cookieStore = await cookies();
  cookieStore.set("chat-model", model);
}

export async function generateTitleFromUserMessage({
  message,
}: {
  message: UIMessage;
}) {
  if (!(await auth())) {
    throw new Error("Unauthorized");
  }
  return (
    getTextFromMessage(message).replace(/\s+/g, " ").trim().slice(0, 70) ||
    "New chat"
  );
}

export async function deleteTrailingMessages({ id }: { id: string }) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const [message] = await getMessageById({ id });
  if (!message) {
    throw new Error("Message not found");
  }

  const chat = await getChatById({ id: message.chatId });
  if (!chat || chat.userId !== session.user.id) {
    throw new Error("Unauthorized");
  }

  const release = await acquireChatLock(message.chatId);
  if (!release) {
    throw new Error("Wait for the current reply before editing");
  }
  try {
    await deleteMessagesByChatIdAfterTimestamp({
      chatId: message.chatId,
      timestamp: message.createdAt,
    });
  } finally {
    await release();
  }
}

export async function updateChatVisibility({
  chatId,
  visibility,
}: {
  chatId: string;
  visibility: VisibilityType;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const chat = await getChatById({ id: chatId });
  if (!chat || chat.userId !== session.user.id) {
    throw new Error("Unauthorized");
  }

  await updateChatVisibilityById({ chatId, visibility });
}

/**
 * Phase 3 (A3.1): save the picker's choice on the chat so it survives reloads
 * and shows on every device. A chat that has no row yet (first message not
 * sent) is saved with the first turn instead; returns false then.
 */
export async function saveChatModelSettings({
  chatId,
  modelId,
  effort,
}: {
  chatId: string;
  modelId: string;
  effort?: string | null;
}): Promise<{ saved: boolean; modelId: string; effort: string | null }> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  if (!isPickable(modelId, "chat")) {
    throw new Error("Unknown model");
  }
  const normalizedEffort = normalizeEffort(modelId, effort);
  const chat = await getChatById({ id: chatId });
  if (!chat) {
    return { saved: false, modelId, effort: normalizedEffort };
  }
  if (chat.userId !== session.user.id) {
    throw new Error("Unauthorized");
  }
  await updateChatModelSettings({
    chatId,
    userId: session.user.id,
    modelId,
    effort: normalizedEffort,
  });
  return { saved: true, modelId, effort: normalizedEffort };
}
