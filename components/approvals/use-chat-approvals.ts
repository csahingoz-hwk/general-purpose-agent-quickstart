"use client";

import useSWR from "swr";
import type { ChatApprovalRowView } from "@/components/chat/approval-card";
import { fetcher } from "@/lib/utils";

type RowLike = ChatApprovalRowView & {
  origin: string;
  toolCallId: string | null;
  createdAt: string;
};

type ApprovalsResponse = { pending?: RowLike[]; decided?: RowLike[] };

/**
 * The `Approval` rows behind this chat's cards (Phase 4). Fetched only while
 * the message has a card waiting, and polled so an answer given in the inbox
 * or on Telegram reaches the open chat (first answer wins).
 */
export function useChatApprovalRows(
  chatId: string,
  enabled: boolean
): (toolCallId: string) => ChatApprovalRowView | null {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const { data } = useSWR<ApprovalsResponse>(
    enabled
      ? `${basePath}/api/approvals?originId=${encodeURIComponent(chatId)}`
      : null,
    fetcher,
    { refreshInterval: enabled ? 10_000 : 0 }
  );
  const rows = [...(data?.pending ?? []), ...(data?.decided ?? [])].filter(
    (r) => r.origin === "chat" && r.status !== "superseded"
  );
  return (toolCallId: string) =>
    rows
      .filter((r) => r.toolCallId === toolCallId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}
