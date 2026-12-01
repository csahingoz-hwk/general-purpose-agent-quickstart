import { auth } from "@/app/(auth)/auth";
import { isOwnerSession } from "@/lib/auth/require-owner";
import { getTelegramLinkStatus } from "@/lib/db/queries";

export async function GET() {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { telegramChatId } = await getTelegramLinkStatus({
    userId: session.user.id,
  });

  return Response.json({
    linked: telegramChatId !== null,
    telegramChatId,
  });
}
