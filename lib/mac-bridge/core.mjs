// Shared, dependency-free core of the Mac mini bridge (Phase 5).
//
// Plain ESM JavaScript (node: built-ins only) so the SAME module runs inside
// the launchd daemon (`bridge/mac-bridge-server.mjs`, plain `node`, no build
// step) and inside the Next.js app (`lib/mac-bridge/policy.ts`,
// `lib/mac-bridge/http-bridge.ts`). The bridge enforces these rules again
// locally; the server's decision is never trusted alone.

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/** Global agent limit on the 8 GB Mac mini (BRIDGE_AND_DESKTOP_SPEC §5). */
export const MAX_CONCURRENT_MAC_AGENTS = 2;
export const MAX_CONCURRENT_MAC_BUILDS = 1;
/** Reclaimable + free RAM floor before any CLI agent may start. */
export const MIN_FREE_RAM_MB = 1200;

/** Bridge request limits. */
export const BRIDGE_MAX_SKEW_MS = 60_000;
export const BRIDGE_NONCE_TTL_MS = 5 * 60_000;
export const BRIDGE_MAX_BODY_BYTES = 64 * 1024;
export const BRIDGE_MAX_PROMPT_CHARS = 20_000;
export const BRIDGE_MAX_SYSTEM_CHARS = 8000;
export const BRIDGE_MAX_TIMEOUT_SEC = 180;
export const BRIDGE_DEFAULT_TIMEOUT_SEC = 120;
export const BRIDGE_MAX_QUEUE = 2;

/** @typedef {"claude" | "codex" | "agy"} BridgeEngine */

/**
 * Server-side model allowlist per engine. A prompt can never make the bridge
 * start an arbitrary model: only these exact ids are accepted.
 * - claude: aliases from `claude --help` (2.1.332).
 * - codex: GPT ids on the owner's ChatGPT plan (`~/.codex/config.toml` default
 *   is the Terra id; GPT-6.2 Terra does not exist on this Codex install).
 * - agy: ids from `agy models` (1.5.20); `gemini-4-neon` alone is not a valid id.
 * @type {Readonly<Record<BridgeEngine, readonly string[]>>}
 */
export const BRIDGE_ENGINE_MODELS = Object.freeze({
  claude: Object.freeze(["sonnet", "opus", "haiku"]),
  codex: Object.freeze(["gpt-6.1-terra", "gpt-6.2-sol"]),
  agy: Object.freeze([
    "gemini-4-neon-high",
    "gemini-4-neon-medium",
    "gemini-4-hydrogen-medium",
  ]),
});

/** @type {Readonly<Record<BridgeEngine, string>>} */
export const BRIDGE_DEFAULT_MODEL = Object.freeze({
  claude: "sonnet",
  codex: "gpt-6.1-terra",
  agy: "gemini-4-neon-high",
});

/** @param {unknown} engine @returns {engine is BridgeEngine} */
export function isBridgeEngine(engine) {
  return engine === "claude" || engine === "codex" || engine === "agy";
}

/** @param {unknown} engine @param {unknown} model */
export function isAllowedBridgeModel(engine, model) {
  return (
    isBridgeEngine(engine) &&
    typeof model === "string" &&
    BRIDGE_ENGINE_MODELS[engine].includes(model)
  );
}

