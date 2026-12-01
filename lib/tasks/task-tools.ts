import { type ToolSet, tool } from "ai";
import { z } from "zod";
import {
  buildCoreSharedTools,
  LONDON_FALLBACK_HOME,
  runServerWebSearch,
  type ServerWebSearchDeps,
} from "@/lib/ai/tools/shared-registry";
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
 * - `delegateTask` (no nested delegation until child tasks land).
 *
 * Web search is a plain function tool over `runServerWebSearch` (Vertex
 * grounding / Firecrawl), because the chat's provider-executed search only
 * exists on the Gateway lane.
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

export function buildTaskToolSet(opts: {
  task: BackgroundTaskRecord;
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
  return applyOwnerPoliciesToToolSet(tools, {
    userId: task.userId,
    chatId: task.id,
    approvalMode: opts.approvalMode,
    rules: opts.rules,
    hasUntrustedContext,
    journalStore: passthroughJournal,
  }) as ToolSet;
}
