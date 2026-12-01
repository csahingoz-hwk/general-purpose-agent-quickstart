import postgres from "postgres";
import {
  type CloudComputerLifecycleStore,
  resolveCloudLifecycleStore,
} from "@/lib/cloud-computer/lifecycle";
import {
  type ClaimableRoutine,
  claimDueRoutinesAndEnqueue,
  claimDueRoutinesInMemory,
} from "@/lib/cron/claim";
import type { CheckInStateStore } from "@/lib/cron/smart-checkin";
import {
  type BackgroundTaskRecord,
  createInMemoryTaskStore,
} from "@/lib/tasks/runner";
import type { WorkerHealthSnapshot } from "./health-server";
import type { RotatingFileLogger } from "./log-rotator";

/**
 * Mac mini launchd worker — Phase 2: BACKUP TICKER ONLY (D3).
 *
 * It used to claim queued tasks and mark them `succeeded` with a canned
 * sentence (and "deferred to Cloud Run" for heavy ones) without running
 * anything. Tasks are now run only by the durable executor on Cloud Run
 * (lib/tasks/executor.ts), protected by leases. This worker keeps the two
 * jobs a backup ticker needs: claim due routines (same code as
 * /api/cron/tick, lib/cron/claim.ts) and the cloud computer's idle
 * bookkeeping. It never touches task status.
 */

export const DEFAULT_TARGET_RSS_CAP_MB = 40;
export const DEFAULT_HEAP_CAP_MB = 24;
const BYTES_PER_MB = 1024 * 1024;

export type DueCronRoutine = {
  id: string;
  userId: string;
  cronExpression: string;
  timezone: string;
  prompt: string;
  nextRunAt: Date;
};

export interface WorkerQueueAdapter {
  claimDueRoutinesAndEnqueue: (opts: {
    now: Date;
    maxBatch: number;
  }) => Promise<number>;
  close: () => Promise<void>;
}

export type MemorySample = {
  rss: number;
  heapUsed: number;
  external: number;
};

export function evaluateMemoryBudget(opts: {
  sample: MemorySample;
  baselineRssBytes?: number;
  rssCapMb?: number;
  heapCapMb?: number;
}): {
  recycleNeeded: boolean;
  reason: string | null;
  rssMb: number;
  heapUsedMb: number;
} {
  const rssCapMb = opts.rssCapMb ?? DEFAULT_TARGET_RSS_CAP_MB;
  const heapCapMb = opts.heapCapMb ?? DEFAULT_HEAP_CAP_MB;
  const rssMb = Math.round((opts.sample.rss / BYTES_PER_MB) * 10) / 10;
  const privateHeapBytes = opts.sample.heapUsed + opts.sample.external;
  const heapUsedMb = Math.round((privateHeapBytes / BYTES_PER_MB) * 10) / 10;

  if (privateHeapBytes > heapCapMb * BYTES_PER_MB) {
    return {
      recycleNeeded: true,
      reason: `Private V8 heap (${heapUsedMb} MB) exceeded ${heapCapMb} MB cap`,
      rssMb,
      heapUsedMb,
    };
  }

  // When baselineRssBytes is provided (e.g. macOS arm64 shared dylib pages),
  // enforce both hard ceiling (max(rssCapMb, baselineMb + 16)) and explicit rssCapMb when baseline is 0.
  const effectiveRssCapBytes =
    opts.baselineRssBytes && opts.baselineRssBytes > rssCapMb * BYTES_PER_MB
      ? opts.baselineRssBytes + 16 * BYTES_PER_MB
      : rssCapMb * BYTES_PER_MB;

  if (opts.sample.rss > effectiveRssCapBytes) {
    const capMb = Math.round((effectiveRssCapBytes / BYTES_PER_MB) * 10) / 10;
    return {
      recycleNeeded: true,
      reason: `Process RSS (${rssMb} MB) exceeded ${capMb} MB cap; exiting cleanly for launchd restart`,
      rssMb,
      heapUsedMb,
    };
  }

  return {
    recycleNeeded: false,
    reason: null,
    rssMb,
    heapUsedMb,
  };
}

export function createInMemoryWorkerAdapter(seed?: {
  routines?: Array<{
    id: string;
    userId: string;
    cronExpression: string;
    timezone: string;
    prompt: string;
    enabled?: boolean;
    nextRunAt: Date;
  }>;
  checkInStore?: CheckInStateStore;
}): WorkerQueueAdapter & {
  getTasks: () => Promise<BackgroundTaskRecord[]>;
  getRoutines: () => ClaimableRoutine[];
} {
  const routines: ClaimableRoutine[] = (seed?.routines ?? []).map((r) => ({
    ...r,
    enabled: r.enabled ?? true,
    lastOutput: null,
    lastError: null,
  }));
  const store = createInMemoryTaskStore();
  const userIds = () => [...new Set(routines.map((r) => r.userId))];

  return {
    async claimDueRoutinesAndEnqueue({ now, maxBatch }) {
      const claimed = await claimDueRoutinesInMemory({
        routines,
        store,
        now,
        maxBatch,
        checkInStore: seed?.checkInStore,
      });
      return claimed.length;
    },
    close() {
      return Promise.resolve();
    },
    async getTasks() {
      const all = await Promise.all(
        userIds().map((userId) => store.listTasks({ userId, limit: 100 }))
      );
      return all.flat();
    },
    getRoutines: () => routines.map((r) => ({ ...r })),
  };
}

