import {
  createPublicKey,
  type JsonWebKey,
  timingSafeEqual,
  verify as verifySignature,
} from "node:crypto";

/**
 * Auth for machine-to-machine calls: Cloud Scheduler → /api/cron/tick and
 * Cloud Tasks → /api/tasks/run (D3).
 *
 * Accepted:
 * 1. `Authorization: Bearer <CRON_SECRET>` (timing-safe compare), or
 * 2. a Google-signed OIDC ID token (RS256, Google JWKS) whose `aud` is one of
 *    `INTERNAL_OIDC_AUDIENCES` (comma-separated, normally the service URL and
 *    the full endpoint URLs) and whose `email` is `INTERNAL_OIDC_INVOKER_EMAIL`
 *    (the Scheduler / Tasks service account), with `email_verified`.
 *
 * Cloud Run's own IAM check (no unauthenticated access) runs before this;
 * this check is the app's second, independent gate.
 */

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
const CLOCK_SKEW_SECONDS = 60;

type Jwk = JsonWebKey & { kid?: string; alg?: string };

let jwksCache: { keys: Jwk[]; fetchedAtMs: number } | null = null;

async function loadGoogleJwks(fetcher: typeof fetch): Promise<Jwk[]> {
  const now = Date.now();
  if (jwksCache && now - jwksCache.fetchedAtMs < 60 * 60 * 1000) {
    return jwksCache.keys;
  }
  const res = await fetcher(GOOGLE_JWKS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`google_jwks_${res.status}`);
  }
  const json = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(json.keys) ? json.keys : [];
  jwksCache = { keys, fetchedAtMs: now };
  return keys;
}

export function clearJwksCacheForTests() {
  jwksCache = null;
}

export type InternalAuthResult =
  | { ok: true; via: "cron_secret" | "google_oidc" }
  | { ok: false; reason: string };

function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function secretMatches(token: string, secret: string | undefined): boolean {
  if (!secret || secret.length < 16) {
    return false;
  }
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function decodePart<T>(part: string): T | null {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export async function verifyGoogleIdToken(
  token: string,
  opts: {
    audiences: string[];
    invokerEmail: string;
    fetcher?: typeof fetch;
    nowSeconds?: number;
    jwks?: Jwk[];
  }
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "not_a_jwt" };
  }
  const header = decodePart<{ alg?: string; kid?: string }>(parts[0]);
  const claims = decodePart<{
    iss?: string;
    aud?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(parts[1]);
  if (!header || !claims || header.alg !== "RS256" || !header.kid) {
    return { ok: false, reason: "bad_header" };
  }
  const keys = opts.jwks ?? (await loadGoogleJwks(opts.fetcher ?? fetch));
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    return { ok: false, reason: "unknown_key" };
  }
  const valid = verifySignature(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    createPublicKey({ key: jwk, format: "jwk" }),
    Buffer.from(parts[2], "base64url")
  );
  if (!valid) {
    return { ok: false, reason: "bad_signature" };
  }
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!claims.iss || !GOOGLE_ISSUERS.has(claims.iss)) {
    return { ok: false, reason: "bad_issuer" };
  }
  if (!claims.aud || !opts.audiences.includes(claims.aud)) {
    return { ok: false, reason: "bad_audience" };
  }
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS < now) {
    return { ok: false, reason: "expired" };
  }
  if (typeof claims.iat === "number" && claims.iat - CLOCK_SKEW_SECONDS > now) {
    return { ok: false, reason: "not_yet_valid" };
  }
  if (
    !claims.email_verified ||
    !opts.invokerEmail ||
    claims.email !== opts.invokerEmail
  ) {
    return { ok: false, reason: "bad_invoker" };
  }
  return { ok: true };
}

export async function authorizeInternalCall(
  request: Request,
  opts?: {
    env?: Record<string, string | undefined>;
    fetcher?: typeof fetch;
    jwks?: Jwk[];
    nowSeconds?: number;
  }
): Promise<InternalAuthResult> {
  const env = opts?.env ?? process.env;
  const token = bearer(request);
  if (!token) {
    return { ok: false, reason: "missing_token" };
  }
  if (secretMatches(token, env.CRON_SECRET)) {
    return { ok: true, via: "cron_secret" };
  }
  const audiences = (env.INTERNAL_OIDC_AUDIENCES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const invokerEmail = (env.INTERNAL_OIDC_INVOKER_EMAIL ?? "").trim();
  if (audiences.length === 0 || !invokerEmail) {
    return { ok: false, reason: "oidc_not_configured" };
  }
  try {
    const verified = await verifyGoogleIdToken(token, {
      audiences,
      invokerEmail,
      fetcher: opts?.fetcher,
      jwks: opts?.jwks,
      nowSeconds: opts?.nowSeconds,
    });
    return verified.ok
      ? { ok: true, via: "google_oidc" }
      : { ok: false, reason: verified.reason };
  } catch {
    return { ok: false, reason: "oidc_verify_failed" };
  }
}
