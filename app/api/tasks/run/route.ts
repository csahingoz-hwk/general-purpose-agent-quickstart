import { z } from "zod";
import { runTaskNow } from "@/lib/tasks/executor-runtime";
import { authorizeInternalCall } from "@/lib/tasks/internal-auth";

/**
 * Runs (or continues) one slice of one background task. Called by Cloud
 * Tasks with a Google OIDC token, or with `CRON_SECRET` (backup ticker,
 * manual ops). Holds the request open while the slice runs: on Cloud Run
 * the request timeout (up to 3,600 s; 1,800 s per Cloud Tasks attempt) is
 * the slice's budget of wall time, and the executor hands over before it.
 *
 * Safe to call twice for the same task: the lease lets one slice run.
 */

// Vercel Hobby ceiling while the app is still deployed there; Cloud Run
// ignores this and uses its own request timeout (set in ops/cloudrun).
export const maxDuration = 300;

const bodySchema = z.object({ taskId: z.string().uuid() });

export async function POST(request: Request) {
  const startedAt = Date.now();
  const auth = await authorizeInternalCall(request);
  if (!auth.ok) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const viaCloudTasks = Boolean(request.headers.get("x-cloudtasks-queuename"));
  try {
    const result = await runTaskNow(body.taskId, { viaCloudTasks, startedAt });
    // 2xx for every handled outcome so Cloud Tasks does not retry a slice
    // that already recorded its own continuation or final state.
    return Response.json({
      outcome: result.outcome,
      status: result.task?.status ?? null,
      modelCalls: result.modelCalls,
      toolSteps: result.toolSteps,
    });
  } catch (err) {
    console.error("[tasks] run failed", {
      taskId: body.taskId,
      error: err instanceof Error ? err.name : "unknown",
    });
    // 5xx: Cloud Tasks retries; the lease and journal make that safe.
    return Response.json({ error: "Task run failed" }, { status: 503 });
  }
}
