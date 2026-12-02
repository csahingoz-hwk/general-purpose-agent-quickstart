import { generateText } from "ai";
import { getLanguageModel } from "@/lib/ai/providers";
import {
  crossProviderFallbackLanes,
  HYDROGEN,
  isPremiumModel,
  MAC_BRIDGE,
  macBridgeFallbackEnabled,
  NEON,
  type PremiumModelId,
} from "@/lib/ai/routing/catalog";
import { safeErrorDiagnostic } from "@/lib/ai/routing/policy";
import {
  type InferenceSession,
  inferenceSession,
} from "@/lib/ai/routing/session";
import { isRoutingTestHookAllowed } from "@/lib/ai/routing/test-hooks";
import { VERTEX_GLOBAL_HOST, vertexGenerateUrl } from "@/lib/ai/vertex-model";
import { NonceCache, verifyBridgeRequest } from "@/lib/mac-bridge/core.mjs";
import { bridgeHealth } from "@/lib/mac-bridge/http-bridge";

/**
 * Preview-only routing self-test (Phase 5) for the orchestrator's real E2E.
 *
 * - 404 unless the environment is Vercel preview or local dev (never
 *   production; same gate as the force-429 test hook).
 * - Authenticated with the Mac bridge HMAC scheme and MAC_BRIDGE_SECRET:
 *   path-bound signature, 60 s skew, 5-minute nonce replay cache.
 * - Each check runs through the REAL provider chain (`getLanguageModel` ->
 *   `createRoutedModel` -> Vertex / Copilot / Mac mini adapters) with a tiny
 *   prompt and a small output cap. Never returns secrets, headers or bodies.
 */
export const maxDuration = 300;

const CHECKS = [
  "vertex-global",
  "force-429-copilot",
  "bridge-health",
  "bridge-run",
] as const;
type Check = (typeof CHECKS)[number];

type CheckResult = {
  ok: boolean;
  servedBy: string | null;
  fallbackFrom?: string;
  status?: number | null;
  error?: string | null;
  latencyMs: number;
  textPreview: string;
  endpoint?: string;
  engines?: unknown;
};

const nonces = new NonceCache();
const DEFAULT_PROMPT = "Reply with exactly one short word: ok";

function notFound() {
  return new Response("Not Found", { status: 404 });
}

function noopLedger(): InferenceSession["ledger"] {
  return {
    begin: () => Promise.resolve(`selftest:${crypto.randomUUID()}:`),
    settle: () => Promise.resolve(),
  };
}

async function runThroughChain(opts: {
  initial: PremiumModelId;
  available: PremiumModelId[];
  prompt: string;
  forcePrimaryStatus?: number;
}): Promise<CheckResult> {
  const started = Date.now();
  let fallbackFrom: string | undefined;
  const session: InferenceSession = {
    ledger: noopLedger(),
    available: [...new Set(opts.available)],
    exposed: false,
    toolBoundary: false,
    fallbackUsed: false,
    activeModelId: opts.initial,
    forcePrimaryStatus: opts.forcePrimaryStatus ?? null,
    onFallback: ({ fromModel }) => {
      fallbackFrom ??= fromModel;
    },
  };
  try {
    const result = await inferenceSession.run(session, () =>
      generateText({
        model: getLanguageModel(opts.initial),
        prompt: opts.prompt,
        maxOutputTokens: 256,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(150_000),
      })
    );
    return {
      ok: Boolean(result.text.trim()),
      servedBy: session.activeModelId ?? opts.initial,
      ...(fallbackFrom ? { fallbackFrom } : {}),
      status: opts.forcePrimaryStatus ?? null,
      latencyMs: Date.now() - started,
      textPreview: result.text.trim().slice(0, 200),
    };
  } catch (error) {
    const diag = safeErrorDiagnostic(error);
    const primary =
      error && typeof error === "object" && "primaryDiagnostic" in error
        ? (error as { primaryDiagnostic?: { statusCode?: number | null } })
            .primaryDiagnostic
        : undefined;
    return {
      ok: false,
      servedBy: null,
      ...(fallbackFrom ? { fallbackFrom } : {}),
      status: primary?.statusCode ?? diag.statusCode,
      error: diag.code ?? diag.kind,
      latencyMs: Date.now() - started,
      textPreview: "",
    };
  }
}

async function runCheck(check: Check, prompt: string): Promise<CheckResult> {
  if (check === "vertex-global") {
    const result = await runThroughChain({
      initial: HYDROGEN,
      // Vertex only: no backup lanes, so the answer is Vertex or an error.
      available: [HYDROGEN, NEON],
      prompt,
    });
    const url = vertexGenerateUrl("PROJECT", HYDROGEN, false);
    return {
      ...result,
      endpoint: `${VERTEX_GLOBAL_HOST}${new URL(url).pathname.replace("/projects/PROJECT", "/projects/…")}`,
    };
  }
  if (check === "force-429-copilot") {
    return await runThroughChain({
      initial: HYDROGEN,
      available: [HYDROGEN, NEON, ...crossProviderFallbackLanes()],
      prompt,
      forcePrimaryStatus: 429,
    });
  }
  if (check === "bridge-health") {
    const started = Date.now();
    const health = await bridgeHealth({ force: true });
    return {
      ok: health.online,
      servedBy: health.online ? MAC_BRIDGE : null,
      error: health.online ? null : (health.error ?? "bridge_offline"),
      latencyMs: Date.now() - started,
      textPreview: "",
      engines: health.engines ?? {},
    };
  }
  if (!macBridgeFallbackEnabled()) {
    return {
      ok: false,
      servedBy: null,
      error: "bridge_not_configured",
      latencyMs: 0,
      textPreview: "",
    };
  }
  return await runThroughChain({
    initial: MAC_BRIDGE,
    available: [MAC_BRIDGE],
    prompt,
  });
}

export async function POST(request: Request) {
  if (!isRoutingTestHookAllowed()) {
    return notFound();
  }
  const secret = process.env.MAC_BRIDGE_SECRET?.trim() ?? "";
  if (secret.length < 32) {
    return notFound();
  }
  const raw = await request.text();
  if (raw.length > 16_384) {
    return Response.json({ ok: false }, { status: 413 });
  }
  const url = new URL(request.url);
  const verdict = verifyBridgeRequest({
    secret,
    method: "POST",
    path: `${url.pathname}${url.search}`,
    body: raw,
    headers: request.headers,
    nonces,
  });
  if (!verdict.ok) {
    return Response.json({ ok: false }, { status: 401 });
  }
  let body: { checks?: unknown; prompt?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "bad_json" }, { status: 400 });
  }
  const checks = (Array.isArray(body.checks) ? body.checks : CHECKS).filter(
    (c): c is Check => (CHECKS as readonly string[]).includes(String(c))
  );
  const prompt =
    typeof body.prompt === "string" && body.prompt.trim()
      ? body.prompt.trim().slice(0, 500)
      : DEFAULT_PROMPT;
  const results: Record<string, CheckResult> = {};
  for (const check of checks) {
    // Sequential: tiny prompts, and the Mac mini runs one job at a time.
    results[check] = await runCheck(check, prompt);
  }
  return Response.json(
    {
      ok: Object.values(results).every((r) => r.ok),
      environment: process.env.VERCEL_ENV ?? "local",
      chain: [HYDROGEN, ...crossProviderFallbackLanes()].filter(isPremiumModel),
      results,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
