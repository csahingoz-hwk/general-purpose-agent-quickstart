import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { ensureParitySchema } from "@/lib/db/ensure-parity-schema";

export type BackgroundTaskStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled";

export type BackgroundTaskKind =
  | "routine"
  | "research"
  | "executor"
  | "draft_review"
  | "browser_agent"
  | "coding_worktree"
  | "media_gen"
  | "meeting_copilot";

export type TaskStepLog = {
  step: number;
  message: string;
  timestamp: string;
};

export type TaskRuntime = "cloud" | "mac" | "cloud-computer" | "cloud-browser";
export type TaskOrigin = "chat" | "routine" | "telegram" | "webhook" | "voice";

export type BackgroundTaskRecord = {
  id: string;
  userId: string;
  kind: BackgroundTaskKind;
  title: string;
  prompt: string;
  status: BackgroundTaskStatus;
  riskLevel: "low" | "medium" | "high" | "critical";
  scheduleId: string | null;
  steps: TaskStepLog[];
  output: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Phase 2 durable-executor columns (null/defaults on legacy rows). */
  chatId: string | null;
  parentTaskId: string | null;
  modelId: string | null;
  /** Phase 3: thinking effort for this task (null = the model's default). */
  effort: string | null;
  runtime: TaskRuntime;
  origin: TaskOrigin;
  checkpoint: unknown | null;
  leaseUntil: string | null;
  leaseOwner: string | null;
  attempts: number;
};

export type EnqueueTaskInput = {
  userId: string;
  kind?: BackgroundTaskKind;
  title: string;
  prompt: string;
  riskLevel?: "low" | "medium" | "high" | "critical";
  scheduleId?: string | null;
  chatId?: string | null;
  parentTaskId?: string | null;
  modelId?: string | null;
  effort?: string | null;
  runtime?: TaskRuntime;
  origin?: TaskOrigin;
};

export interface BackgroundTaskStore {
  enqueueTask: (input: EnqueueTaskInput) => Promise<BackgroundTaskRecord>;
  listTasks: (opts: {
    userId: string;
    status?: BackgroundTaskStatus;
    limit?: number;
  }) => Promise<BackgroundTaskRecord[]>;
  getTask: (opts: {
    userId: string;
    id: string;
  }) => Promise<BackgroundTaskRecord | null>;
  transitionTask: (opts: {
    userId: string;
    id: string;
    status: BackgroundTaskStatus;
    stepMessage?: string;
    output?: string | null;
    error?: string | null;
  }) => Promise<BackgroundTaskRecord | null>;
  cancelTask: (opts: {
    userId: string;
    id: string;
  }) => Promise<BackgroundTaskRecord | null>;
}

/**
 * Server-side operations used by the durable executor (lib/tasks/executor.ts)
 * and the tick (lib/cron/claim.ts). Every write that the executor makes is
 * guarded by its lease: a slice that lost its lease (or whose task was
 * cancelled) can no longer change the row.
 */
