import { after } from "next/server";
import { isOwnerIdentity } from "@/lib/access-policy";
import { executeApprovedTask } from "@/lib/ai/tools/delegate-task";
import { createPostgresEventRoutineStore } from "@/lib/routines/event-routines";
import { createPostgresTaskStore } from "@/lib/tasks/runner";
import {
  handleHardenedTelegramUpdate,
  isTelegramWebhookEnabled,
  sendTelegramText,
  type TelegramUpdatePayload,
} from "@/lib/telegram-hardened";
import { getCopy } from "@/lib/ui-copy";

export function POST(): Response;
export function POST(request: Request): Response | Promise<Response>;
export function POST(request?: Request): Response | Promise<Response> {
  // Default fail-closed synchronous 503 unless explicitly enabled by owner.
  if (!isTelegramWebhookEnabled() || !request) {
    return Response.json(
      { error: "Telegram execution is disabled pending security review" },
      { status: 503 }
    );
  }

  return (async () => {
    const secretHeader = request.headers.get("x-telegram-bot-api-secret-token");
    let update: TelegramUpdatePayload;
    try {
      update = (await request.json()) as TelegramUpdatePayload;
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const { getUserByTelegramChatId } = await import("@/lib/db/queries");
    const taskStore = createPostgresTaskStore();

    const result = await handleHardenedTelegramUpdate({
      secretHeader,
      webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
      update,
      resolveOwnerByChatId: async (chatId) => {
        const found = await getUserByTelegramChatId({ telegramChatId: chatId });
        if (!found) {
          return null;
        }
        // Enforce single-owner APP_OWNER_EMAIL policy in addition to DB link!
        if (!isOwnerIdentity({ email: found.email, type: "regular" })) {
          return null;
        }
        return { id: found.id, email: found.email };
      },
      taskStore,
      // Telegram re-delivers until it gets a 2xx: each update_id runs once.
      claimUpdateOnce: ({ userId, updateId }) =>
        createPostgresEventRoutineStore().claimEventOnce({
          userId,
          source: "telegram-update",
          externalEventId: updateId,
        }),
      // Signed approve / deny buttons: resume from the checkpoint + dispatch.
      decideApproval: async ({ userId, taskId, decision, telegramChatId }) => {
        const decided = await executeApprovedTask({
          userId,
          taskId,
          decision,
          store: taskStore,
        });
        if (decided) {
          const { ownerLocale } = await import("@/lib/tasks/results-runtime");
          const copy = getCopy(await ownerLocale(decided));
          await sendTelegramText({
            chatId: telegramChatId,
            text:
              decision === "approved"
                ? copy.telegramApproved
                : copy.telegramDenied,
          }).catch(() => null);
        }
        return decided;
      },
      // Phase 4: signed buttons bound to the `Approval` row — first answer
      // wins across Telegram, the web inbox and the chat card.
      answerApprovalRow: async ({
        userId,
        approvalId,
        decision,
        digestPrefix,
        telegramChatId,
      }) => {
        const { answerApprovalInProduction } = await import(
          "@/lib/safety/approval-runtime"
        );
        const answered = await answerApprovalInProduction({
          userId,
          approvalId,
          decision,
          via: "telegram",
          expectedDigestPrefix: digestPrefix,
        });
        const { ownerLocale } = await import("@/lib/tasks/results-runtime");
        const copy = getCopy(
          await ownerLocale({
            userId,
            prompt: answered.ok ? (answered.task?.prompt ?? "") : "",
          })
        );
        const text = answered.ok
          ? decision === "approved"
            ? copy.telegramApproved
            : copy.telegramDenied
          : answered.reason === "already_decided"
            ? copy.telegramAlreadyDecided
            : answered.reason === "expired"
              ? copy.telegramApprovalExpired
              : null;
        if (text) {
          await sendTelegramText({ chatId: telegramChatId, text }).catch(
            () => null
          );
        }
        return answered.ok
          ? { ok: true, taskId: answered.task?.id ?? null }
          : { ok: false, reason: answered.reason };
      },
      taskApprovalId: async ({ task }) => {
        const { taskApprovalIdInProduction } = await import(
          "@/lib/safety/approval-runtime"
        );
        return await taskApprovalIdInProduction(task);
      },
      // Owner text: a normal assistant turn, after the 200 is sent.
      startConversation: ({ owner, telegramChatId, text, updateId }) => {
        after(async () => {
          const [{ runTelegramConversationTurn }, runtime] = await Promise.all([
            import("@/lib/telegram/conversation"),
            import("@/lib/telegram/conversation-runtime"),
          ]);
          await runTelegramConversationTurn(
            { userId: owner.id, telegramChatId, text, updateId },
            runtime.createProductionTelegramConversationDeps()
          ).catch((err) =>
            console.error("[telegram] turn crashed", {
              error: err instanceof Error ? err.name : "unknown",
            })
          );
        });
      },
    });

    return Response.json(result.body, { status: result.httpStatus });
  })();
}
