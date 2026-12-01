import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { ensureParitySchema } from "@/lib/db/ensure-parity-schema";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";

/**
 * Secret vault, version 2 (REDESIGN_PLAN §6.2, A4.7, A4.8).
 *
 * - AES-256-GCM. The key comes ONLY from `SECRET_VAULT_KEY` (≥ 32 chars).
 *   There is no fall-back to `AUTH_SECRET`: with only AUTH_SECRET set the
 *   vault reports "not configured".
 * - Every ciphertext is bound to its owner and its name (GCM additional
 *   data), so a row moved to another user or renamed fails to open.
 * - Every row carries `keyVersion` (a fingerprint of the key that sealed it,
 *   never the key). Rotation: put the old key in
 *   `SECRET_VAULT_KEY_PREVIOUS`, the new one in `SECRET_VAULT_KEY`, run the
 *   rotation job; every row is re-sealed under the new key and the previous
 *   key can then be removed.
 * - Legacy rows (sealed by the pre-Phase-4 vault, whose key could be derived
 *   from AUTH_SECRET) are readable only to upgrade them — lazily on first
 *   read or by the rotation job — and only while SECRET_VAULT_KEY is set.
 *   They are re-sealed under SECRET_VAULT_KEY immediately.
 * - Tools refer to secrets by NAME; the value is substituted at the call
 *   boundary by `withVaultSecret` (lib/vault/secret-use.ts), which also writes
 *   the `VaultUseLog` row and scrubs the value from anything returned.
 */

export type VaultErrorCode =
  | "vault_key_missing"
  | "vault_integrity_failed"
  | "vault_invalid_input"
  | "vault_unavailable";

export class VaultError extends Error {
  readonly code: VaultErrorCode;
  constructor(code: VaultErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type VaultSecretKind = "oauth" | "site_login" | "connector";

export type VaultSecretMetadata = {
  id: string;
  name: string;
  provider: string;
  /** Phase 4 fields (absent only on hand-written test doubles). */
  kind?: VaultSecretKind;
  keyHint: string;
  keyVersion?: string;
  lastUsedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VaultRotationResult = {
  total: number;
  rotated: number;
  alreadyCurrent: number;
  failed: number;
  keyVersion: string;
};

export interface SecretVaultStore {
  upsertSecret: (opts: {
    userId: string;
    name: string;
    provider?: string;
    kind?: VaultSecretKind;
    plaintext: string;
  }) => Promise<VaultSecretMetadata>;
  listSecrets: (userId: string) => Promise<VaultSecretMetadata[]>;
  deleteSecret: (opts: { userId: string; name: string }) => Promise<boolean>;
  /**
   * Server-only. Callers that hand a value to a tool must go through
   * `withVaultSecret`, which logs the use and scrubs the result.
   */
  resolveSecret: (opts: {
    userId: string;
    name: string;
  }) => Promise<string | null>;
  /** Re-seal every row (all users) under the current key. */
  rotateAll?: () => Promise<VaultRotationResult>;
}

export const LEGACY_KEY_VERSION = "legacy";
const MIN_KEY_CHARS = 32;

type DerivedKey = { key: Buffer; version: string };
export type VaultKeyring = { current: DerivedKey; previous: DerivedKey | null };

function cleanKey(raw: string | undefined | null): string {
  const value = (raw ?? "").trim();
  return value === "****" ? "" : value;
}

function deriveV2(raw: string): DerivedKey {
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(raw, "utf8"),
      Buffer.from("gpa-secret-vault-v2", "utf8"),
      Buffer.from("aes-256-gcm:secret", "utf8"),
      32
    )
  );
  const version = `k2-${createHmac("sha256", key)
    .update("gpa-vault-key-id", "utf8")
    .digest("hex")
    .slice(0, 10)}`;
  return { key, version };
}

/** Pre-Phase-4 derivation: only ever used to upgrade a legacy row. */
function deriveLegacyV1(raw: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(raw, "utf8"),
      Buffer.from("assistant-parity-vault-v1", "utf8"),
      Buffer.from("aes-256-gcm", "utf8"),
      32
    )
  );
}