export interface DurableTaskStore extends BackgroundTaskStore {
  /** Owner-agnostic read for the executor (the task row carries its owner). */
  getTaskById: (id: string) => Promise<BackgroundTaskRecord | null>;
  /**
   * Atomically take the lease if the task is runnable (queued, or running
   * with no live lease). Marks it running and bumps `attempts`.
   */
  acquireLease: (opts: {
    id: string;
    owner: string;
    leaseMs: number;
    now?: Date;
  }) => Promise<BackgroundTaskRecord | null>;
  /**
   * Save progress while still holding the lease and still running.
   * Returns null when the lease was lost or the task left `running`
   * (for example: cancelled by the owner).
   */
  saveProgress: (opts: {
    id: string;
    owner: string;
    checkpoint: unknown;
    stepMessage?: string;
    leaseMs: number;
    now?: Date;
  }) => Promise<BackgroundTaskRecord | null>;
  /** Final or paused state, written only by the lease holder. */
  finishLeased: (opts: {
    id: string;
    owner: string;
    status: "succeeded" | "failed" | "awaiting_approval" | "cancelled";
    checkpoint?: unknown;
    stepMessage?: string;
    output?: string | null;
    error?: string | null;
    now?: Date;
  }) => Promise<BackgroundTaskRecord | null>;
  /**
   * Give the lease back without finishing (deadline reached, transient error).
   * `retryAt` keeps others off the task until then (back-off).
   */
  releaseLease: (opts: {
    id: string;
    owner: string;
    checkpoint?: unknown;
    stepMessage?: string;
    retryAt?: Date | null;
    now?: Date;
  }) => Promise<BackgroundTaskRecord | null>;
  /** Approve or deny a paused task: back to `queued` with the decision in the checkpoint. */
  resumeAfterApproval: (opts: {
    userId: string;
    id: string;
    checkpoint: unknown;
    stepMessage: string;
  }) => Promise<BackgroundTaskRecord | null>;
  /**
   * Phase 4 "Edit" on a paused task's approval: replace the checkpoint while
   * the task stays `awaiting_approval` (the edited call needs a new approval).
   */
  updatePausedCheckpoint?: (opts: {
    userId: string;
    id: string;
    checkpoint: unknown;
    stepMessage: string;
  }) => Promise<BackgroundTaskRecord | null>;
  /** Queued tasks and running tasks whose lease expired (crash / redeploy). */
  listRunnable: (opts: {
    now?: Date;
    limit?: number;
  }) => Promise<BackgroundTaskRecord[]>;
  listChildren: (opts: {
    userId: string;
    parentTaskId: string;
  }) => Promise<BackgroundTaskRecord[]>;
}

export class TaskStoreUnavailableError extends Error {}

const RUNNABLE_STATUSES = new Set<BackgroundTaskStatus>(["queued", "running"]);

function leaseIsLive(record: BackgroundTaskRecord, nowMs: number): boolean {
  return Boolean(
    record.leaseUntil && new Date(record.leaseUntil).getTime() > nowMs
  );
}

const TERMINAL_STATUSES = new Set<BackgroundTaskStatus>([
  "succeeded",
  "failed",
  "cancelled",
]);

function cloneTask(record: BackgroundTaskRecord): BackgroundTaskRecord {
  return {
    ...record,
    steps: record.steps.map((s) => ({ ...s })),
    checkpoint:
      record.checkpoint === null || record.checkpoint === undefined
        ? null
        : structuredClone(record.checkpoint),
  };
}

function appendStep(
  steps: TaskStepLog[],
  message: string | undefined,
  timestamp: string
): TaskStepLog[] {
  return message
    ? [...steps, { step: steps.length + 1, message, timestamp }]
    : steps;
}

