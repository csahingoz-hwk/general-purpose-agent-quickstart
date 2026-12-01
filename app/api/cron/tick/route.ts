import { resolveCloudLifecycleStore } from "@/lib/cloud-computer/lifecycle";
import { claimDueRoutinesAndEnqueue } from "@/lib/cron/claim";
import { isRoutinesEnabled } from "@/lib/cron/routine-presets";
import { runTick } from "@/lib/cron/tick";
import { ensureParitySchema } from "@/lib/db/ensure-parity-schema";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";
import { pollEventTriggeredRoutinesForUser } from "@/lib/routines/event-routines";
import { dispatchTaskRun, tickNonce } from "@/lib/tasks/dispatch";
import { authorizeInternalCall } from "@/lib/tasks/internal-auth";
import { createPostgresTaskStore } from "@/lib/tasks/runner";

/**
 * Minute tick (D3). Primary caller: Cloud Scheduler (OIDC or CRON_SECRET);
 * backup: the Mac mini launchd job. Short and idempotent: claim due
 * routines, poll event triggers, sleep idle cloud-computer sessions,
 * dispatch runnable task slices. Never runs the model.
 */
export const maxDuration = 60;

async function handle(request: Request) {
  const auth = await authorizeInternalCall(request);
  if (!auth.ok) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isRoutinesEnabled()) {
    return Response.json(
      {
        enabled: false,
        message: "Routines are switched off (ROUTINES_ENABLED)",
      },
      { status: 503 }
    );
  }
  if (!process.env.POSTGRES_URL?.trim()) {
    return Response.json({ error: "Database not configured" }, { status: 503 });
  }
  const sql = getSharedPostgresClient();
  await ensureParitySchema(sql);
  const store = createPostgresTaskStore();

  const summary = await runTick({
    claimRoutines: (now) =>
      claimDueRoutinesAndEnqueue({ sql, now, maxBatch: 10 }),
    listTriggerOwners: async () => {
      const rows = await sql`
        SELECT DISTINCT "userId" FROM "RoutineTrigger" WHERE "enabled" = true
      `;
      return rows.map((r) => String(r.userId));
    },
    pollEvents: (userId) => pollEventTriggeredRoutinesForUser({ userId }),
    expireApprovals: async (now) => {
      const { expireApprovalsInProduction } = await import(
        "@/lib/safety/approval-runtime"
      );
      return await expireApprovalsInProduction(now);
    },
    sleepIdleSessions: async (now) =>
      (await resolveCloudLifecycleStore().sleepIdleSessions({ now }))
        .sleptCount,
    listRunnable: (now) => store.listRunnable({ now, limit: 25 }),
    // Tick never runs a slice in-process; without Cloud Tasks it reports
    // `leftForTick` and /api/tasks/run must be called by another driver.
    dispatch: (task) =>
      dispatchTaskRun({
        taskId: task.id,
        attempt: task.attempts,
        nonce: tickNonce(Date.now()),
      }),
  });

  console.info("[cron] tick", {
    via: auth.via,
    source: process.env.CRON_TICK_SOURCE ?? null,
    ...summary,
  });
  return Response.json(summary);
}

export function GET(request: Request) {
  return handle(request);
}

export function POST(request: Request) {
  return handle(request);
}
