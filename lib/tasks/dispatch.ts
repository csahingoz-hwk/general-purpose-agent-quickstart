import { getMetadataAccessToken } from "@/lib/gcp/metadata";

/**
 * How the next slice of a task gets run.
 *
 * - `cloud-tasks` (production on Cloud Run): create a Cloud Tasks HTTP task
 *   that POSTs `{ taskId }` to /api/tasks/run with a Google OIDC token. The
 *   task name is derived from (task id, attempt), so a tick and a
 *   continuation asking for the same slice collapse into one (409 = already
 *   queued). Needs `CLOUD_TASKS_QUEUE`, `TASKS_RUN_URL`,
 *   `INTERNAL_OIDC_INVOKER_EMAIL`; the token comes from the metadata server.
 * - `inline`: run the slice in this process after the response is sent
 *   (Next.js `after`). Used locally and on hosts without Cloud Tasks; the
 *   slice deadline comes from that host's timeout and the tick resumes it.
 * - `none`: leave it queued; the next tick dispatches it.
 *
 * Every path is safe to repeat: the executor's lease decides who runs.
 */
export type DispatchMode = "cloud-tasks" | "inline" | "none";

export type DispatchRequest = {
  taskId: string;
  /** Part of the Cloud Tasks name; use the task's current `attempts`. */
  attempt: number;
  /**
   * Who asks: "d" (first dispatch), "c" (executor continuation) or
   * "tick-<5-minute bucket>". Cloud Tasks keeps finished task names for a
   * while, so the tick's bucket lets a stranded task be re-dispatched every
   * few minutes; duplicates are harmless (the lease picks one runner).
   */
  nonce?: string;
  delaySeconds?: number;
};

export type DispatchResult =
  | { mode: "cloud-tasks"; status: "created" | "already_queued" }
  | { mode: "inline"; status: "scheduled" }
  | { mode: "none"; status: "left_for_tick" };

export function resolveDispatchMode(
  env: Record<string, string | undefined> = process.env
): DispatchMode {
  const explicit = env.TASK_DISPATCH_MODE?.trim();
  if (
    explicit === "cloud-tasks" ||
    explicit === "inline" ||
    explicit === "none"
  ) {
    return explicit;
  }
  if (env.CLOUD_TASKS_QUEUE?.trim() && env.TASKS_RUN_URL?.trim()) {
    return "cloud-tasks";
  }
  return "inline";
}

export function cloudTaskName(queue: string, req: DispatchRequest): string {
  const safeId = req.taskId.replace(/[^a-zA-Z0-9_-]/g, "");
  const nonce = (req.nonce ?? "d").replace(/[^a-zA-Z0-9_-]/g, "");
  return `${queue}/tasks/t-${safeId}-a${req.attempt}-${nonce}`;
}

export async function createCloudTask(
  req: DispatchRequest,
  opts?: {
    env?: Record<string, string | undefined>;
    fetcher?: typeof fetch;
    getAccessToken?: () => Promise<string>;
    now?: () => number;
  }
): Promise<"created" | "already_queued"> {
  const env = opts?.env ?? process.env;
  const fetcher = opts?.fetcher ?? fetch;
  const queue = env.CLOUD_TASKS_QUEUE?.trim() ?? "";
  const url = env.TASKS_RUN_URL?.trim() ?? "";
  const invoker = env.INTERNAL_OIDC_INVOKER_EMAIL?.trim() ?? "";
  if (!queue || !url || !invoker) {
    throw new Error("cloud_tasks_not_configured");
  }
  const audience = env.TASKS_RUN_AUDIENCE?.trim() || new URL(url).origin;
  const token = await (
    opts?.getAccessToken ?? (() => getMetadataAccessToken(fetcher))
  )();
  const now = opts?.now ?? Date.now;
  const delay = Math.max(0, Math.floor(req.delaySeconds ?? 0));
  const body = {
    task: {
      name: cloudTaskName(queue, req),
      ...(delay > 0
        ? { scheduleTime: new Date(now() + delay * 1000).toISOString() }
        : {}),
      // Cloud Tasks HTTP targets allow at most 30 minutes per attempt;
      // the executor's slice deadline is clamped to match.
      dispatchDeadline: "1800s",
      httpRequest: {
        url,
        httpMethod: "POST",
        headers: { "Content-Type": "application/json" },
        body: Buffer.from(JSON.stringify({ taskId: req.taskId })).toString(
          "base64"
        ),
        oidcToken: { serviceAccountEmail: invoker, audience },
      },
    },
  };
  const res = await fetcher(
    `https://cloudtasks.googleapis.com/v2/${queue}/tasks`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (res.status === 409) {
    return "already_queued";
  }
  if (!res.ok) {
    throw new Error(`cloud_tasks_create_${res.status}`);
  }
  return "created";
}

export async function dispatchTaskRun(
  req: DispatchRequest,
  opts: {
    env?: Record<string, string | undefined>;
    fetcher?: typeof fetch;
    getAccessToken?: () => Promise<string>;
    /** Runs the slice in-process; production passes Next.js `after`. */
    runInline?: (taskId: string, delaySeconds: number) => void;
  } = {}
): Promise<DispatchResult> {
  const mode = resolveDispatchMode(opts.env);
  if (mode === "cloud-tasks") {
    const status = await createCloudTask(req, opts);
    return { mode, status };
  }
  if (mode === "inline" && opts.runInline) {
    opts.runInline(req.taskId, req.delaySeconds ?? 0);
    return { mode: "inline", status: "scheduled" };
  }
  return { mode: "none", status: "left_for_tick" };
}

export function tickNonce(nowMs: number): string {
  return `tick-${Math.floor(nowMs / (5 * 60 * 1000))}`;
}
