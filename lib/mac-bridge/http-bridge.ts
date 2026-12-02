import {
  BRIDGE_DEFAULT_MODEL,
  BRIDGE_DEFAULT_TIMEOUT_SEC,
  BRIDGE_MAX_PROMPT_CHARS,
  BRIDGE_MAX_SYSTEM_CHARS,
  BRIDGE_MAX_TIMEOUT_SEC,
  type BridgeEngine,
  bridgeAuthHeaders,
  isAllowedBridgeModel,
  redactBridgeLog,
} from "./core.mjs";

/**
 * Signed HTTPS client for the Mac mini bridge daemon (Phase 5).
 *
 * Env (names only; values are never logged or returned):
 * - MAC_BRIDGE_URL: the public tunnel URL (Tailscale Funnel / cloudflared).
 * - MAC_BRIDGE_SECRET: shared HMAC secret (same value as the Mac's
 *   ~/.config/gpa-bridge/secret).
 * - APP_OWNER_EMAIL: sent as `ownerEmail`; the daemon rejects anyone else.
 */

export type { BridgeEngine } from "./core.mjs";

export type BridgeErrorCode =
  | "bridge_offline"
  | "bridge_busy"
  | "bridge_low_memory"
  | "bridge_unauthorized"
  | "bridge_not_configured"
  | "bridge_empty_output"
  | "bridge_timeout"
  | "bridge_failed";

/** Typed bridge failure. `code` doubles as the safe diagnostic code. */
export class BridgeError extends Error {
  readonly code: BridgeErrorCode;
  readonly statusCode: number;
  constructor(code: BridgeErrorCode, statusCode = 503) {
    super(code);
    this.name = "BridgeError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/** Plain EN/TR copy for the offline case (also in lib/ui-copy.ts). */
export const BRIDGE_OFFLINE_COPY = {
  en: "Your Mac mini looks asleep or offline — I couldn't reach it.",
  tr: "Mac mini'n uykuda ya da çevrimdışı görünüyor — ona ulaşamadım.",
} as const;

export type BridgeHealth = {
  online: boolean;
  checkedAt: number;
  version?: string;
  freeMemMb?: number;
  running?: number;
  engines?: Partial<
    Record<BridgeEngine, { installed: boolean; version: string | null }>
  >;
  error?: BridgeErrorCode;
};

type BridgeConfig = { url: string; secret: string; ownerEmail: string };

function readConfig(
  env: Record<string, string | undefined> = process.env
): BridgeConfig | null {
  const url = (env.MAC_BRIDGE_URL ?? "").trim().replace(/\/+$/, "");
  const secret = (env.MAC_BRIDGE_SECRET ?? "").trim();
  const ownerEmail = (env.APP_OWNER_EMAIL ?? "").trim();
  if (!url || secret.length < 32 || !ownerEmail.includes("@")) {
    return null;
  }
  try {
    const parsed = new URL(url);
    const local =
      parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    // Only HTTPS leaves the machine; plain HTTP is allowed for loopback only.
    if (
      parsed.protocol !== "https:" &&
      !(local && parsed.protocol === "http:")
    ) {
      return null;
    }
  } catch {
    return null;
  }
  return { url, secret, ownerEmail };
}

/** MAC_BRIDGE_URL + MAC_BRIDGE_SECRET (+ owner) are present and well-formed. */
export function isHttpBridgeConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return readConfig(env) !== null;
}

const HEALTH_TTL_MS = 30_000;
const HEALTH_TIMEOUT_MS = 4000;
let healthCache: BridgeHealth | null = null;

/** Last known health without a network call (null = never checked). */
export function cachedBridgeHealth(): BridgeHealth | null {
  if (healthCache && Date.now() - healthCache.checkedAt < HEALTH_TTL_MS) {
    return healthCache;
  }
  return null;
}

export function resetBridgeHealthCacheForTests() {
  healthCache = null;
}

/** DNS / connect / timeout / tunnel 5xx without a daemon JSON body = offline. */
function isOfflineError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return true;
  }
  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return true;
  }
  const cause = (error as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === "string" ? cause.code : "";
  return (
    error.name === "TypeError" ||
    /^(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_)/.test(
      code
    )
  );
}

