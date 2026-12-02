import "server-only";
import { after } from "next/server";
import { getRequestModelAvailability } from "@/lib/ai/model-runtime";
import { getLanguageModel } from "@/lib/ai/providers";
import {
  crossProviderFallbackLanes,
  isPremiumModel,
} from "@/lib/ai/routing/catalog";
import { createUsageLedger } from "@/lib/ai/routing/ledger";
import { inferenceSession } from "@/lib/ai/routing/session";
import { recordRoutineOutcome } from "@/lib/cron/claim";
import { createPostgresCheckInStateStore } from "@/lib/cron/smart-checkin";
import { getUserHomeLocation } from "@/lib/db/queries";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";
import { createPostgresMemoryStore } from "@/lib/memory/store";
import {
  createPostgresApprovalPreferencesStore,
  createPostgresExecutionJournalStore,
  PROCESS_BOOT_ID,
} from "@/lib/safety/approval-preferences";
import { type DispatchResult, dispatchTaskRun } from "./dispatch";
import {
  type ExecutorDeps,
  generateTextModelStep,
  runTaskSlice,
  type SliceResult,
  sliceDeadlineAt,
} from "./executor";
import { deliverTaskResultInProduction, ownerLocale } from "./results-runtime";
import {
  type BackgroundTaskRecord,
  createPostgresTaskStore,
  type DurableTaskStore,
} from "./runner";
import { resolveTaskRuntime, resolveTaskRuntimeModel } from "./runtime";
import { buildTaskToolSet } from "./task-tools";

/**
 * Production wiring of the durable executor: Postgres task store, the
 * existing execution journal, the chat tool registry with owner policies,
 * the routed Vertex model (fallback chain + `ModelUsage` rows keyed by the
 * task id, so A2.7 can join usage to tasks), and the dispatcher.
 */

function log(event: string, fields: Record<string, unknown>) {
  console.info(`[tasks] ${event}`, fields);
}

export function createProductionExecutorDeps(opts?: {
  store?: DurableTaskStore;
}): ExecutorDeps {
  const store = opts?.store ?? createPostgresTaskStore();
  const prefs = createPostgresApprovalPreferencesStore();
  return {
    store,
    journal: createPostgresExecutionJournalStore(),
    bootId: PROCESS_BOOT_ID,
    locale: ownerLocale,
    log,
    buildTools: async (task) => {
      const [settings, rules, home, locale] = await Promise.all([
        prefs.getSettings(task.userId).catch(() => null),
        prefs.listToolRules(task.userId).catch(() => []),
        getUserHomeLocation({ userId: task.userId }).catch(() => null),
        ownerLocale(task),
      ]);
      return buildTaskToolSet({
        task,
        locale,
        approvalMode: settings?.approvalMode ?? "ask_every_time",
        rules,
        homeLocation: home,
        memoryStore: createPostgresMemoryStore(),
        createSubtask: async ({ parent, title, prompt, kind }) => {
          const child = await store.enqueueTask({
            userId: parent.userId,
            kind,
            title,
            prompt,
            riskLevel: parent.riskLevel,
            parentTaskId: parent.id,
            chatId: parent.chatId,
            modelId: parent.modelId,
            effort: parent.effort,
            origin: parent.origin,
            runtime: resolveTaskRuntime({
              kind,
              prompt,
              modelId: parent.modelId,
            }),
          });
          await dispatchTask(child).catch(() => null);
          return child;
        },
      });
    },
    runModelStep: async (args) => {
      const availability = await getRequestModelAvailability();
      const execution = {
        ledger: createUsageLedger(args.task.userId, args.task.id),
        // Phase 5: the same backup lanes as the chat route. Before this, the
        // executor never listed Copilot, so a Vertex 429 could not fall back.
        available: [
          ...new Set([
            ...availability.models.map((m) => m.id).filter(isPremiumModel),
            ...crossProviderFallbackLanes(),
          ]),
        ],
        exposed: false,
        toolBoundary: false,
        fallbackUsed: false,
      };
      const step = generateTextModelStep(
        (task) => getLanguageModel(resolveTaskRuntimeModel(task.modelId)),
        (task) => task.effort
      );
      return await inferenceSession.run(execution, () => step(args));
    },
    onFinished: async (task) => {
      if (task.scheduleId && task.status !== "awaiting_approval") {
        await recordRoutineOutcome({
          sql: getSharedPostgresClient(),
          checkInStore: createPostgresCheckInStateStore(),
          scheduleId: task.scheduleId,
          status: task.status as "succeeded" | "failed" | "cancelled",
          output: task.output,
          error: task.error,
        });
      }
    },
    onResult: deliverTaskResultInProduction,
    enqueueContinuation: async (taskId, { delaySeconds }) => {
      const task = await store.getTaskById(taskId);
      if (!task) {
        return;
      }
      // Inline continuations are left to the tick: no nested `after`.
      await dispatchTaskRun({
        taskId,
        attempt: task.attempts,
        delaySeconds,
        nonce: "c",
      });
    },
  };
}

/** Run one slice now (the /api/tasks/run handler, or inline after a response). */
export async function runTaskNow(
  taskId: string,
  opts?: { viaCloudTasks?: boolean; startedAt?: number }
): Promise<SliceResult> {
  const startedAt = opts?.startedAt ?? Date.now();
  return await runTaskSlice(createProductionExecutorDeps(), {
    taskId,
    deadlineAt: sliceDeadlineAt({
      startedAt,
      viaCloudTasks: opts?.viaCloudTasks,
    }),
  });
}

/**
 * Hand a freshly queued (or approved) task to the dispatcher. In `inline`
 * mode the slice starts after the current response has been sent.
 */
export async function dispatchTask(
  task: Pick<BackgroundTaskRecord, "id" | "attempts">
): Promise<DispatchResult> {
  return await dispatchTaskRun(
    { taskId: task.id, attempt: task.attempts },
    {
      runInline: (taskId, delaySeconds) => {
        after(async () => {
          if (delaySeconds > 0) {
            await new Promise((r) => setTimeout(r, delaySeconds * 1000));
          }
          await runTaskNow(taskId).catch((err) =>
            log("inline_slice_failed", {
              taskId,
              error: err instanceof Error ? err.name : "unknown",
            })
          );
        });
      },
    }
  );
}
