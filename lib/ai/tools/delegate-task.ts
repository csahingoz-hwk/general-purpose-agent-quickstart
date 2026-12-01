import { tool } from "ai";
import { z } from "zod";
import { normalizeEffort, pickerEntries } from "@/lib/ai/catalog";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import { reviewActionRisk } from "@/lib/safety/action-review";
import { decideTaskApproval } from "@/lib/tasks/executor";
import {
  type BackgroundTaskKind,
  type BackgroundTaskRecord,
  type BackgroundTaskStore,
  createInMemoryTaskStore,
  createPostgresTaskStore,
  type DurableTaskStore,
  type TaskOrigin,
  TaskStoreUnavailableError,
} from "@/lib/tasks/runner";
import {
  resolveTaskRuntime,
  runtimeAvailability,
  runtimeUnavailableMessage,
  taskLocale,
} from "@/lib/tasks/runtime";
import { getCopy, type UiLocale } from "@/lib/ui-copy";

let fallbackMemoryTaskStore: BackgroundTaskStore | null = null;

export function resolveTaskStore(
  override?: BackgroundTaskStore
): BackgroundTaskStore {
  if (override) {
    return override;
  }
  if (process.env.POSTGRES_URL?.trim()) {
    return createPostgresTaskStore();
  }
  fallbackMemoryTaskStore ??= createInMemoryTaskStore();
  return fallbackMemoryTaskStore;
}

const DESTRUCTIVE_OR_SENDING_TASK_PATTERN =
  /\b(send\b|email\s+to\b|reply\s+to\b|post\s+to\b|publish\b|git\s+push\b|gh\s+pr\s+(?:create|merge|comment)|rm\s+-|delete\b|drop\s+table|overwrite\b|purchase\b|pay\b|transfer\b|deploy\s+--prod)\b|(?<![\p{L}])(?:gönder|e-?posta\s+at|sil|yayınla|satın\s+al)(?![\p{L}])/iu;

export function isApprovalRequiredTaskPrompt(prompt: string): boolean {
  return DESTRUCTIVE_OR_SENDING_TASK_PATTERN.test(prompt);
}

export type TaskExecutionTarget = "auto" | "cloud" | "mac";

/**
 * Hands a queued task to the durable executor (lib/tasks/executor.ts).
 * It never runs the task in the request and never marks it done: the
 * executor does that after real model/tool steps (A2.7).
 */
export type DelegatedTaskDispatcher = (opts: {
  userId: string;
  task: BackgroundTaskRecord;
  store: BackgroundTaskStore;
}) => Promise<{
  task: BackgroundTaskRecord;
  mode: "cloud-tasks" | "inline" | "none";
}>;

let registeredDispatcher: DelegatedTaskDispatcher | null = null;

/** Tests (and alternative hosts) can attach their own dispatcher. */
export function registerDelegatedTaskDispatcher(
  dispatcher: DelegatedTaskDispatcher | null
) {
  registeredDispatcher = dispatcher;
}

async function resolveDispatcher(): Promise<DelegatedTaskDispatcher | null> {
  if (registeredDispatcher) {
    return registeredDispatcher;
  }
  try {
    const mod = await import("@/lib/tasks/delegate-dispatcher");
    return mod.productionDelegatedTaskDispatcher;
  } catch {
    // Outside the Next.js server (scripts, tests): leave it for the tick.
    return null;
  }
}

async function dispatchOrLeaveQueued(opts: {
  userId: string;
  task: BackgroundTaskRecord;
  store: BackgroundTaskStore;
}): Promise<{
  task: BackgroundTaskRecord;
  mode: "cloud-tasks" | "inline" | "none";
}> {
  const dispatcher = await resolveDispatcher();
  if (!dispatcher) {
    return { task: opts.task, mode: "none" };
  }
  try {
    return await dispatcher(opts);
  } catch {
    // Still queued: the next tick dispatches it. Never pretend it ran.
    return { task: opts.task, mode: "none" };
  }
}

/**
 * Owner approved a paused task: resume it from its checkpoint and dispatch.
 * (Replaces the old path that marked it `succeeded` with a canned sentence.)
 */
export async function executeApprovedTask(opts: {
  userId: string;
  taskId: string;
  store?: BackgroundTaskStore;
  decision?: "approved" | "denied";
  locale?: UiLocale;
  approvalId?: string;
  note?: "expired";
}): Promise<BackgroundTaskRecord | null> {
  const store = resolveTaskStore(opts.store) as DurableTaskStore;
  if (typeof store.resumeAfterApproval !== "function") {
    return null;
  }
  const decided = await decideTaskApproval({
    store,
    userId: opts.userId,
    taskId: opts.taskId,
    decision: opts.decision ?? "approved",
    locale: opts.locale,
    approvalId: opts.approvalId,
    note: opts.note,
  });
  if (!decided || decided.status !== "queued") {
    return decided;
  }
  const dispatched = await dispatchOrLeaveQueued({
    userId: opts.userId,
    task: decided,
    store,
  });
  return dispatched.task;
}

export function inferTaskTarget(
  prompt: string,
  explicit: TaskExecutionTarget = "auto"
): "cloud" | "mac" | "assistant" {
  if (explicit === "cloud" || explicit === "mac") {
    return explicit;
  }
  if (
    /\b(mac\s*mini|on\s+my\s+mac|local\s+repo|claude\s+code|codex\b|agy\b|t3\b|tmux\b|worktree)\b/i.test(
      prompt
    )
  ) {
    return "mac";
  }
  if (
    /\b(cloud\s+(?:vm|computer)|linux\s+vm|clone\s+repo|python\s+script|playwright|scrape|headless\s+browser|\/workspace)\b/i.test(
      prompt
    )
  ) {
    return "cloud";
  }
  return "assistant";
}