async function signedFetch(
  config: BridgeConfig,
  method: "GET" | "POST",
  pathname: string,
  body: Record<string, unknown> | null,
  timeoutMs: number,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const raw = body ? JSON.stringify(body) : "";
  const headers = {
    ...bridgeAuthHeaders(config.secret, { method, path: pathname, body: raw }),
    ...(body ? { "Content-Type": "application/json" } : {}),
  };
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal
    ? AbortSignal.any([opts.signal, timeout])
    : timeout;
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(`${config.url}${pathname}`, {
      method,
      headers,
      body: body ? raw : undefined,
      signal,
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    if (opts.signal?.aborted) {
      throw error;
    }
    if (isOfflineError(error)) {
      throw new BridgeError(
        timeout.aborted ? "bridge_timeout" : "bridge_offline",
        timeout.aborted ? 504 : 503
      );
    }
    throw new BridgeError("bridge_failed", 502);
  }
  let json: Record<string, unknown> | null = null;
  try {
    const parsed = (await res.json()) as unknown;
    json =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

function errorForStatus(status: number, json: Record<string, unknown> | null) {
  const err = typeof json?.error === "string" ? json.error : "";
  if (status === 401) {
    return new BridgeError("bridge_unauthorized", 401);
  }
  if (status === 429 || err === "busy") {
    return new BridgeError("bridge_busy", 429);
  }
  if (err === "low_memory") {
    return new BridgeError("bridge_low_memory", 503);
  }
  // Tunnel says the origin is down (cloudflared 502/530, Funnel 502/503/504)
  // and there is no daemon JSON body: the Mac is asleep or offline.
  if (!json || [502, 503, 504, 521, 522, 523, 530].includes(status)) {
    return new BridgeError("bridge_offline", 503);
  }
  return new BridgeError("bridge_failed", status >= 400 ? status : 502);
}

/** Signed `GET /health`, 4 s timeout, cached ~30 s (online or offline). */
export async function bridgeHealth(
  opts: {
    force?: boolean;
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
  } = {}
): Promise<BridgeHealth> {
  const config = readConfig(opts.env);
  if (!config) {
    return {
      online: false,
      checkedAt: Date.now(),
      error: "bridge_not_configured",
    };
  }
  if (!opts.force) {
    const cached = cachedBridgeHealth();
    if (cached) {
      return cached;
    }
  }
  let result: BridgeHealth;
  try {
    const { status, json } = await signedFetch(
      config,
      "GET",
      "/health",
      null,
      HEALTH_TIMEOUT_MS,
      { fetchImpl: opts.fetchImpl }
    );
    if (status !== 200 || json?.ok !== true) {
      result = {
        online: false,
        checkedAt: Date.now(),
        error: errorForStatus(status, json).code,
      };
    } else {
      result = {
        online: true,
        checkedAt: Date.now(),
        version:
          typeof json.version === "string"
            ? json.version.slice(0, 40)
            : undefined,
        freeMemMb:
          typeof json.freeMemMb === "number" ? json.freeMemMb : undefined,
        running: typeof json.running === "number" ? json.running : undefined,
        engines: sanitizeEngines(json.engines),
      };
    }
  } catch (error) {
    result = {
      online: false,
      checkedAt: Date.now(),
      error: error instanceof BridgeError ? error.code : "bridge_offline",
    };
  }
  healthCache = result;
  return result;
}

function sanitizeEngines(raw: unknown): BridgeHealth["engines"] {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const out: NonNullable<BridgeHealth["engines"]> = {};
  for (const engine of ["claude", "codex", "agy"] as const) {
    const e = (raw as Record<string, unknown>)[engine] as
      | { installed?: unknown; version?: unknown }
      | undefined;
    if (e) {
      out[engine] = {
        installed: e.installed === true,
        version:
          typeof e.version === "string"
            ? redactBridgeLog(e.version).slice(0, 60)
            : null,
      };
    }
  }
  return out;
}

export type BridgeRunResult = {
  engine: BridgeEngine;
  model: string;
  text: string;
  durationMs: number;
  exitCode: number;
};

/**
 * Signed `POST /run`. Skips the network quickly when the cached health says
 * the Mac is offline. Throws a typed BridgeError; never returns secrets.
 */
export async function bridgeRun(
  input: {
    engine: BridgeEngine;
    model?: string;
    prompt: string;
    system?: string;
    timeoutSec?: number;
    signal?: AbortSignal;
  },
  opts: {
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
  } = {}
): Promise<BridgeRunResult> {
  const config = readConfig(opts.env);
  if (!config) {
    throw new BridgeError("bridge_not_configured", 503);
  }
  const model = input.model ?? BRIDGE_DEFAULT_MODEL[input.engine];
  if (!isAllowedBridgeModel(input.engine, model)) {
    throw new BridgeError("bridge_failed", 400);
  }
  const cached = cachedBridgeHealth();
  if (cached && !cached.online && cached.error === "bridge_offline") {
    throw new BridgeError("bridge_offline", 503);
  }
  const timeoutSec = Math.max(
    5,
    Math.min(
      BRIDGE_MAX_TIMEOUT_SEC,
      input.timeoutSec ?? BRIDGE_DEFAULT_TIMEOUT_SEC
    )
  );
  let status: number;
  let json: Record<string, unknown> | null;
  try {
    ({ status, json } = await signedFetch(
      config,
      "POST",
      "/run",
      {
        ownerEmail: config.ownerEmail,
        engine: input.engine,
        model,
        prompt: input.prompt.slice(-BRIDGE_MAX_PROMPT_CHARS),
        ...(input.system
          ? { system: input.system.slice(0, BRIDGE_MAX_SYSTEM_CHARS) }
          : {}),
        timeoutSec,
      },
      (timeoutSec + 15) * 1000,
      { signal: input.signal, fetchImpl: opts.fetchImpl }
    ));
  } catch (error) {
    if (error instanceof BridgeError && error.code === "bridge_offline") {
      healthCache = {
        online: false,
        checkedAt: Date.now(),
        error: "bridge_offline",
      };
    }
    throw error;
  }
  if (status !== 200 || !json) {
    const err = errorForStatus(status, json);
    if (err.code === "bridge_offline") {
      healthCache = {
        online: false,
        checkedAt: Date.now(),
        error: "bridge_offline",
      };
    }
    throw err;
  }
  if (json.ok !== true || typeof json.text !== "string" || !json.text.trim()) {
    const code =
      json.error === "empty_output"
        ? "bridge_empty_output"
        : json.error === "timeout"
          ? "bridge_timeout"
          : "bridge_failed";
    throw new BridgeError(code, code === "bridge_timeout" ? 504 : 502);
  }
  return {
    engine: input.engine,
    model,
    text: json.text,
    durationMs: typeof json.durationMs === "number" ? json.durationMs : 0,
    exitCode: typeof json.exitCode === "number" ? json.exitCode : 0,
  };
}