const SECRET_TOKEN_REGEX =
  /\b(?:sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-zA-Z0-9]{16,}|github_pat_[a-zA-Z0-9_]{16,}|tskey-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|vcst_[a-zA-Z0-9_-]{12,}|ya29\.[0-9A-Za-z_.-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/g;

/** Redacts token-shaped secrets from anything the bridge logs or returns. */
export function redactBridgeLog(/** @type {string} */ raw) {
  return String(raw ?? "").replace(SECRET_TOKEN_REGEX, "[REDACTED]");
}

/** Parses macOS `vm_stat` output into reclaimable + free RAM in MB. */
export function parseVmStatFreeMb(/** @type {string} */ vmStatOutput) {
  const pageMatch = vmStatOutput.match(/page size of (\d+) bytes/i);
  const pageSize = pageMatch
    ? Number.parseInt(pageMatch[1] ?? "16384", 10)
    : 16_384;
  /** @param {RegExp} label */
  const readPages = (label) => {
    const m = vmStatOutput.match(label);
    return m ? Number.parseInt((m[1] ?? "0").replace(/\D/g, ""), 10) : 0;
  };
  const freePages =
    readPages(/Pages free:\s+(\d+)/i) +
    readPages(/Pages speculative:\s+(\d+)/i) +
    readPages(/Pages inactive:\s+(\d+)/i) +
    readPages(/Pages purgeable:\s+(\d+)/i);
  return Math.round((freePages * pageSize) / (1024 * 1024));
}

// ---------------------------------------------------------------------------
// Request signing (shared by the daemon, the app client, the preview
// self-test endpoint and the acceptance script).
// ---------------------------------------------------------------------------

export function sha256Hex(/** @type {string | Uint8Array} */ body) {
  return createHash("sha256").update(body).digest("hex");
}

/**
 * `${ts}\n${nonce}\n${METHOD}\n${path}\n${sha256hex(body)}`
 * @param {{ timestamp: string; nonce: string; method: string; path: string; body: string | Uint8Array }} input
 */
export function bridgeSigningString(input) {
  return `${input.timestamp}\n${input.nonce}\n${input.method.toUpperCase()}\n${input.path}\n${sha256Hex(input.body)}`;
}

/**
 * @param {string} secret
 * @param {{ timestamp: string; nonce: string; method: string; path: string; body: string | Uint8Array }} input
 */
export function signBridgeRequest(secret, input) {
  return createHmac("sha256", secret)
    .update(bridgeSigningString(input))
    .digest("hex");
}

/**
 * Headers for one signed request. `timestamp` is Unix milliseconds.
 * @param {string} secret
 * @param {{ method: string; path: string; body: string; nowMs?: number; nonce?: string }} input
 */
export function bridgeAuthHeaders(secret, input) {
  const timestamp = String(Math.floor(input.nowMs ?? Date.now()));
  const nonce = input.nonce ?? randomBytes(18).toString("base64url");
  return {
    "X-Bridge-Timestamp": timestamp,
    "X-Bridge-Nonce": nonce,
    "X-Bridge-Signature": signBridgeRequest(secret, {
      timestamp,
      nonce,
      method: input.method,
      path: input.path,
      body: input.body,
    }),
  };
}

/** In-memory replay cache (5 minutes, bounded). */
export class NonceCache {
  constructor(ttlMs = BRIDGE_NONCE_TTL_MS, maxEntries = 20_000) {
    /** @type {Map<string, number>} */
    this.seen = new Map();
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }
  /** Returns true when the nonce is fresh (and records it). */
  claim(/** @type {string} */ nonce, nowMs = Date.now()) {
    for (const [key, expires] of this.seen) {
      if (expires > nowMs && this.seen.size < this.maxEntries) {
        break;
      }
      this.seen.delete(key);
    }
    const existing = this.seen.get(nonce);
    if (existing !== undefined && existing > nowMs) {
      return false;
    }
    this.seen.set(nonce, nowMs + this.ttlMs);
    return true;
  }
}

/** @param {unknown} value */
function headerValue(value) {
  if (Array.isArray(value)) {
    return typeof value[0] === "string" ? value[0] : "";
  }
  return typeof value === "string" ? value : "";
}

/**
 * Verifies one signed request. Never returns secret material; the reason is
 * for server-side logs only (clients always get a bare 401).
 * @param {{
 *   secret: string;
 *   method: string;
 *   path: string;
 *   body: string | Uint8Array;
 *   headers: Record<string, unknown> | { get(name: string): string | null };
 *   nonces: NonceCache;
 *   nowMs?: number;
 * }} input
 * @returns {{ ok: true } | { ok: false; reason: "missing" | "skew" | "signature" | "replay" }}
 */
export function verifyBridgeRequest(input) {
  /** @param {string} name */
  const get = (name) => {
    const h = /** @type {any} */ (input.headers);
    if (typeof h.get === "function") {
      return h.get(name) ?? "";
    }
    return headerValue(h[name.toLowerCase()] ?? h[name]);
  };
  const timestamp = get("x-bridge-timestamp").trim();
  const nonce = get("x-bridge-nonce").trim();
  const signature = get("x-bridge-signature").trim().toLowerCase();
  if (
    !(input.secret && timestamp && nonce && signature) ||
    !/^\d{10,16}$/.test(timestamp) ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(nonce) ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    return { ok: false, reason: "missing" };
  }
  const nowMs = input.nowMs ?? Date.now();
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > BRIDGE_MAX_SKEW_MS) {
    return { ok: false, reason: "skew" };
  }
  const expected = Buffer.from(
    signBridgeRequest(input.secret, {
      timestamp,
      nonce,
      method: input.method,
      path: input.path,
      body: input.body,
    }),
    "hex"
  );
  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "signature" };
  }
  // Claim the nonce only after the signature is valid, so unsigned junk
  // cannot fill the cache.
  if (!input.nonces.claim(nonce, nowMs)) {
    return { ok: false, reason: "replay" };
  }
  return { ok: true };
}

/** Case-insensitive owner email comparison. */
export function sameOwnerEmail(
  /** @type {unknown} */ a,
  /** @type {unknown} */ b
) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    a.trim().length > 3 &&
    a.trim().toLowerCase() === b.trim().toLowerCase()
  );
}
