import "server-only";
import { isCloudRun } from "@/lib/gcp/metadata";
import { type ChatModel, chatModels } from "./models";
import {
  copilotFallbackEnabled,
  HYDROGEN,
  NEON,
  vertexEnabled,
} from "./routing/catalog";
import { getVertexWifAccessToken, resolveVercelOidcJwt } from "./vertex-auth";

export type ReadinessReason =
  | "ready"
  | "provider_opt_in_missing"
  | "vertex_auth_missing";

export type Readiness = {
  status: "ready" | "setup_required" | "temporarily_unavailable";
  reason: ReadinessReason;
  hint: string | null;
  models: ChatModel[];
  defaultModelId: string | null;
  checkedAt: string | null;
  unavailableModels: string[];
};

let vertexCache:
  | { key: string; expires: number; result: Readiness }
  | undefined;

/**
 * Standing owner rule: NO pay-per-use models (no paid Vercel AI Gateway credits,
 * no OpenAI/Anthropic API keys, no Antigravity/ChatGPT/Claude consumer hacks).
 *
 * Chain:
 * - Default: `gemini-4-hydrogen` (Vertex AI on Ultra credit
 * - Escalation: `gemini-4-neon` (Vertex AI on Ultra credit)
 * - Fallback ONLY on Vertex failure/timeout: `claude-haiku-5.5` via GitHub Copilot SDK
 *   on the Cloud VM bridge (`assistant-computer-01`).
 */
async function vertexAvailability(): Promise<Readiness> {
  const hasVertex = vertexEnabled();
  const hasCopilotFallback = copilotFallbackEnabled();

  if (!hasVertex && !hasCopilotFallback) {
    return {
      status: "setup_required",
      reason: "provider_opt_in_missing",
      hint: "Vertex AI WIF is not configured for this deployment. Set GOOGLE_VERTEX_PROJECT_ID and GOOGLE_VERTEX_WORKLOAD_AUDIENCE and redeploy.",
      models: [],
      defaultModelId: null,
      checkedAt: null,
      unavailableModels: [],
    };
  }

  const cacheKey = `vertex-wif:${hasVertex}:${hasCopilotFallback}`;
  if (vertexCache?.key === cacheKey && vertexCache.expires > Date.now()) {
    return vertexCache.result;
  }

  const tokenOk = hasVertex
    ? await getVertexWifAccessToken()
        .then(() => true)
        .catch(() => false)
    : false;

  if (!tokenOk && !hasCopilotFallback) {
    return {
      status: "setup_required",
      reason: "vertex_auth_missing",
      hint: "Vertex AI Workload Identity Federation is configured, but no Vercel OIDC token reached the function.",
      models: [],
      defaultModelId: null,
      checkedAt: null,
      unavailableModels: [],
    };
  }

  const vertexModels = chatModels.filter(
    (m) => m.id === HYDROGEN || m.id === NEON
  );
  const result: Readiness = {
    status: "ready",
    reason: "ready",
    hint: null,
    models: vertexModels,
    defaultModelId: HYDROGEN,
    checkedAt: new Date().toISOString(),
    unavailableModels: [],
  };
  if (tokenOk) {
    vertexCache = { key: cacheKey, expires: Date.now() + 300_000, result };
  }
  return result;
}

export function getModelAvailability() {
  return vertexAvailability();
}

export function getRequestModelAvailability() {
  const hasVertex = vertexEnabled();
  const hasOidcJwt =
    hasVertex && (Boolean(resolveVercelOidcJwt()) || isCloudRun());
  const hasCopilot = copilotFallbackEnabled();
  if (hasOidcJwt || hasCopilot) {
    if (hasOidcJwt) {
      // Warm STS token cache asynchronously in parallel with DB reads instead of blocking preflight
      getVertexWifAccessToken().catch(() => null);
    }
    const vertexModels = chatModels.filter(
      (m) => m.id === HYDROGEN || m.id === NEON
    );
    return Promise.resolve({
      status: "ready" as const,
      reason: "ready" as const,
      hint: null,
      models: vertexModels,
      defaultModelId: HYDROGEN,
      checkedAt: new Date().toISOString(),
      unavailableModels: [],
    });
  }
  return vertexAvailability();
}
