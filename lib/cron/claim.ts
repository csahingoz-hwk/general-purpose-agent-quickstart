import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { computeNextRunAt } from "@/lib/cron/cron-utils";
import {
  ACTIVE_CHAT_SKIP_WINDOW_MS,
  type CheckInStateStore,
  computeBackedOffNextRunAt,
  computeSilentBackoffMultiplier,
  isSilentCheckInOutput,
} from "@/lib/cron/smart-checkin";
import type { DurableTaskStore } from "@/lib/tasks/runner";
import { resolveTaskRuntime } from "@/lib/tasks/runtime";

/**
 * Claim due routines and enqueue one `BackgroundTask` per due run (D3).
 * Moved here from lib/worker/queue-worker.ts so the minute tick
 * (/api/cron/tick, Cloud Scheduler) and the Mac backup ticker share one
 * implementation. This only claims and enqueues; it never runs the model.
 *
 * Idempotent per run: the CronJob row is locked (`FOR UPDATE SKIP LOCKED`)
 * and its `nextRunAt` is advanced in the same transaction as the task insert,
 * so two overlapping ticks cannot enqueue the same run twice.
 */

export type ClaimableRoutine = {
  id: string;
  userId: string;
  cronExpression: string;
  timezone: string;
  prompt: string;
  enabled: boolean;
  nextRunAt: Date;
  lastOutput: string | null;
  lastError: string | null;
  lastRunTaskId?: string | null;
  /** Phase 3 (A3.2): the routine's model and effort, used by each run. */
  modelId?: string | null;
  effort?: string | null;
};

export type ClaimedRun = { taskId: string; scheduleId: string; userId: string };

export const ROUTINE_ENQUEUED_STEP = "Scheduled routine enqueued by the tick";

/**
 * In-memory claimer (tests, local acceptance). Same rules as Postgres plus the
 * quiet check-in rules from smart-checkin.ts when a check-in store is given.
 */
export async function claimDueRoutinesInMemory(opts: {
  routines: ClaimableRoutine[];
  store: DurableTaskStore;
  now: Date;
  maxBatch: number;
  checkInStore?: CheckInStateStore;
}): Promise<ClaimedRun[]> {
  const { routines, store, now, checkInStore } = opts;
  const claimed: ClaimedRun[] = [];
  const due = routines
    .filter((r) => r.enabled && r.nextRunAt.getTime() <= now.getTime())
    .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime());
  for (const r of due) {
    if (claimed.length >= opts.maxBatch) {
      break;
    }
    let next: Date;
    try {
      next = computeNextRunAt(r.cronExpression, r.timezone, now);
    } catch (err) {
      r.enabled = false;
      r.lastError =
        err instanceof Error ? err.message : "Invalid cron schedule";
      continue;
    }
    if (checkInStore) {
      const state = await checkInStore.getState(r.id);
      if (
        state?.nextEligibleAt &&
        new Date(state.nextEligibleAt).getTime() > now.getTime()
      ) {
        r.nextRunAt = new Date(state.nextEligibleAt);
        continue;
      }
      const lastChat = await checkInStore.getLastUserChatAt(r.userId);
      if (
        lastChat &&
        now.getTime() >= lastChat.getTime() &&
        now.getTime() - lastChat.getTime() < ACTIVE_CHAT_SKIP_WINDOW_MS
      ) {
        r.nextRunAt = next;
        await checkInStore.saveState({
          scheduleId: r.id,
          userId: r.userId,
          consecutiveSilentRuns: state?.consecutiveSilentRuns ?? 0,
          backoffMultiplier: state?.backoffMultiplier ?? 1,
          lastOutcome: "skipped_active_chat",
          lastCheckedAt: now.toISOString(),
          nextEligibleAt: state?.nextEligibleAt ?? null,
        });
        continue;
      }
    }
    r.nextRunAt = next;
    r.lastError = null;
    const task = await store.enqueueTask({
      userId: r.userId,
      kind: "routine",
      title: r.prompt.slice(0, 120) || "Scheduled routine",
      prompt: r.prompt,
      riskLevel: "low",
      scheduleId: r.id,
      origin: "routine",
      modelId: r.modelId ?? null,
      effort: r.effort ?? null,
      runtime: resolveTaskRuntime({
        kind: "routine",
        prompt: r.prompt,
        modelId: r.modelId,
      }),
    });
    r.lastRunTaskId = task.id;
    claimed.push({ taskId: task.id, scheduleId: r.id, userId: r.userId });
  }
  return claimed;
}

