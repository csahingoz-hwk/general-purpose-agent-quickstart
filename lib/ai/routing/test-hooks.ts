import type { LanguageModelV4 } from "@ai-sdk/provider";

/**
 * Non-production test hook (Phase 5): force every Vertex attempt in a turn to
 * fail with a chosen HTTP status so the cross-provider chain (Copilot, Mac
 * mini) can be exercised for real on local dev and Vercel preview.
 *
 * Enabled ONLY when the environment is clearly not production:
 * - never when `VERCEL_ENV` or `VERCEL_TARGET_ENV` is `production`;
 * - on Vercel only for `VERCEL_ENV=preview`;
 * - off Vercel only when `NODE_ENV` is not `production` (local `next dev`,
 *   tests). A local production build (`next start`) cannot enable it.
 */
export const FORCEABLE_PRIMARY_STATUSES = [429, 500, 503, 504] as const;
export type ForceablePrimaryStatus =
  (typeof FORCEABLE_PRIMARY_STATUSES)[number];

export function isRoutingTestHookAllowed(
  env: Record<string, string | undefined> = process.env
): boolean {
  const vercelEnv = (env.VERCEL_ENV ?? "").trim().toLowerCase();
  const targetEnv = (env.VERCEL_TARGET_ENV ?? "").trim().toLowerCase();
  if (vercelEnv === "production" || targetEnv === "production") {
    return false;
  }
  if (vercelEnv === "preview") {
    return true;
  }
  if (vercelEnv) {
    // "development" (vercel dev) or anything unknown: only outside prod builds.
    return env.NODE_ENV !== "production";
  }
  return env.NODE_ENV !== "production";
}

function parseStatus(raw: unknown): ForceablePrimaryStatus | null {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  return (FORCEABLE_PRIMARY_STATUSES as readonly number[]).includes(n)
    ? (n as ForceablePrimaryStatus)
    : null;
}

/**
 * The status to force for this turn, or null. `sessionStatus` comes from the
 * preview self-test endpoint; `GPA_TEST_FORCE_PRIMARY_STATUS` from the env.
 * Both are ignored in production.
 */
export function forcedPrimaryStatus(
  sessionStatus?: number | null,
  env: Record<string, string | undefined> = process.env
): ForceablePrimaryStatus | null {
  if (!isRoutingTestHookAllowed(env)) {
    return null;
  }
  return (
    parseStatus(sessionStatus) ?? parseStatus(env.GPA_TEST_FORCE_PRIMARY_STATUS)
  );
}

/** The error a real Vertex failure with this status looks like (no body). */
export function forcedVertexError(status: ForceablePrimaryStatus): Error {
  const code =
    status === 429
      ? "RESOURCE_EXHAUSTED"
      : status === 503
        ? "UNAVAILABLE"
        : status === 504
          ? "vertex_timeout"
          : "INTERNAL";
  return Object.assign(new Error(`vertex_http_${status}`), {
    name: status === 504 ? "VertexTimeoutError" : "VertexHttpError",
    statusCode: status,
    code,
    forcedByTestHook: true,
  });
}

/** Wraps a Vertex adapter so every call fails before any byte is streamed. */
export function withForcedPrimaryFailure(
  adapter: LanguageModelV4,
  status: ForceablePrimaryStatus
): LanguageModelV4 {
  return {
    ...adapter,
    doGenerate() {
      return Promise.reject(forcedVertexError(status));
    },
    doStream() {
      return Promise.reject(forcedVertexError(status));
    },
  };
}
