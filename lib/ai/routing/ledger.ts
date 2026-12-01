import type { LanguageModelV4Usage } from "@ai-sdk/provider";
import { estimateReferenceModelUsd } from "@/lib/billing/vertex-cloud-usage";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";
import {
  COPILOT_HAIKU,
  HYDROGEN,
  isCopilotFallbackModel,
  isPremiumModel,
  isVertexModel,
  NEON,
} from "./catalog";
import { usageCost } from "./cost";

function sql() {
  if (!process.env.POSTGRES_URL?.trim()) {
    return null;
  }
  return getSharedPostgresClient(process.env.POSTGRES_URL);
}

/**
 * One model call to record. D8: there is no amount here — the app never
 * reserves or caps spend; it only counts what was used, for display.
 */
export type Invocation = {
  /** The model actually called (text, media or fallback). */
  model: string;
  fallbackReason?: string;
};
export type UsageLedger = {
  /** Start recording a call; returns the id `settle` writes under. */
  begin: (call: Invocation) => Promise<string>;
  settle: (
    id: string,
    model: string,
    outcome: string,
    usage?: LanguageModelV4Usage,
    /** Non-token spend for informational stats only. */
    extraUsd?: number
  ) => Promise<void>;
};

/**
 * Estimate stored when a call settles (informational only; no spend cap exists).
 */
export function settledEstimate(tokenUsd: number | undefined, extraUsd = 0) {
  return tokenUsd === undefined ? null : tokenUsd + Math.max(0, extraUsd);
}

/**
 * Informational-only call & token recorder.
 * All active models (`gemini-4-hydrogen`, `gemini-4-neon` on Google AI Ultra credit,
 * and `claude-haiku-5.5` on GitHub Copilot subscription) are subscription/credit-covered
 * with zero pay-per-use models. Nothing here blocks, reserves or caps (D8).
 */
export function createUsageLedger(
  userId: string,
  requestId: string
): UsageLedger {
  return {
    begin({ model, fallbackReason }) {
      const prefix = isVertexModel(model)
        ? "vertex"
        : isCopilotFallbackModel(model)
          ? "copilot"
          : "stat";
      return Promise.resolve(
        `${prefix}:${crypto.randomUUID()}:${fallbackReason ?? ""}`
      );
    },
    async settle(id, model, outcome, usage, extraUsd = 0) {
      const db = sql();
      if (!db) {
        return;
      }
      const cost =
        usage && isPremiumModel(model) ? usageCost(model, usage) : null;
      const rawInput = usage?.inputTokens.total ?? cost?.input ?? null;
      const rawCached = usage?.inputTokens.cacheRead ?? cost?.cached ?? null;
      const rawCacheWrite =
        usage?.inputTokens.cacheWrite ?? cost?.cacheWrite ?? null;
      const rawOutput = usage?.outputTokens.total ?? cost?.output ?? null;
      const rawReasoning =
        usage?.outputTokens.reasoning ?? cost?.reasoning ?? null;
      const hasRealTokens =
        Boolean(cost) || (rawInput !== null && rawOutput !== null);
      const estimatedUsd = settledEstimate(cost?.usd, extraUsd);
      const parts = id.split(":");
      const rawId =
        parts.length >= 2 && parts[1] ? parts[1] : crypto.randomUUID();
      const rawReason = parts.length >= 3 ? parts.slice(2).join(":") : "";

      await db`INSERT INTO "ModelUsage" ("id","userId","requestId","model","fallbackReason","reservedUsd","estimatedUsd","inputTokens","cachedInputTokens","cacheWriteTokens","outputTokens","reasoningTokens","usageReported","outcome") VALUES (${rawId},${userId},${requestId},${model},${rawReason || null},${0 /* legacy NOT NULL column; never read (D8) */},${estimatedUsd},${rawInput},${rawCached},${rawCacheWrite},${rawOutput},${rawReasoning},${hasRealTokens},${outcome})`.catch(
        () => undefined
      );
    },
  };
}

export type PerModelUsageRow = {
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  referenceCostUsd: number;
};

export function summarizeCallsByModel(
  rows: ReadonlyArray<{
    model: string;
    inputTokens?: number | null;
    outputTokens?: number | null;
  }>
): PerModelUsageRow[] {
  const bucket = new Map<
    string,
    { calls: number; inputTokens: number; outputTokens: number }
  >();
  for (const baseModel of [HYDROGEN, NEON, COPILOT_HAIKU]) {
    bucket.set(baseModel, { calls: 0, inputTokens: 0, outputTokens: 0 });
  }
  for (const row of rows) {
    // Phase 3: every recorded model counts (media and fallback included), so
    // Setup → Usage shows tokens for the model that was actually used.
    const cur = bucket.get(row.model) ?? {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
    cur.calls += 1;
    cur.inputTokens += Number(row.inputTokens ?? 0);
    cur.outputTokens += Number(row.outputTokens ?? 0);
    bucket.set(row.model, cur);
  }
  return [...bucket.entries()].map(([model, agg]) => ({
    model,
    calls: agg.calls,
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    totalTokens: agg.inputTokens + agg.outputTokens,
    referenceCostUsd:
      Math.round(
        estimateReferenceModelUsd(model, agg.inputTokens, agg.outputTokens) *
          10_000
      ) / 10_000,
  }));
}

export async function usageSummary(userId: string) {
  const db = sql();
  if (!db) {
    return {
      timezone: "UTC",
      totalInputTokens: 0,
      totalOutputTokens: 0,
      invocations: 0,
      requests: 0,
      fallbackInvocations: 0,
      byModel: summarizeCallsByModel([]),
      calls: [],
    };
  }
  const rows = await db<
    {
      model: string;
      requestId: string;
      fallbackReason: string | null;
      createdAt: Date;
      inputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
      usageReported: boolean;
      outcome: string;
    }[]
  >`
    SELECT "model", "requestId", "fallbackReason", "createdAt", "inputTokens", "cachedInputTokens", "cacheWriteTokens", "outputTokens", "reasoningTokens", "usageReported", "outcome"
    FROM "ModelUsage"
    WHERE "userId" = ${userId}
      AND "createdAt" >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ORDER BY "createdAt" DESC
    LIMIT 500
  `;
  const totalInputTokens = rows.reduce(
    (sum, r) => sum + Number(r.inputTokens ?? 0),
    0
  );
  const totalOutputTokens = rows.reduce(
    (sum, r) => sum + Number(r.outputTokens ?? 0),
    0
  );
  return {
    timezone: "UTC",
    totalInputTokens,
    totalOutputTokens,
    invocations: rows.length,
    requests: new Set(rows.map((r) => r.requestId)).size,
    fallbackInvocations: rows.filter((r) => r.fallbackReason).length,
    byModel: summarizeCallsByModel(rows),
    calls: rows,
  };
}