export function createInMemoryTaskStore(): DurableTaskStore {
  const tasks = new Map<string, BackgroundTaskRecord>();
  let seq = 0;
  const stamp = (now?: Date) =>
    new Date((now ?? new Date()).getTime() + seq++).toISOString();

  const store: DurableTaskStore = {
    enqueueTask({
      userId,
      kind = "executor",
      title,
      prompt,
      riskLevel = "medium",
      scheduleId = null,
      chatId = null,
      parentTaskId = null,
      modelId = null,
      effort = null,
      runtime = "cloud",
      origin = "chat",
    }) {
      const now = stamp();
      const record: BackgroundTaskRecord = {
        id: randomUUID(),
        userId,
        kind,
        title: title.trim(),
        prompt: prompt.trim(),
        status: "queued",
        riskLevel,
        scheduleId,
        steps: [
          {
            step: 1,
            message: "Task queued for execution",
            timestamp: now,
          },
        ],
        output: null,
        error: null,
        createdAt: now,
        startedAt: null,
        finishedAt: null,
        chatId,
        parentTaskId,
        modelId,
        effort,
        runtime,
        origin,
        checkpoint: null,
        leaseUntil: null,
        leaseOwner: null,
        attempts: 0,
      };
      tasks.set(record.id, record);
      return Promise.resolve(cloneTask(record));
    },
    listTasks({ userId, status, limit = 25 }) {
      const items = [...tasks.values()]
        .filter(
          (item) =>
            item.userId === userId && (!status || item.status === status)
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, Math.max(1, limit))
        .map(cloneTask);
      return Promise.resolve(items);
    },
    getTask({ userId, id }) {
      const found = tasks.get(id);
      if (!found || found.userId !== userId) {
        return Promise.resolve(null);
      }
      return Promise.resolve(cloneTask(found));
    },
    transitionTask({ userId, id, status, stepMessage, output, error }) {
      const found = tasks.get(id);
      if (!found || found.userId !== userId) {
        return Promise.resolve(null);
      }
      const now = stamp();
      const updated: BackgroundTaskRecord = {
        ...found,
        status,
        steps: appendStep(found.steps, stepMessage, now),
        output: output !== undefined ? output : found.output,
        error: error !== undefined ? error : found.error,
        startedAt:
          status === "running" && !found.startedAt ? now : found.startedAt,
        finishedAt: TERMINAL_STATUSES.has(status) ? now : found.finishedAt,
        ...(TERMINAL_STATUSES.has(status)
          ? { leaseUntil: null, leaseOwner: null }
          : {}),
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    cancelTask({ userId, id }) {
      const found = tasks.get(id);
      if (!found || found.userId !== userId) {
        return Promise.resolve(null);
      }
      if (TERMINAL_STATUSES.has(found.status)) {
        return Promise.resolve(cloneTask(found));
      }
      const now = stamp();
      const cancelled: BackgroundTaskRecord = {
        ...found,
        status: "cancelled",
        steps: appendStep(found.steps, "Cancelled by owner", now),
        finishedAt: now,
        leaseUntil: null,
        leaseOwner: null,
      };
      tasks.set(id, cancelled);
      return Promise.resolve(cloneTask(cancelled));
    },
    getTaskById(id) {
      const found = tasks.get(id);
      return Promise.resolve(found ? cloneTask(found) : null);
    },
    acquireLease({ id, owner, leaseMs, now = new Date() }) {
      const found = tasks.get(id);
      if (
        !found ||
        !RUNNABLE_STATUSES.has(found.status) ||
        (leaseIsLive(found, now.getTime()) && found.leaseOwner !== owner)
      ) {
        return Promise.resolve(null);
      }
      const nowIso = stamp(now);
      const updated: BackgroundTaskRecord = {
        ...found,
        status: "running",
        startedAt: found.startedAt ?? nowIso,
        leaseOwner: owner,
        leaseUntil: new Date(now.getTime() + leaseMs).toISOString(),
        attempts: found.attempts + 1,
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    saveProgress({ id, owner, checkpoint, stepMessage, leaseMs, now }) {
      const found = tasks.get(id);
      const at = now ?? new Date();
      if (!found || found.status !== "running" || found.leaseOwner !== owner) {
        return Promise.resolve(null);
      }
      const updated: BackgroundTaskRecord = {
        ...found,
        checkpoint: structuredClone(checkpoint),
        steps: appendStep(found.steps, stepMessage, stamp(at)),
        leaseUntil: new Date(at.getTime() + leaseMs).toISOString(),
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    finishLeased({
      id,
      owner,
      status,
      checkpoint,
      stepMessage,
      output,
      error,
      now,
    }) {
      const found = tasks.get(id);
      if (!found || found.status !== "running" || found.leaseOwner !== owner) {
        return Promise.resolve(null);
      }
      const at = stamp(now);
      const updated: BackgroundTaskRecord = {
        ...found,
        status,
        checkpoint:
          checkpoint !== undefined
            ? structuredClone(checkpoint)
            : found.checkpoint,
        steps: appendStep(found.steps, stepMessage, at),
        output: output !== undefined ? output : found.output,
        error: error !== undefined ? error : found.error,
        finishedAt: TERMINAL_STATUSES.has(status) ? at : found.finishedAt,
        leaseOwner: null,
        leaseUntil: null,
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    releaseLease({ id, owner, checkpoint, stepMessage, retryAt, now }) {
      const found = tasks.get(id);
      // Never touch a row the owner cancelled (or that finished) meanwhile.
      if (!found || found.status !== "running" || found.leaseOwner !== owner) {
        return Promise.resolve(null);
      }
      const updated: BackgroundTaskRecord = {
        ...found,
        checkpoint:
          checkpoint !== undefined
            ? structuredClone(checkpoint)
            : found.checkpoint,
        steps: appendStep(found.steps, stepMessage, stamp(now)),
        leaseOwner: retryAt ? "backoff" : null,
        leaseUntil: retryAt ? retryAt.toISOString() : null,
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    updatePausedCheckpoint({ userId, id, checkpoint, stepMessage }) {
      const found = tasks.get(id);
      if (
        !found ||
        found.userId !== userId ||
        found.status !== "awaiting_approval"
      ) {
        return Promise.resolve(null);
      }
      const updated: BackgroundTaskRecord = {
        ...found,
        checkpoint: structuredClone(checkpoint),
        steps: appendStep(found.steps, stepMessage, stamp()),
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    resumeAfterApproval({ userId, id, checkpoint, stepMessage }) {
      const found = tasks.get(id);
      if (
        !found ||
        found.userId !== userId ||
        found.status !== "awaiting_approval"
      ) {
        return Promise.resolve(null);
      }
      const updated: BackgroundTaskRecord = {
        ...found,
        status: "queued",
        checkpoint: structuredClone(checkpoint),
        steps: appendStep(found.steps, stepMessage, stamp()),
        leaseOwner: null,
        leaseUntil: null,
      };
      tasks.set(id, updated);
      return Promise.resolve(cloneTask(updated));
    },
    listRunnable({ now = new Date(), limit = 10 }) {
      const items = [...tasks.values()]
        .filter(
          (t) =>
            RUNNABLE_STATUSES.has(t.status) && !leaseIsLive(t, now.getTime())
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, Math.max(1, limit))
        .map(cloneTask);
      return Promise.resolve(items);
    },
    listChildren({ userId, parentTaskId }) {
      return Promise.resolve(
        [...tasks.values()]
          .filter((t) => t.userId === userId && t.parentTaskId === parentTaskId)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map(cloneTask)
      );
    },
  };
  return store;
}

let pgClient: ReturnType<typeof postgres> | undefined;
function getSql() {
  if (!process.env.POSTGRES_URL) {
    throw new TaskStoreUnavailableError("POSTGRES_URL is not configured");
  }
  pgClient ??= postgres(process.env.POSTGRES_URL, {
    max: 3,
    prepare: false,
    idle_timeout: 0,
  });
  return pgClient;
}

function isMissingTable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "42P01"
  );
}

function isoOrNull(value: unknown): string | null {
  return value ? new Date(value as string).toISOString() : null;
}

function mapRow(row: Record<string, any>): BackgroundTaskRecord {
  return {
    id: String(row.id),
    userId: String(row.userId),
    kind: row.kind as BackgroundTaskKind,
    title: String(row.title),
    prompt: String(row.prompt),
    status: row.status as BackgroundTaskStatus,
    riskLevel: row.riskLevel as "low" | "medium" | "high" | "critical",
    scheduleId: row.scheduleId ? String(row.scheduleId) : null,
    steps: (() => {
      const steps = parseJsonColumn(row.steps);
      return Array.isArray(steps) ? (steps as TaskStepLog[]) : [];
    })(),
    output: row.output ? String(row.output) : null,
    error: row.error ? String(row.error) : null,
    createdAt: new Date(row.createdAt).toISOString(),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
    chatId: row.chatId ? String(row.chatId) : null,
    parentTaskId: row.parentTaskId ? String(row.parentTaskId) : null,
    modelId: row.modelId ? String(row.modelId) : null,
    effort: row.effort ? String(row.effort) : null,
    runtime: (row.runtime as TaskRuntime) ?? "cloud",
    origin: (row.origin as TaskOrigin) ?? "chat",
    checkpoint: parseJsonColumn(row.checkpoint) ?? null,
    leaseUntil: isoOrNull(row.leaseUntil),
    leaseOwner: row.leaseOwner ? String(row.leaseOwner) : null,
    attempts: Number(row.attempts ?? 0),
  };
}

async function readySql() {
  const sql = getSql();
  await ensureParitySchema(sql);
  return sql;
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isMissingTable(error)) {
      throw new TaskStoreUnavailableError("BackgroundTask table missing");
    }
    throw error;
  }
}

/**
 * jsonb values go through `sql.json(...)`: a pre-stringified value cast with
 * `::jsonb` is encoded again by postgres.js and lands as a JSON *string*
 * scalar (rows written that way are still read back below).
 */
type SqlJsonArg = Parameters<ReturnType<typeof postgres>["json"]>[0];
const asJson = (value: unknown) => value as SqlJsonArg;

/** Older rows may hold a JSON string scalar instead of an object/array. */
function parseJsonColumn(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function createPostgresTaskStore(): DurableTaskStore {
  const appendStepSql = (
    sql: ReturnType<typeof postgres>,
    message: string | undefined,
    at: string
  ) =>
    message
      ? sql`(CASE WHEN jsonb_typeof("steps") = 'array' THEN "steps" ELSE '[]'::jsonb END) || jsonb_build_array(${sql.json({ message, timestamp: at })} || jsonb_build_object('step', (CASE WHEN jsonb_typeof("steps") = 'array' THEN jsonb_array_length("steps") ELSE 0 END) + 1))`
      : sql`"steps"`;

  const store: DurableTaskStore = {
    enqueueTask({
      userId,
      kind = "executor",
      title,
      prompt,
      riskLevel = "medium",
      scheduleId = null,
      chatId = null,
      parentTaskId = null,
      modelId = null,
      effort = null,
      runtime = "cloud",
      origin = "chat",
    }) {
      const id = randomUUID();
      const steps: TaskStepLog[] = [
        {
          step: 1,
          message: "Task queued for execution",
          timestamp: new Date().toISOString(),
        },
      ];
      return guard(async () => {
        const sql = await readySql();
        const [row] = await sql`
          INSERT INTO "BackgroundTask" ("id", "userId", "kind", "title", "prompt", "status", "riskLevel", "scheduleId", "steps",
            "chatId", "parentTaskId", "modelId", "effort", "runtime", "origin")
          VALUES (${id}, ${userId}, ${kind}, ${title.trim()}, ${prompt.trim()}, 'queued', ${riskLevel}, ${scheduleId}, ${sql.json(asJson(steps))},
            ${chatId}, ${parentTaskId}, ${modelId}, ${effort}, ${runtime}, ${origin})
          RETURNING *
        `;
        return mapRow(row);
      });
    },
    listTasks({ userId, status, limit = 25 }) {
      return guard(async () => {
        const sql = await readySql();
        const rows = status
          ? await sql`
              SELECT * FROM "BackgroundTask"
              WHERE "userId" = ${userId} AND "status" = ${status}
              ORDER BY "createdAt" DESC
              LIMIT ${Math.max(1, limit)}
            `
          : await sql`
              SELECT * FROM "BackgroundTask"
              WHERE "userId" = ${userId}
              ORDER BY "createdAt" DESC
              LIMIT ${Math.max(1, limit)}
            `;
        return rows.map(mapRow);
      });
    },
    getTask({ userId, id }) {
      return guard(async () => {
        const sql = await readySql();
        const [row] = await sql`
          SELECT * FROM "BackgroundTask"
          WHERE "userId" = ${userId} AND "id" = ${id}
          LIMIT 1
        `;
        return row ? mapRow(row) : null;
      });
    },
    transitionTask({ userId, id, status, stepMessage, output, error }) {
      return guard(async () => {
        const sql = await readySql();
        const now = new Date().toISOString();
        const terminal = TERMINAL_STATUSES.has(status);
        const [updated] = await sql`
          UPDATE "BackgroundTask"
          SET
            "status" = ${status},
            "steps" = ${appendStepSql(sql, stepMessage, now)},
            "output" = ${output === undefined ? sql`"output"` : output},
            "error" = ${error === undefined ? sql`"error"` : error},
            "startedAt" = ${status === "running" ? sql`COALESCE("startedAt", ${now}::timestamptz)` : sql`"startedAt"`},
            "finishedAt" = ${terminal ? sql`${now}::timestamptz` : sql`"finishedAt"`},
            "leaseUntil" = ${terminal ? null : sql`"leaseUntil"`},
            "leaseOwner" = ${terminal ? null : sql`"leaseOwner"`}
          WHERE "id" = ${id} AND "userId" = ${userId}
          RETURNING *
        `;
        return updated ? mapRow(updated) : null;
      });
    },
    cancelTask({ userId, id }) {
      return guard(async () => {
        const sql = await readySql();
        const now = new Date().toISOString();
        const [updated] = await sql`
          UPDATE "BackgroundTask"
          SET
            "status" = 'cancelled',
            "steps" = ${appendStepSql(sql, "Cancelled by owner", now)},
            "finishedAt" = ${now}::timestamptz,
            "leaseUntil" = NULL,
            "leaseOwner" = NULL
          WHERE "id" = ${id} AND "userId" = ${userId}
            AND "status" NOT IN ('succeeded', 'failed', 'cancelled')
          RETURNING *
        `;
        if (updated) {
          return mapRow(updated);
        }
        return await store.getTask({ userId, id });
      });
    },
    getTaskById(id) {
      return guard(async () => {
        const sql = await readySql();
        const [row] = await sql`
          SELECT * FROM "BackgroundTask" WHERE "id" = ${id} LIMIT 1
        `;
        return row ? mapRow(row) : null;
      });
    },
    acquireLease({ id, owner, leaseMs, now = new Date() }) {
      return guard(async () => {
        const sql = await readySql();
        const nowIso = now.toISOString();
        const until = new Date(now.getTime() + leaseMs).toISOString();
        // Single-statement compare-and-set: two slices can never both win.
        const [row] = await sql`
          UPDATE "BackgroundTask"
          SET
            "status" = 'running',
            "startedAt" = COALESCE("startedAt", ${nowIso}::timestamptz),
            "leaseOwner" = ${owner},
            "leaseUntil" = ${until}::timestamptz,
            "attempts" = "attempts" + 1
          WHERE "id" = ${id}
            AND "status" IN ('queued', 'running')
            AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${nowIso}::timestamptz OR "leaseOwner" = ${owner})
          RETURNING *
        `;
        return row ? mapRow(row) : null;
      });
    },
    saveProgress({ id, owner, checkpoint, stepMessage, leaseMs, now }) {
      return guard(async () => {
        const sql = await readySql();
        const at = now ?? new Date();
        const [row] = await sql`
          UPDATE "BackgroundTask"
          SET
            "checkpoint" = ${sql.json(asJson(checkpoint))},
            "steps" = ${appendStepSql(sql, stepMessage, at.toISOString())},
            "leaseUntil" = ${new Date(at.getTime() + leaseMs).toISOString()}::timestamptz
          WHERE "id" = ${id} AND "status" = 'running' AND "leaseOwner" = ${owner}
          RETURNING *
        `;
        return row ? mapRow(row) : null;
      });
    },
    finishLeased({
      id,
      owner,
      status,
      checkpoint,
      stepMessage,
      output,
      error,
      now,
    }) {
      return guard(async () => {
        const sql = await readySql();
        const at = (now ?? new Date()).toISOString();
        const terminal = TERMINAL_STATUSES.has(status);
        const [row] = await sql`
          UPDATE "BackgroundTask"
          SET
            "status" = ${status},
            "checkpoint" = ${checkpoint === undefined ? sql`"checkpoint"` : sql`${sql.json(asJson(checkpoint))}`},
            "steps" = ${appendStepSql(sql, stepMessage, at)},
            "output" = ${output === undefined ? sql`"output"` : output},
            "error" = ${error === undefined ? sql`"error"` : error},
            "finishedAt" = ${terminal ? sql`${at}::timestamptz` : sql`"finishedAt"`},
            "leaseOwner" = NULL,
            "leaseUntil" = NULL
          WHERE "id" = ${id} AND "status" = 'running' AND "leaseOwner" = ${owner}
          RETURNING *
        `;
        return row ? mapRow(row) : null;
      });
    },
    releaseLease({ id, owner, checkpoint, stepMessage, retryAt, now }) {
      return guard(async () => {
        const sql = await readySql();
        const at = (now ?? new Date()).toISOString();
        const [row] = await sql`
          UPDATE "BackgroundTask"
          SET
            "checkpoint" = ${checkpoint === undefined ? sql`"checkpoint"` : sql`${sql.json(asJson(checkpoint))}`},
            "steps" = ${appendStepSql(sql, stepMessage, at)},
            "leaseOwner" = ${retryAt ? "backoff" : null},
            "leaseUntil" = ${retryAt ? retryAt.toISOString() : null}
          WHERE "id" = ${id} AND "status" = 'running' AND "leaseOwner" = ${owner}
          RETURNING *
        `;
        return row ? mapRow(row) : null;
      });
    },
    updatePausedCheckpoint({ userId, id, checkpoint, stepMessage }) {
      return guard(async () => {
        const sql = await readySql();
        const at = new Date().toISOString();
        const [row] = await sql`
          UPDATE "BackgroundTask"
          SET
            "checkpoint" = ${sql.json(asJson(checkpoint))},
            "steps" = ${appendStepSql(sql, stepMessage, at)}
          WHERE "id" = ${id} AND "userId" = ${userId} AND "status" = 'awaiting_approval'
          RETURNING *
        `;
        return row ? mapRow(row) : null;
      });
    },
    resumeAfterApproval({ userId, id, checkpoint, stepMessage }) {
      return guard(async () => {
        const sql = await readySql();
        const at = new Date().toISOString();
        const [row] = await sql`
          UPDATE "BackgroundTask"
          SET
            "status" = 'queued',
            "checkpoint" = ${sql.json(asJson(checkpoint))},
            "steps" = ${appendStepSql(sql, stepMessage, at)},
            "leaseOwner" = NULL,
            "leaseUntil" = NULL
          WHERE "id" = ${id} AND "userId" = ${userId} AND "status" = 'awaiting_approval'
          RETURNING *
        `;
        return row ? mapRow(row) : null;
      });
    },
    listRunnable({ now = new Date(), limit = 10 }) {
      return guard(async () => {
        const sql = await readySql();
        const rows = await sql`
          SELECT * FROM "BackgroundTask"
          WHERE "status" IN ('queued', 'running')
            AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now.toISOString()}::timestamptz)
          ORDER BY "createdAt" ASC
          LIMIT ${Math.max(1, limit)}
        `;
        return rows.map(mapRow);
      });
    },
    listChildren({ userId, parentTaskId }) {
      return guard(async () => {
        const sql = await readySql();
        const rows = await sql`
          SELECT * FROM "BackgroundTask"
          WHERE "userId" = ${userId} AND "parentTaskId" = ${parentTaskId}
          ORDER BY "createdAt" ASC
        `;
        return rows.map(mapRow);
      });
    },
  };
  return store;
}