/** Postgres claimer. `sql` is a shared pool; one short transaction per run. */
export async function claimDueRoutinesAndEnqueue(opts: {
  sql: ReturnType<typeof postgres>;
  now: Date;
  maxBatch: number;
}): Promise<ClaimedRun[]> {
  const { sql, now } = opts;
  const claimed: ClaimedRun[] = [];
  for (let i = 0; i < opts.maxBatch; i++) {
    let run: ClaimedRun | null | "skip" = null;
    try {
      run = await sql.begin(async (tx) => {
        const txSql = tx as unknown as typeof sql;
        const [due] = await txSql`
          SELECT c."id", c."userId", c."cronExpression", c."timezone", c."prompt",
                 c."modelId", c."effort", s."nextEligibleAt"
          FROM "CronJob" c
          LEFT JOIN "RoutineCheckInState" s ON s."scheduleId" = c."id"
          WHERE c."enabled" = true AND c."nextRunAt" <= ${now.toISOString()}::timestamptz
          ORDER BY c."nextRunAt" ASC
          LIMIT 1
          FOR UPDATE OF c SKIP LOCKED
        `;
        if (!due) {
          return null;
        }
        const nowIso = now.toISOString();
        let nextRun: Date;
        try {
          nextRun = computeNextRunAt(
            String(due.cronExpression),
            String(due.timezone || "UTC"),
            now
          );
        } catch (cronErr) {
          const message =
            cronErr instanceof Error
              ? cronErr.message
              : "Invalid cron expression";
          await txSql`
            UPDATE "CronJob"
            SET "enabled" = false, "lastError" = ${message}
            WHERE "id" = ${String(due.id)}::uuid
          `;
          return "skip" as const;
        }
        // Quiet check-in back-off (smart-checkin.ts): not eligible yet.
        if (
          due.nextEligibleAt &&
          new Date(due.nextEligibleAt).getTime() > now.getTime()
        ) {
          await txSql`
            UPDATE "CronJob"
            SET "nextRunAt" = ${new Date(due.nextEligibleAt).toISOString()}::timestamptz
            WHERE "id" = ${String(due.id)}::uuid
          `;
          return "skip" as const;
        }
        const taskId = randomUUID();
        const prompt = String(due.prompt);
        const title = prompt.slice(0, 120) || "Scheduled routine";
        const modelId = due.modelId ? String(due.modelId) : null;
        const effort = due.effort ? String(due.effort) : null;
        const runtime = resolveTaskRuntime({
          kind: "routine",
          prompt,
          modelId,
        });
        const steps = [
          { step: 1, message: ROUTINE_ENQUEUED_STEP, timestamp: nowIso },
        ];
        await txSql`
          INSERT INTO "BackgroundTask" (
            "id", "userId", "kind", "title", "prompt", "status", "riskLevel", "scheduleId", "steps", "origin", "runtime", "modelId", "effort"
          ) VALUES (
            ${taskId}::uuid, ${String(due.userId)}::uuid, 'routine', ${title}, ${prompt},
            'queued', 'low', ${String(due.id)}::uuid, ${sql.json(steps)}, 'routine', ${runtime}, ${modelId}, ${effort}
          )
        `;
        await txSql`
          UPDATE "CronJob"
          SET "nextRunAt" = ${nextRun.toISOString()}::timestamptz,
              "lastRunAt" = ${nowIso}::timestamptz,
              "lastError" = NULL,
              "lastRunTaskId" = ${taskId}::uuid
          WHERE "id" = ${String(due.id)}::uuid
        `;
        return {
          taskId,
          scheduleId: String(due.id),
          userId: String(due.userId),
        };
      });
    } catch (err) {
      if (
        typeof err === "object" &&
        err !== null &&
        (err as { code?: string }).code === "42P01"
      ) {
        return claimed;
      }
      throw err;
    }
    if (run === null) {
      break;
    }
    if (run !== "skip") {
      claimed.push(run);
    }
  }
  return claimed;
}

/**
 * After a routine's task finishes: store the result on the CronJob and apply
 * the quiet check-in back-off (a "nothing to report" result pushes the next
 * run further out; a real result resets it).
 */
export async function recordRoutineOutcome(opts: {
  sql: ReturnType<typeof postgres>;
  checkInStore?: CheckInStateStore;
  scheduleId: string;
  status: "succeeded" | "failed" | "cancelled";
  output: string | null;
  error: string | null;
  now?: Date;
}): Promise<void> {
  const now = opts.now ?? new Date();
  const silent =
    opts.status === "succeeded" && isSilentCheckInOutput(opts.output);
  const [job] = await opts.sql`
    UPDATE "CronJob"
    SET "lastOutput" = ${silent ? null : (opts.output ?? null)},
        "lastError" = ${opts.error ?? null}
    WHERE "id" = ${opts.scheduleId}::uuid
    RETURNING "id", "userId", "cronExpression", "timezone"
  `;
  if (!job || !opts.checkInStore || opts.status !== "succeeded") {
    return;
  }
  const prev = await opts.checkInStore.getState(opts.scheduleId);
  if (silent) {
    const nextSilent = (prev?.consecutiveSilentRuns ?? 0) + 1;
    const mult = computeSilentBackoffMultiplier(nextSilent);
    const backedOff = computeBackedOffNextRunAt({
      cronExpression: String(job.cronExpression),
      timezone: String(job.timezone || "UTC"),
      from: now,
      multiplier: mult,
    });
    await opts.checkInStore.saveState({
      scheduleId: opts.scheduleId,
      userId: String(job.userId),
      consecutiveSilentRuns: nextSilent,
      backoffMultiplier: mult,
      lastOutcome: "silent",
      lastCheckedAt: now.toISOString(),
      nextEligibleAt: mult > 1 ? backedOff.toISOString() : null,
    });
    return;
  }
  await opts.checkInStore.saveState({
    scheduleId: opts.scheduleId,
    userId: String(job.userId),
    consecutiveSilentRuns: 0,
    backoffMultiplier: 1,
    lastOutcome: "delivered",
    lastCheckedAt: now.toISOString(),
    nextEligibleAt: null,
  });
}