/**
 * The vault's keys. `masterKey` / `previousKey` override the environment
 * (tests, rotation scripts). AUTH_SECRET is never consulted here.
 */
export function getVaultKeyring(opts?: {
  masterKey?: string;
  previousKey?: string;
  env?: Record<string, string | undefined>;
}): VaultKeyring | null {
  const env = opts?.env ?? process.env;
  const current = cleanKey(opts?.masterKey ?? env.SECRET_VAULT_KEY);
  if (current.length < MIN_KEY_CHARS) {
    return null;
  }
  const previous = cleanKey(opts?.previousKey ?? env.SECRET_VAULT_KEY_PREVIOUS);
  return {
    current: deriveV2(current),
    previous:
      previous.length >= MIN_KEY_CHARS && previous !== current
        ? deriveV2(previous)
        : null,
  };
}

export function isVaultConfigured(rawKey?: string): boolean {
  return getVaultKeyring(rawKey ? { masterKey: rawKey } : undefined) !== null;
}

export type VaultStatus = "ready" | "not_configured";

export function vaultStatus(env?: Record<string, string | undefined>): {
  status: VaultStatus;
  keyVersion: string | null;
  rotationPending: boolean;
} {
  const ring = getVaultKeyring({ env });
  return {
    status: ring ? "ready" : "not_configured",
    keyVersion: ring?.current.version ?? null,
    rotationPending: Boolean(ring?.previous),
  };
}

function requireKeyring(opts?: {
  masterKey?: string;
  previousKey?: string;
}): VaultKeyring {
  const ring = getVaultKeyring(opts);
  if (!ring) {
    throw new VaultError(
      "vault_key_missing",
      "SECRET_VAULT_KEY must be set (at least 32 characters)"
    );
  }
  return ring;
}

export function normalizeSecretName(name: string): string {
  return name.trim().toUpperCase();
}

function aadV2(userId: string, name: string): Buffer {
  return Buffer.from(
    `gpa-vault-v2\u0000${userId}\u0000${normalizeSecretName(name)}`,
    "utf8"
  );
}

function aadV1(userId: string, name: string): Buffer {
  return Buffer.from(`${userId}:${normalizeSecretName(name)}`, "utf8");
}

export function maskSecretHint(plaintext: string): string {
  if (plaintext.length <= 4) {
    return "••••";
  }
  return `••••${plaintext.slice(-4)}`;
}

export function defaultKindFor(
  provider: string,
  name: string
): VaultSecretKind {
  const p = provider.trim().toLowerCase();
  if (p === "site_login" || p === "site-login") {
    return "site_login";
  }
  if (p === "google" || /OAUTH|ACCESS_TOKEN|REFRESH_TOKEN/i.test(name)) {
    return "oauth";
  }
  return "connector";
}

export type SealedSecret = {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyHint: string;
  keyVersion: string;
};

export function encryptSecretPayload({
  userId,
  name,
  plaintext,
  masterKey,
  kind,
}: {
  userId: string;
  name: string;
  plaintext: string;
  masterKey?: string;
  kind?: VaultSecretKind;
}): SealedSecret {
  if (!userId.trim() || !name.trim() || !plaintext) {
    throw new VaultError("vault_invalid_input", "Invalid secret input");
  }
  const { current } = requireKeyring({ masterKey });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", current.key, iv);
  cipher.setAAD(aadV2(userId, name));
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    // Site-login hints show no characters of the password.
    keyHint: kind === "site_login" ? "••••••" : maskSecretHint(plaintext),
    keyVersion: current.version,
  };
}