export function createPostgresWorkerAdapter(
  connectionString: string
): WorkerQueueAdapter {
  // Single connection (`max: 1`) with short idle timeout keeps RSS minimal (~40 MB cap).
  const sql = postgres(connectionString, {
    max: 1,
    prepare: false,
    idle_timeout: 0,
    connect_timeout: 10,
  });

  return {
    async claimDueRoutinesAndEnqueue({ now, maxBatch }) {
      const claimed = await claimDueRoutinesAndEnqueue({ sql, now, maxBatch });
      return claimed.length;
    },
    async close() {
      await sql.end({ timeout: 2 });
    },
  };
}

export class QueueWorkerEngine {
  private readonly adapter: WorkerQueueAdapter;
  private readonly cloudLifecycle?: CloudComputerLifecycleStore;
  private readonly logger?: RotatingFileLogger;
  private readonly rssCapMb: number;
  private readonly heapCapMb: number;
  private readonly baselineRssBytes: number;
  private readonly readMemory: () => MemorySample;
  private readonly startedAtMs: number;

  private lastPollAt: Date | null = null;
  private routinesEnqueued = 0;
  private readonly tasksSucceeded = 0;
  private readonly tasksPausedForApproval = 0;
  private readonly tasksOffloadedToCloudRun = 0;
  private readonly tasksFailed = 0;
  private recycleNeeded = false;
  private recycleReason: string | null = null;

  constructor(opts: {
    adapter: WorkerQueueAdapter;
    cloudLifecycle?: CloudComputerLifecycleStore;
    logger?: RotatingFileLogger;
    rssCapMb?: number;
    heapCapMb?: number;
    baselineRssBytes?: number;
    readMemory?: () => MemorySample;
  }) {
    this.adapter = opts.adapter;
    this.cloudLifecycle = opts.cloudLifecycle;
    this.logger = opts.logger;
    this.rssCapMb = opts.rssCapMb ?? DEFAULT_TARGET_RSS_CAP_MB;
    this.heapCapMb = opts.heapCapMb ?? DEFAULT_HEAP_CAP_MB;
    this.readMemory =
      opts.readMemory ??
      (() => {
        const m = process.memoryUsage();
        return { rss: m.rss, heapUsed: m.heapUsed, external: m.external };
      });
    this.baselineRssBytes = opts.baselineRssBytes ?? 0;
    this.startedAtMs = Date.now();
  }

  async runPollTick(now: Date = new Date()): Promise<{
    enqueuedRoutines: number;
    /** Always null since Phase 2: tasks run only in the durable executor. */
    processedTask: BackgroundTaskRecord | null;
    recycleNeeded: boolean;
  }> {
    this.lastPollAt = now;

    if (this.cloudLifecycle || process.env.POSTGRES_URL?.trim()) {
      await resolveCloudLifecycleStore(this.cloudLifecycle)
        .sleepIdleSessions({ now })
        .catch(() => null);
    }

    const enqueuedRoutines = await this.adapter.claimDueRoutinesAndEnqueue({
      now,
      maxBatch: 5,
    });
    this.routinesEnqueued += enqueuedRoutines;

    if (enqueuedRoutines > 0) {
      this.logger?.log("info", "worker.routines_enqueued", {
        count: enqueuedRoutines,
      });
    }
    const processedTask: BackgroundTaskRecord | null = null;

    const mem = evaluateMemoryBudget({
      sample: this.readMemory(),
      baselineRssBytes: this.baselineRssBytes,
      rssCapMb: this.rssCapMb,
      heapCapMb: this.heapCapMb,
    });

    if (mem.recycleNeeded) {
      this.recycleNeeded = true;
      this.recycleReason = mem.reason;
      this.logger?.log("warn", "worker.memory_cap_recycle", {
        rssMb: mem.rssMb,
        heapUsedMb: mem.heapUsedMb,
        reason: mem.reason,
      });
    }

    return {
      enqueuedRoutines,
      processedTask,
      recycleNeeded: this.recycleNeeded,
    };
  }

  getHealthSnapshot(nowMs: number = Date.now()): WorkerHealthSnapshot {
    const sample = this.readMemory();
    const mem = evaluateMemoryBudget({
      sample,
      baselineRssBytes: this.baselineRssBytes,
      rssCapMb: this.rssCapMb,
      heapCapMb: this.heapCapMb,
    });
    const recycle = this.recycleNeeded || mem.recycleNeeded;
    const reason = this.recycleReason ?? mem.reason;

    return {
      status: recycle ? "recycling" : "ok",
      pid: process.pid,
      uptimeSec: Math.floor((nowMs - this.startedAtMs) / 1000),
      rssBytes: sample.rss,
      rssMb: mem.rssMb,
      heapUsedMb: mem.heapUsedMb,
      heapCapMb: this.heapCapMb,
      rssCapMb: this.rssCapMb,
      lastPollAt: this.lastPollAt ? this.lastPollAt.toISOString() : null,
      pollAgeMs: this.lastPollAt
        ? Math.max(0, nowMs - this.lastPollAt.getTime())
        : null,
      routinesEnqueued: this.routinesEnqueued,
      tasksSucceeded: this.tasksSucceeded,
      tasksPausedForApproval: this.tasksPausedForApproval,
      tasksOffloadedToCloudRun: this.tasksOffloadedToCloudRun,
      tasksFailed: this.tasksFailed,
      recycleNeeded: recycle,
      recycleReason: reason,
    };
  }

  async shutdown(): Promise<void> {
    await this.adapter.close();
  }
}
