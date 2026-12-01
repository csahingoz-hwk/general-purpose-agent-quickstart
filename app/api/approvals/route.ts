import { requireOwnerSession } from "@/lib/auth/require-owner";
import { resolveApprovalStore } from "@/lib/safety/approvals";

/**
 * Approvals inbox (owner only): pending rows from every surface, and the
 * decided history as the audit trail. `?count=1` returns only the badge
 * number; `?origin=chat&originId=<chatId>` narrows to one chat's cards.
 * Previews never contain secret values (lib/safety/pipeline.ts masks them).
 */
export async function GET(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  const url = new URL(request.url);
  const store = resolveApprovalStore();
  const noStore = { "Cache-Control": "no-store" };
  try {
    if (url.searchParams.get("count") === "1") {
      const pendingCount = await store.countPending(owner.userId);
      return Response.json({ pendingCount }, { headers: noStore });
    }
    const originId = url.searchParams.get("originId");
    const [pendingAll, decidedAll] = await Promise.all([
      store.list({ userId: owner.userId, view: "pending", limit: 100 }),
      store.list({ userId: owner.userId, view: "decided", limit: 50 }),
    ]);
    const byOrigin = <T extends { originId: string }>(rows: T[]) =>
      originId ? rows.filter((r) => r.originId === originId) : rows;
    const now = Date.now();
    const pending = byOrigin(pendingAll).filter(
      (r) => !r.expiresAt || new Date(r.expiresAt).getTime() > now
    );
    return Response.json(
      {
        status: "ready",
        pending,
        decided: byOrigin(decidedAll),
        pendingCount: pending.length,
      },
      { headers: noStore }
    );
  } catch {
    return Response.json(
      { status: "unavailable", pending: [], decided: [], pendingCount: 0 },
      { headers: noStore }
    );
  }
}