function tryOpen(
  key: Buffer,
  aad: Buffer,
  sealed: { ciphertext: string; iv: string; authTag: string }
): string | null {
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(sealed.iv, "base64")
    );
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(sealed.authTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(sealed.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export type OpenedSecret = {
  plaintext: string;
  /** Which key opened it: re-seal unless "current". */
  via: "current" | "previous" | "legacy";
};

/**
 * Open a sealed row. Current key first; the previous key during rotation; the
 * legacy derivation only for rows written before Phase 4 (keyVersion null /
 * "legacy") and only while SECRET_VAULT_KEY is configured.
 */
export function openSecretPayload(opts: {
  userId: string;
  name: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion?: string | null;
  masterKey?: string;
  previousKey?: string;
  env?: Record<string, string | undefined>;
}): OpenedSecret {
  const ring = requireKeyring({
    masterKey: opts.masterKey,
    previousKey: opts.previousKey,
  });
  const env = opts.env ?? process.env;
  const sealed = opts;
  const v2 = aadV2(opts.userId, opts.name);
  const isLegacy = !opts.keyVersion || opts.keyVersion === LEGACY_KEY_VERSION;

  if (!isLegacy) {
    const fromCurrent = tryOpen(ring.current.key, v2, sealed);
    if (fromCurrent !== null) {
      return { plaintext: fromCurrent, via: "current" };
    }
    if (ring.previous) {
      const fromPrevious = tryOpen(ring.previous.key, v2, sealed);
      if (fromPrevious !== null) {
        return { plaintext: fromPrevious, via: "previous" };
      }
    }
    throw new VaultError(
      "vault_integrity_failed",
      "Secret failed authenticity verification"
    );
  }

  // Legacy upgrade path: old derivation, old binding. Candidates are the
  // vault keys and — for rows the old code sealed when SECRET_VAULT_KEY was
  // absent — AUTH_SECRET. Reached only when SECRET_VAULT_KEY is set (above).
  const raws = [
    cleanKey(opts.masterKey ?? env.SECRET_VAULT_KEY),
    cleanKey(opts.previousKey ?? env.SECRET_VAULT_KEY_PREVIOUS),
    cleanKey(env.AUTH_SECRET),
  ].filter((r, i, all) => r.length >= MIN_KEY_CHARS && all.indexOf(r) === i);
  for (const raw of raws) {
    const opened = tryOpen(
      deriveLegacyV1(raw),
      aadV1(opts.userId, opts.name),
      sealed
    );
    if (opened !== null) {
      return { plaintext: opened, via: "legacy" };
    }
  }
  throw new VaultError(
    "vault_integrity_failed",
    "Secret failed authenticity verification"
  );
}

/** Compatibility helper: open and return only the value. */
export function decryptSecretPayload(opts: {
  userId: string;
  name: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion?: string | null;
  masterKey?: string;
  previousKey?: string;
}): string {
  return openSecretPayload({
    keyVersion: opts.keyVersion ?? null,
    ...opts,
  }).plaintext;
}

/**
 * Seal a short-lived staged value (vault "store login" approval). Bound to the
 * user, the target name and the approval request, so it opens nowhere else.
 */
export function sealStaged(opts: {
  userId: string;
  name: string;
  requestId: string;
  plaintext: string;
  masterKey?: string;
}): string {
  const sealed = encryptSecretPayload({
    userId: opts.userId,
    name: `STAGED:${opts.requestId}:${normalizeSecretName(opts.name)}`,
    plaintext: opts.plaintext,
    masterKey: opts.masterKey,
    kind: "site_login",
  });
  return JSON.stringify({
    c: sealed.ciphertext,
    i: sealed.iv,
    t: sealed.authTag,
    v: sealed.keyVersion,
  });
}

export function openStaged(opts: {
  userId: string;
  name: string;
  requestId: string;
  sealed: string;
  masterKey?: string;
}): string {
  let parsed: { c?: string; i?: string; t?: string; v?: string };
  try {
    parsed = JSON.parse(opts.sealed) as typeof parsed;
  } catch {
    throw new VaultError("vault_integrity_failed", "Staged value unreadable");
  }
  return openSecretPayload({
    userId: opts.userId,
    name: `STAGED:${opts.requestId}:${normalizeSecretName(opts.name)}`,
    ciphertext: String(parsed.c ?? ""),
    iv: String(parsed.i ?? ""),
    authTag: String(parsed.t ?? ""),
    keyVersion: String(parsed.v ?? "k2"),
    masterKey: opts.masterKey,
  }).plaintext;
}

/** Keyed fingerprint of a value (for an approval digest; not reversible). */
export function secretFingerprint(value: string, masterKey?: string): string {
  const { current } = requireKeyring({ masterKey });
  return createHmac("sha256", current.key)
    .update(`fingerprint\u0000${value}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

// ---------------------------------------------------------------------------
// In-memory store
// ---------------------------------------------------------------------------

type StoredRow = VaultSecretMetadata & {
  userId: string;
  ciphertext: string;
  iv: string;
  authTag: string;
};

function toPublicMetadata(row: StoredRow): VaultSecretMetadata {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    kind: row.kind,
    keyHint: row.keyHint,
    keyVersion: row.keyVersion,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export type InMemoryVaultStore = SecretVaultStore & {
  rotateAll: () => Promise<VaultRotationResult>;
  /** Tests only: raw rows (ciphertext), to tamper with or move. */
  _rows: Map<string, StoredRow>;
};

export function createInMemoryVaultStore(
  masterKey?: string,
  opts?: { previousKey?: string }
): InMemoryVaultStore {
  const rows = new Map<string, StoredRow>();
  const mapKey = (userId: string, name: string) =>
    `${userId}:${normalizeSecretName(name)}`;
  const keys = () => ({ masterKey, previousKey: opts?.previousKey });

  const reseal = (row: StoredRow, plaintext: string) => {
    const sealed = encryptSecretPayload({
      userId: row.userId,
      name: row.name,
      plaintext,
      masterKey,
      kind: row.kind,
    });
    row.ciphertext = sealed.ciphertext;
    row.iv = sealed.iv;
    row.authTag = sealed.authTag;
    row.keyVersion = sealed.keyVersion;
  };

  /** Errors become rejections, like the Postgres store (never sync throws). */
  const settle = <T>(fn: () => T): Promise<T> => {
    try {
      return Promise.resolve(fn());
    } catch (err) {
      return Promise.reject(err);
    }
  };

  return {
    _rows: rows,
    upsertSecret: ({ userId, name, provider = "custom", kind, plaintext }) =>
      settle(() => {
        const trimmedName = normalizeSecretName(name);
        const resolvedKind = kind ?? defaultKindFor(provider, trimmedName);
        const sealed = encryptSecretPayload({
          userId,
          name: trimmedName,
          plaintext,
          masterKey,
          kind: resolvedKind,
        });
        const existing = rows.get(mapKey(userId, trimmedName));
        const now = new Date().toISOString();
        const stored: StoredRow = {
          id: existing?.id ?? randomUUID(),
          userId,
          name: trimmedName,
          provider: provider.trim() || "custom",
          kind: resolvedKind,
          ciphertext: sealed.ciphertext,
          iv: sealed.iv,
          authTag: sealed.authTag,
          keyHint: sealed.keyHint,
          keyVersion: sealed.keyVersion,
          lastUsedAt: existing?.lastUsedAt ?? null,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        rows.set(mapKey(userId, trimmedName), stored);
        return toPublicMetadata(stored);
      }),
    listSecrets(userId) {
      return Promise.resolve(
        [...rows.values()]
          .filter((row) => row.userId === userId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(toPublicMetadata)
      );
    },
    deleteSecret({ userId, name }) {
      return Promise.resolve(rows.delete(mapKey(userId, name)));
    },
    resolveSecret: ({ userId, name }) =>
      settle(() => {
        const found = rows.get(mapKey(userId, name));
        if (!found) {
          return null;
        }
        // The row's own userId/name bind the ciphertext: a row moved under
        // another key or user fails here.
        const opened = openSecretPayload({
          userId,
          name: normalizeSecretName(name),
          ciphertext: found.ciphertext,
          iv: found.iv,
          authTag: found.authTag,
          keyVersion: found.keyVersion,
          ...keys(),
        });
        if (opened.via !== "current") {
          reseal(found, opened.plaintext);
        }
        found.lastUsedAt = new Date().toISOString();
        return opened.plaintext;
      }),
    rotateAll: () =>
      settle(() => {
        const ring = requireKeyring(keys());
        const result: VaultRotationResult = {
          total: rows.size,
          rotated: 0,
          alreadyCurrent: 0,
          failed: 0,
          keyVersion: ring.current.version,
        };
        for (const row of rows.values()) {
          if (row.keyVersion === ring.current.version) {
            result.alreadyCurrent += 1;
            continue;
          }
          try {
            const opened = openSecretPayload({
              userId: row.userId,
              name: row.name,
              ciphertext: row.ciphertext,
              iv: row.iv,
              authTag: row.authTag,
              keyVersion: row.keyVersion,
              ...keys(),
            });
            reseal(row, opened.plaintext);
            row.updatedAt = new Date().toISOString();
            result.rotated += 1;
          } catch {
            result.failed += 1;
          }
        }
        return result;
      }),
  };
}

// ---------------------------------------------------------------------------
// Postgres store
// ---------------------------------------------------------------------------

function getSql() {
  if (!process.env.POSTGRES_URL) {
    throw new VaultError("vault_unavailable", "POSTGRES_URL is not configured");
  }
  return getSharedPostgresClient(process.env.POSTGRES_URL);
}

function isMissingTable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as { code?: string }).code === "42P01" ||
      (error as { code?: string }).code === "42703")
  );
}

async function readySql() {
  const sql = getSql();
  await ensureParitySchema(sql);
  return sql;
}

function normalizeKind(raw: unknown): VaultSecretKind {
  return raw === "oauth" || raw === "site_login" ? raw : "connector";
}

function mapMetadata(row: Record<string, unknown>): VaultSecretMetadata {
  return {
    id: String(row.id),
    name: String(row.name),
    provider: String(row.provider),
    kind: normalizeKind(row.kind),
    keyHint: String(row.keyHint),
    keyVersion: row.keyVersion ? String(row.keyVersion) : LEGACY_KEY_VERSION,
    lastUsedAt: row.lastUsedAt
      ? new Date(row.lastUsedAt as string).toISOString()
      : null,
    createdAt: new Date(row.createdAt as string).toISOString(),
    updatedAt: new Date(row.updatedAt as string).toISOString(),
  };
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isMissingTable(error)) {
      throw new VaultError(
        "vault_unavailable",
        "VaultSecret table is not provisioned"
      );
    }
    throw error;
  }
}

export function createPostgresVaultStore(
  masterKey?: string,
  opts?: {
    previousKey?: string;
    sql?: ReturnType<typeof getSharedPostgresClient>;
  }
): SecretVaultStore {
  const keys = () => ({ masterKey, previousKey: opts?.previousKey });
  const sqlFor = async () => opts?.sql ?? (await readySql());

  const resealRow = async (
    sql: ReturnType<typeof getSharedPostgresClient>,
    row: { id: string; userId: string; name: string; kind: VaultSecretKind },
    plaintext: string,
    fromVersion: string | null
  ) => {
    const sealed = encryptSecretPayload({
      userId: row.userId,
      name: row.name,
      plaintext,
      masterKey,
      kind: row.kind,
    });
    // Conditional on the version we opened: a concurrent re-seal wins once.
    await sql`
      UPDATE "VaultSecret"
      SET "ciphertext" = ${sealed.ciphertext}, "iv" = ${sealed.iv},
          "authTag" = ${sealed.authTag}, "keyVersion" = ${sealed.keyVersion},
          "updatedAt" = now()
      WHERE "id" = ${row.id}
        AND "keyVersion" IS NOT DISTINCT FROM ${fromVersion}
    `;
  };

  return {
    upsertSecret({ userId, name, provider = "custom", kind, plaintext }) {
      return guard(async () => {
        const trimmedName = normalizeSecretName(name);
        const resolvedKind = kind ?? defaultKindFor(provider, trimmedName);
        const sealed = encryptSecretPayload({
          userId,
          name: trimmedName,
          plaintext,
          masterKey,
          kind: resolvedKind,
        });
        const sql = await sqlFor();
        const [row] = await sql`
          INSERT INTO "VaultSecret" ("id", "userId", "name", "provider", "kind", "ciphertext", "iv", "authTag", "keyHint", "keyVersion")
          VALUES (${randomUUID()}, ${userId}, ${trimmedName}, ${provider.trim() || "custom"}, ${resolvedKind}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.authTag}, ${sealed.keyHint}, ${sealed.keyVersion})
          ON CONFLICT ("userId", "name")
          DO UPDATE SET
            "provider" = EXCLUDED."provider",
            "kind" = EXCLUDED."kind",
            "ciphertext" = EXCLUDED."ciphertext",
            "iv" = EXCLUDED."iv",
            "authTag" = EXCLUDED."authTag",
            "keyHint" = EXCLUDED."keyHint",
            "keyVersion" = EXCLUDED."keyVersion",
            "updatedAt" = now()
          RETURNING "id", "name", "provider", "kind", "keyHint", "keyVersion", "lastUsedAt", "createdAt", "updatedAt"
        `;
        return mapMetadata(row);
      });
    },
    listSecrets(userId) {
      return guard(async () => {
        const sql = await sqlFor();
        const rows = await sql`
          SELECT "id", "name", "provider", "kind", "keyHint", "keyVersion", "lastUsedAt", "createdAt", "updatedAt"
          FROM "VaultSecret"
          WHERE "userId" = ${userId}
          ORDER BY "updatedAt" DESC
        `;
        return rows.map((row) => mapMetadata(row));
      });
    },
    deleteSecret({ userId, name }) {
      return guard(async () => {
        const sql = await sqlFor();
        const deleted = await sql`
          DELETE FROM "VaultSecret"
          WHERE "userId" = ${userId} AND "name" = ${normalizeSecretName(name)}
          RETURNING "id"
        `;
        return deleted.length > 0;
      });
    },
    resolveSecret({ userId, name }) {
      return guard(async () => {
        const sql = await sqlFor();
        const [row] = await sql`
          SELECT "id", "name", "kind", "ciphertext", "iv", "authTag", "keyVersion"
          FROM "VaultSecret"
          WHERE "userId" = ${userId} AND "name" = ${normalizeSecretName(name)}
          LIMIT 1
        `;
        if (!row) {
          return null;
        }
        const keyVersion = row.keyVersion ? String(row.keyVersion) : null;
        const opened = openSecretPayload({
          userId,
          name: String(row.name),
          ciphertext: String(row.ciphertext),
          iv: String(row.iv),
          authTag: String(row.authTag),
          keyVersion,
          ...keys(),
        });
        if (opened.via !== "current") {
          await resealRow(
            sql,
            {
              id: String(row.id),
              userId,
              name: String(row.name),
              kind: normalizeKind(row.kind),
            },
            opened.plaintext,
            keyVersion
          ).catch(() => undefined);
        }
        await sql`
          UPDATE "VaultSecret" SET "lastUsedAt" = now() WHERE "id" = ${String(row.id)}
        `.catch(() => undefined);
        return opened.plaintext;
      });
    },
    rotateAll() {
      return guard(async () => {
        const ring = requireKeyring(keys());
        const sql = await sqlFor();
        const rows = await sql`
          SELECT "id", "userId", "name", "kind", "ciphertext", "iv", "authTag", "keyVersion"
          FROM "VaultSecret"
        `;
        const result: VaultRotationResult = {
          total: rows.length,
          rotated: 0,
          alreadyCurrent: 0,
          failed: 0,
          keyVersion: ring.current.version,
        };
        for (const row of rows) {
          const keyVersion = row.keyVersion ? String(row.keyVersion) : null;
          if (keyVersion === ring.current.version) {
            result.alreadyCurrent += 1;
            continue;
          }
          try {
            const opened = openSecretPayload({
              userId: String(row.userId),
              name: String(row.name),
              ciphertext: String(row.ciphertext),
              iv: String(row.iv),
              authTag: String(row.authTag),
              keyVersion,
              ...keys(),
            });
            await resealRow(
              sql,
              {
                id: String(row.id),
                userId: String(row.userId),
                name: String(row.name),
                kind: normalizeKind(row.kind),
              },
              opened.plaintext,
              keyVersion
            );
            result.rotated += 1;
          } catch {
            result.failed += 1;
          }
        }
        return result;
      });
    },
  };
}