const TASK_MODEL_IDS = pickerEntries("task").map((e) => e.id) as [
  string,
  ...string[],
];

export function createDelegateTaskTool(opts: {
  userId: string;
  store?: BackgroundTaskStore;
  hasUntrustedContext?: boolean;
  chatId?: string;
  locale?: UiLocale;
  origin?: TaskOrigin;
  /** Phase 3: the chat's model/effort, used when the owner names none. */
  defaultModelId?: string | null;
  defaultEffort?: string | null;
}) {
  const { userId, hasUntrustedContext = false } = opts;

  return tool({
    description:
      "Create and track a structured multi-step task card in chat (for background research, coding, Cloud Computer runs, Mac mini CLI jobs, or multi-step workflows). Destructive or outbound sending tasks automatically pause for owner approval.",
    inputSchema: z.object({
      title: z
        .string()
        .trim()
        .min(2)
        .max(160)
        .describe("Short, clear title shown on the chat Task Card."),
      prompt: z
        .string()
        .trim()
        .min(2)
        .max(4000)
        .describe("Detailed step-by-step goal for the task."),
      kind: z
        .enum([
          "executor",
          "research",
          "coding_worktree",
          "browser_agent",
          "draft_review",
          "routine",
        ])
        .default("executor")
        .optional(),
      target: z
        .enum(["auto", "cloud", "mac"])
        .default("auto")
        .optional()
        .describe(
          "Where to run: 'cloud' (sandboxed Linux VM), 'mac' (Mac mini Tailscale bridge), or 'auto'."
        ),
      model: z
        .enum(TASK_MODEL_IDS)
        .optional()
        .describe(
          "Only when the owner names a model for this task (e.g. 'on Neon' → gemini-4-neon, 'on Hydrogen' → gemini-4-hydrogen, 'on Opus' → claude-opus-5.5). Omit otherwise."
        ),
      effort: z
        .enum(["low", "medium", "high", "xhigh"])
        .optional()
        .describe(
          "Only when the owner names a thinking effort ('high effort', 'yüksek efor'). Omit otherwise."
        ),
    }),
    execute: async ({
      title,
      prompt,
      kind = "executor",
      target = "auto",
      model,
      effort,
    }) => {
      if (containsRestrictedWorkData(`${title}\n${prompt}`)) {
        return {
          status: "blocked_data_boundary" as const,
          message:
            "Stopped: employer/Korn Ferry material cannot be queued to personal cloud or assistant task runners.",
        };
      }

      const resolvedTarget = inferTaskTarget(prompt, target);
      const runtime = resolveTaskRuntime({
        kind: kind as BackgroundTaskKind,
        prompt: `${title}\n${prompt}`,
        target,
        modelId: model ?? null,
      });
      const locale = taskLocale(prompt, opts.locale);
      const copy = getCopy(locale);
      const needsApproval =
        hasUntrustedContext ||
        isApprovalRequiredTaskPrompt(`${title}\n${prompt}`);
      const review = reviewActionRisk({
        toolName: "delegateTask",
        input: { title, prompt, kind, target: resolvedTarget },
        hasUntrustedContext,
      });
      const effectiveRisk = needsApproval
        ? review.riskLevel === "low"
          ? "high"
          : review.riskLevel
        : "low";

      const store = resolveTaskStore(opts.store);
      let created: BackgroundTaskRecord;
      try {
        created = await store.enqueueTask({
          userId,
          kind: kind as BackgroundTaskKind,
          title,
          prompt,
          riskLevel: effectiveRisk,
          chatId: opts.chatId ?? null,
          modelId: model ?? opts.defaultModelId ?? null,
          effort: model
            ? normalizeEffort(model, effort)
            : (opts.defaultEffort ?? null),
          runtime,
          origin: opts.origin ?? "chat",
        });
      } catch (err) {
        if (err instanceof TaskStoreUnavailableError) {
          return {
            status: "failed" as const,
            target: resolvedTarget,
            message:
              "The task store is not available, so the task was not created.",
          };
        }
        throw err;
      }

      // Honest "not yet" (A2.8): the runtime this task needs isn't built.
      const availability = runtimeAvailability(runtime);
      if (!availability.available) {
        const reason = runtimeUnavailableMessage(availability.code, locale);
        const failed =
          (await store.transitionTask({
            userId,
            id: created.id,
            status: "failed",
            stepMessage: reason,
            error: reason,
          })) ?? created;
        return {
          status: "failed" as const,
          target: resolvedTarget,
          runtime,
          digest: review.digest,
          riskLevel: effectiveRisk,
          task: failed,
          message: reason,
        };
      }

      if (needsApproval) {
        const paused =
          (await store.transitionTask({
            userId,
            id: created.id,
            status: "awaiting_approval",
            stepMessage: `Paused for your approval (${resolvedTarget.toUpperCase()} target · digest ${review.digest.slice(0, 10)})`,
          })) ?? created;

        return {
          status: "awaiting_approval" as const,
          target: resolvedTarget,
          digest: review.digest,
          riskLevel: effectiveRisk,
          task: paused,
          message:
            "Task card created and paused awaiting your approval before any destructive or outbound step runs.",
        };
      }

      const dispatched = await dispatchOrLeaveQueued({
        userId,
        task: created,
        store,
      });
      return {
        status: dispatched.task.status,
        target: resolvedTarget,
        runtime,
        dispatch: dispatched.mode,
        digest: review.digest,
        riskLevel: effectiveRisk,
        task: dispatched.task,
        message:
          dispatched.mode === "none"
            ? copy.taskQueuedForTick
            : copy.taskQueuedBackground,
      };
    },
  });
}
