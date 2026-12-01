import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";
import {
  normalizeSecretName,
  type SecretVaultStore,
  VaultError,
} from "./secret-vault";

/**
 * Secrets by name (REDESIGN_PLAN §6.2, A4.7). A tool never sees a secret in
 * its input or output: it names the secret, and the server substitutes the
 * value only inside `withVaultSecret`, at the call boundary. One `VaultUseLog`
 * row is written per use (`secretName`, `tool`, `taskId`, `at` — never the
 * value), and whatever the callback returns or throws is scrubbed of the
 * value before it can reach a prompt, a transcript (`Message_v2`), a task
 * step, a log, an approval preview or an API response.
 */

export type VaultUseRecord = {
  id: string;
  userId: string;
  secretName: string;
  tool: string;
  taskId: string | null;
  at: string;
};

export interface VaultUseLogStore {
  record: (entry: {
    userId: string;
    secretName: string;
    tool: string;
    taskId?: string | null;
    at?: Date;
  }) => Promise<void>;
  list: (opts: { userId: string; limit?: number }) => Promise<VaultUseRecord[]>;
}

export function createInMemoryVaultUseLog(): VaultUseLogStore & {
  rows: VaultUseRecord[];
} {
  const rows: VaultUseRecord[] = [];
  return {
    rows,
    record({ userId, secretName, tool, taskId, at }) {
      rows.push({
        id: randomUUID(),
        userId,
        secretName: normalizeSecretName(secretName),
        tool: tool.slice(0, 80),
        taskId: taskId ?? null,
        at: (at ?? new Date()).toISOString(),
      });
      return Promise.resolve();
    },
    list({ userId, limit = 50 }) {
      return Promise.resolve(
        rows
          .filter((r) => r.userId === userId)
          .sort((a, b) => b.at.localeCompare(a.at))
          .slice(0, limit)
          .map((r) => ({ ...r }))
      );
    },
  };
}

export function createPostgresVaultUseLog(opts?: {
  sql?: ReturnType<typeof getSharedPostgresClient>;
}): VaultUseLogStore {
  const getSql = () => {
    if (opts?.sql) {
      return opts.sql;
    }
    if (!process.env.POSTGRES_URL?.trim()) {
      throw new VaultError(
        "vault_unavailable",
        "POSTGRES_URL is not configured"
      );
    }
    return getSharedPostgresClient(process.env.POSTGRES_URL);
  };
  return {
    async record({ userId, secretName, tool, taskId, at }) {
      const sql = getSql();
      await sql`
        INSERT INTO "VaultUseLog" ("id", "userId", "secretName", "tool", "taskId", "at")
        VALUES (${randomUUID()}::uuid, ${userId}::uuid, ${normalizeSecretName(secretName)}, ${tool.slice(0, 80)}, ${taskId ?? null}, ${(at ?? new Date()).toISOString()}::timestamptz)
      `;
    },
    async list({ userId, limit = 50 }) {
      const sql = getSql();
      const rows = await sql`
        SELECT "id", "userId", "secretName", "tool", "taskId", "at"
        FROM "VaultUseLog"
        WHERE "userId" = ${userId}::uuid
        ORDER BY "at" DESC
        LIMIT ${Math.min(Math.max(1, limit), 200)}
      `;
      return rows.map((r) => ({
        id: String(r.id),
        userId: String(r.userId),
        secretName: String(r.secretName),
        tool: String(r.tool),
        taskId: r.taskId ? String(r.taskId) : null,
        at: new Date(r.at as string).toISOString(),
      }));
    },
  };
}

let fallbackUseLog: VaultUseLogStore | null = null;

export function resolveVaultUseLog(
  override?: VaultUseLogStore
): VaultUseLogStore {
  if (override) {
    return override;
  }
  if (process.env.POSTGRES_URL?.trim()) {
    return createPostgresVaultUseLog();
  }
  fallbackUseLog ??= createInMemoryVaultUseLog();
  return fallbackUseLog;
}

const MIN_SCRUB_LENGTH = 6;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replace every occurrence of the value (and common encodings) in text. */
export function scrubText(text: string, value: string, name: string): string {
  if (!value || value.length < MIN_SCRUB_LENGTH) {
    return text;
  }
  const marker = `[secret:${normalizeSecretName(name)}]`;
  const variants = new Set<string>([
    value,
    Buffer.from(value, "utf8").toString("base64"),
    encodeURIComponent(value),
  ]);
  let out = text;
  for (const variant of variants) {
    if (variant.length >= MIN_SCRUB_LENGTH) {
      out = out.replace(new RegExp(escapeRegExp(variant), "g"), marker);
    }
  }
  return out;
}

/** Deep-scrub any JSON-like value. */
export function scrubSecret<T>(input: T, value: string, name: string): T {
  if (typeof input === "string") {
    return scrubText(input, value, name) as T;
  }
  if (Array.isArray(input)) {
    return input.map((v) => scrubSecret(v, value, name)) as T;
  }
  if (input && typeof input === "object") {
    if (input instanceof Date) {
      return input;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = scrubSecret(v, value, name);
    }
    return out as T;
  }
  return input;
}

const useContext = new AsyncLocalStorage<{ taskId: string | null }>();

/** The executor marks tool calls of a task so the use log names the task. */
export function runWithVaultUseContext<T>(
  ctx: { taskId: string | null },
  fn: () => T
): T {
  return useContext.run(ctx, fn);
}

export class VaultSecretMissingError extends Error {
  readonly code = "vault_secret_missing" as const;
  constructor(name: string) {
    super(`No stored secret named ${normalizeSecretName(name)}.`);
  }
}

/**
 * Substitute a stored secret at the call boundary. `fn` gets the value; the
 * caller gets `fn`'s result with the value scrubbed out. Errors are re-thrown
 * with scrubbed messages (no stack carrying the value).
 */
export async function withVaultSecret<T>(
  opts: {
    vault: SecretVaultStore;
    useLog?: VaultUseLogStore;
    userId: string;
    name: string;
    tool: string;
    taskId?: string | null;
  },
  fn: (value: string) => Promise<T>
): Promise<T> {
  const value = await opts.vault.resolveSecret({
    userId: opts.userId,
    name: opts.name,
  });
  if (!value) {
    throw new VaultSecretMissingError(opts.name);
  }
  await resolveVaultUseLog(opts.useLog)
    .record({
      userId: opts.userId,
      secretName: opts.name,
      tool: opts.tool,
      taskId: opts.taskId ?? useContext.getStore()?.taskId ?? null,
    })
    .catch(() => undefined);
  try {
    const result = await fn(value);
    return scrubSecret(result, value, opts.name);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const clean = new Error(scrubText(message, value, opts.name));
    clean.name = err instanceof Error ? err.name : "Error";
    throw clean;
  }
}
