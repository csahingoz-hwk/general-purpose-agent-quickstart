import type { LanguageModel } from "ai";
import type { PremiumModelId } from "@/lib/ai/routing/catalog";
import type { UsageLedger } from "@/lib/ai/routing/ledger";
import {
  type InferenceSession,
  inferenceSession,
} from "@/lib/ai/routing/session";
import { generateTextModelStep, type RunModelStep } from "./executor";
import type { BackgroundTaskRecord } from "./runner";

/**
 * One background model step on the routed subscription chain (Phase 5):
 * the task's Vertex model → Copilot Claude Haiku (tool calling) → Mac mini
 * bridge (text-only, honest note). Each step gets a fresh inference session,
 * so a step after read-only tool results can still fall back across
 * providers; consequential tool results in the prompt keep blocking it.
 *
 * Free of `server-only`: production (executor-runtime.ts) and the local
 * acceptance harness run exactly this code.
 */
export function createRoutedTaskModelStep(opts: {
  /** Premium lanes usable for this step (primary + cross-provider backups). */
  available: (
    task: BackgroundTaskRecord
  ) => PremiumModelId[] | Promise<PremiumModelId[]>;
  ledger: (task: BackgroundTaskRecord) => UsageLedger;
  resolveModel: (task: BackgroundTaskRecord) => LanguageModel;
  resolveEffort?: (task: BackgroundTaskRecord) => string | null | undefined;
  /** Non-production test hook only (ignored in production). */
  forcePrimaryStatus?: number | null;
}): RunModelStep {
  const step = generateTextModelStep(opts.resolveModel, opts.resolveEffort);
  return async (args) => {
    const fallbacks: { fromModel: string; toModel: string }[] = [];
    const execution: InferenceSession = {
      ledger: opts.ledger(args.task),
      available: [...new Set(await opts.available(args.task))],
      exposed: false,
      toolBoundary: false,
      fallbackUsed: false,
      ...(opts.forcePrimaryStatus
        ? { forcePrimaryStatus: opts.forcePrimaryStatus }
        : {}),
      onFallback: (info) => fallbacks.push(info),
    };
    const result = await inferenceSession.run(execution, () => step(args));
    return {
      ...result,
      servedBy: execution.activeModelId,
      fallbackFrom: fallbacks[0]?.fromModel ?? null,
    };
  };
}
