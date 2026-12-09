import { type ToolSet, tool } from "ai";
import { z } from "zod";
import { isConnectorSendsEnabled } from "@/lib/ai/context/select-tools";
import { createSendTools } from "@/lib/ai/tools/send-actions";
import {
  buildCoreSharedTools,
  LONDON_FALLBACK_HOME,
  runServerWebSearch,
  type ServerWebSearchDeps,
} from "@/lib/ai/tools/shared-registry";
import {
  createStudioWorkerTool,
  resolveStudioWorkerConfig,
} from "@/lib/ai/tools/studio-worker";
import type { MemoryStore } from "@/lib/memory/store";
import {
  applyOwnerPoliciesToToolSet,
  type OwnerApprovalMode,
  type ToolApprovalRuleRecord,
  type ToolExecutionJournalStore,
} from "@/lib/safety/approval-preferences";
import type { HomeLocation } from "@/lib/temporal";
import type { UiLocale } from "@/lib/ui-copy";
import type { SecretVaultStore } from "@/lib/vault/secret-vault";
import type { BackgroundTaskRecord } from "./runner";

/**
 * The tool set a background task gets: the same shared registry the chat and
 * voice paths use (lib/ai/tools/shared-registry.ts), wrapped with the same
 * owner approval policies. Not included yet:
 *
 * - document tools (createDocument/editDocument need the chat's UI stream);
 * - `delegateTask` (top-level tasks get `delegateSubtask` instead, which
 *   creates child tasks with `parentTaskId`; children cannot delegate).
 *
 * Web search is a plain function tool over `runServerWebSearch` (Vertex
 * grounding / Firecrawl), because the chat's provider-executed search is
 * tied to a single Vertex model call.
 */

/** The executor journals every call itself; the wrapper must not do it twice. */
const passthroughJournal: ToolExecutionJournalStore = {
  beginExecution: () => Promise.resolve({ allowed: true }),
  finishExecution: () => Promise.resolve(),
  sweepStaleInFlightForBoot: () => Promise.resolve(0),
  getEntry: () => Promise.resolve(null),
};

export const TASK_EXCLUDED_TOOLS = new Set(["delegateTask"]);

/** Origins whose prompt carries third-party content (fenced, untrusted). */
export function taskHasUntrustedContext(task: BackgroundTaskRecord): boolean {
  return (
    task.origin === "webhook" ||
    /<untrusted[_-]content|UNTRUSTED/i.test(task.prompt)
  );
}

export function createTaskWebSearchTool(deps?: ServerWebSearchDeps) {
  return tool({
    description:
      "Search the web and get a short summary with source links. Use several focused queries for research.",
    inputSchema: z.object({
      query: z.string().trim().min(2).max(300),
    }),
    execute: async ({ query }) => {
      const result = await runServerWebSearch({ query, ...deps });
      return {
        status: result.status,
        summary: result.summary,
        sources: result.sources.slice(0, 8).map((s) => ({
          title: s.title,
          url: s.url,
          snippet: s.snippet?.slice(0, 400),
        })),
      };
    },
  });
}

export type CreateSubtask = (input: {
  parent: BackgroundTaskRecord;
  title: string;
  prompt: string;
  kind: "research" | "executor";
}) => Promise<BackgroundTaskRecord>;

/**
 * Child tasks (A2.10): a top-level task can split work into sub-tasks that
 * run as their own durable tasks; the parent waits and then gets their
 * results (lib/tasks/executor.ts). One level only.
 */
export function createSubtaskTool(
  parent: BackgroundTaskRecord,
  createSubtask: CreateSubtask
) {
  return tool({
    description:
      "Start a sub-task that runs separately in the background (for example: research one item of a comparison). Use one call per independent piece. You will receive every sub-task's result before writing the final answer.",
    inputSchema: z.object({
      title: z.string().trim().min(2).max(160),
      prompt: z.string().trim().min(2).max(4000),
      kind: z.enum(["research", "executor"]).default("research"),
    }),
    execute: async ({ title, prompt, kind }) => {
      const child = await createSubtask({ parent, title, prompt, kind });
      return {
        subtaskId: child.id,
        status: child.status,
        note: "Started. Its result will be given to you when it finishes.",
      };
    },
  });
}

export function buildTaskToolSet(opts: {
  task: BackgroundTaskRecord;
  createSubtask?: CreateSubtask;
  locale: UiLocale;
  approvalMode: OwnerApprovalMode;
  rules: readonly ToolApprovalRuleRecord[];
  homeLocation?: HomeLocation | null;
  vaultStore?: SecretVaultStore;
  memoryStore?: MemoryStore;
  fetchImpl?: typeof fetch;
  webSearchDeps?: ServerWebSearchDeps;
  now?: Date;
}): ToolSet {
  const { task } = opts;
  const hasUntrustedContext = taskHasUntrustedContext(task);
  const home = opts.homeLocation ?? LONDON_FALLBACK_HOME;
  const shared = buildCoreSharedTools({
    userId: task.userId,
    homeLocation: home,
    defaultTimeZone: home.timeZone ?? null,
    locale: opts.locale,
    now: opts.now,
    hasUntrustedContext,
    vaultStore: opts.vaultStore,
    memoryStore: opts.memoryStore,
    memoryDedupePerTurn: false,
    fetchImpl: opts.fetchImpl,
  }) as Record<string, unknown>;
  const tools: Record<string, unknown> = {
    searchWeb: createTaskWebSearchTool({
      fetchImpl: opts.fetchImpl,
      ...opts.webSearchDeps,
    }),
  };
  for (const [name, t] of Object.entries(shared)) {
    if (!TASK_EXCLUDED_TOOLS.has(name)) {
      tools[name] = t;
    }
  }
  const studioConfig = resolveStudioWorkerConfig();
  if (studioConfig) {
    tools.runStudioJob = createStudioWorkerTool({
      config: studioConfig,
      userId: task.userId,
      taskPrompt: task.prompt,
      fetchImpl: opts.fetchImpl,
    });
  }
  // Phase 4 real sends (hard floor): the task pauses on an Approval row.
  if (isConnectorSendsEnabled()) {
    Object.assign(
      tools,
      createSendTools({
        userId: task.userId,
        vaultStore: opts.vaultStore,
        fetchImpl: opts.fetchImpl,
      })
    );
  }
  if (opts.createSubtask && !task.parentTaskId) {
    tools.delegateSubtask = createSubtaskTool(task, opts.createSubtask);
  }
  return applyOwnerPoliciesToToolSet(tools, {
    userId: task.userId,
    chatId: task.id,
    approvalMode: opts.approvalMode,
    rules: opts.rules,
    hasUntrustedContext,
    journalStore: passthroughJournal,
  }) as ToolSet;
}
