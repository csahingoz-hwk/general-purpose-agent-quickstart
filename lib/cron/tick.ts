import type { DispatchResult } from "@/lib/tasks/dispatch";
import type { BackgroundTaskRecord } from "@/lib/tasks/runner";
import type { ClaimedRun } from "./claim";

/**
 * The minute tick (D3): claim, poll, sleep idle, dispatch — then return.
 * It never runs the model. Each phase is isolated (one failing does not stop
 * the others) and time-boxed so the request finishes in seconds.
 *
 * Idempotent: claiming advances `nextRunAt` inside the claim transaction,
 * event polling dedupes on external event ids, and dispatch is keyed by
 * (task id, attempt) so repeated ticks don't pile up runs.
 */
export type TickDeps = {
  claimRoutines: (now: Date) => Promise<ClaimedRun[]>;
  listTriggerOwners: () => Promise<string[]>;
  pollEvents: (userId: string) => Promise<{ enqueuedTasks: unknown[] }>;
  sleepIdleSessions: (now: Date) => Promise<number>;
  listRunnable: (now: Date) => Promise<BackgroundTaskRecord[]>;
  dispatch: (task: BackgroundTaskRecord) => Promise<DispatchResult>;
  /**
   * Phase 4: pending approvals past their 30-minute window → `expired`; the
   * waiting task gets a note and continues without the action. Idempotent.
   */
  expireApprovals?: (
    now: Date
  ) => Promise<{ expired: number; tasksNoted: number }>;
  now?: () => Date;
  phaseTimeoutMs?: number;
};

export type TickSummary = {
  claimedRoutines: number;
  eventTasks: number;
  sleptSessions: number;
  dispatched: number;
  leftForTick: number;
  expiredApprovals: number;
  errors: string[];
  durationMs: number;
};

async function timeboxed<T>(
  label: string,
  ms: number,
  fn: () => Promise<T>,
  errors: string[]
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
  } catch (err) {
    errors.push(
      `${label}:${err instanceof Error && err.message === "timeout" ? "timeout" : "error"}`
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runTick(deps: TickDeps): Promise<TickSummary> {
  const started = Date.now();
  const now = (deps.now ?? (() => new Date()))();
  const ms = deps.phaseTimeoutMs ?? 8000;
  const errors: string[] = [];

  const claimed =
    (await timeboxed("claim", ms, () => deps.claimRoutines(now), errors)) ?? [];

  let eventTasks = 0;
  const owners =
    (await timeboxed("owners", ms, () => deps.listTriggerOwners(), errors)) ??
    [];
  for (const userId of owners) {
    const polled = await timeboxed(
      "poll",
      ms,
      () => deps.pollEvents(userId),
      errors
    );
    eventTasks += polled?.enqueuedTasks.length ?? 0;
  }

  // Expire before dispatch, so a task noted here is dispatched this tick.
  const expireApprovals = deps.expireApprovals;
  const expiry = expireApprovals
    ? await timeboxed(
        "expire_approvals",
        ms,
        () => expireApprovals(now),
        errors
      )
    : null;

  const slept =
    (await timeboxed(
      "sleep_idle",
      ms,
      () => deps.sleepIdleSessions(now),
      errors
    )) ?? 0;

  let dispatched = 0;
  let leftForTick = 0;
  const runnable =
    (await timeboxed("runnable", ms, () => deps.listRunnable(now), errors)) ??
    [];
  for (const task of runnable) {
    const result = await timeboxed(
      "dispatch",
      ms,
      () => deps.dispatch(task),
      errors
    );
    if (result?.mode === "none") {
      leftForTick += 1;
    } else if (result) {
      dispatched += 1;
    }
  }

  return {
    claimedRoutines: claimed.length,
    eventTasks,
    sleptSessions: slept,
    dispatched,
    leftForTick,
    expiredApprovals: expiry?.expired ?? 0,
    errors,
    durationMs: Date.now() - started,
  };
}
