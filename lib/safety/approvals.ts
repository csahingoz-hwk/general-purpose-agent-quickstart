import { randomUUID } from "node:crypto";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";
import type { ActionClass } from "./action-classes";

/**
 * One approval object, many surfaces (REDESIGN_PLAN §6.3). The same
 * `Approval` row is answered from the web chat card, the Approvals inbox, a
 * signed Telegram button, or (Phase 6) a native Mac notification.
 *
 * - First answer wins: `decide` is one conditional UPDATE … WHERE status =
 *   'pending'; a second answer gets `already_decided`.
 * - Bound to the action digest: `consume` succeeds only for an `approved`
 *   row whose digest equals the digest of the action about to run, and flips
 *   it to `executed` in the same statement — so it runs once.
 * - Editing invalidates: `supersede` retires the old row and creates a new
 *   pending one with the new digest; the old approval can never run the new
 *   action.
 * - Expiry: rows raised by unattended origins (background task, routine,
 *   webhook, Telegram) expire after 30 minutes; chat cards wait.
 */

export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "denied",
  "expired",
  "superseded",
  "executed",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_ORIGINS = [
  "chat",
  "task",
  "routine",
  "telegram",
  "webhook",
  "voice",
  "vault",
] as const;
export type ApprovalOrigin = (typeof APPROVAL_ORIGINS)[number];

export type ApprovalDecidedVia = "web" | "telegram" | "mac" | "api";

/** Unattended origins: the card expires and the action is not taken. */
export const UNATTENDED_APPROVAL_TTL_MS = 30 * 60 * 1000;
const UNATTENDED: ReadonlySet<ApprovalOrigin> = new Set([
  "task",
  "routine",
  "telegram",
  "webhook",
  "voice",
]);

export function approvalExpiresAt(
  origin: ApprovalOrigin,
  now: Date = new Date()
): Date | null {
  return UNATTENDED.has(origin)
    ? new Date(now.getTime() + UNATTENDED_APPROVAL_TTL_MS)
    : null;
}

export type ApprovalWarning =
  | { code: "irreversible" }
  | { code: "shares_outside" }
  | { code: "spends_money" }
  | { code: "stores_credential" }
  | { code: "installs_software" }
  | { code: "untrusted_source"; source: string }
  | { code: "suspicious_instructions" };

export type ApprovalPreviewField = {
  key: string;
  value: string;
};

export type ApprovalPreview = {
  toolName: string;
  /** Exactly what will happen: recipient, subject, body; path; command… */
  fields: ApprovalPreviewField[];
  /** Field keys the owner may change with "Edit" (a change ⇒ new digest). */
  editable: string[];
  warnings: ApprovalWarning[];
  hardFloor: boolean;
  /** "Always allow" is offered only when this is true (never on hard floor). */
  canAlwaysAllow: boolean;
  riskLevel: "low" | "medium" | "high" | "critical";
  untrustedSources: string[];
  /** Background task title, when the action came from a task. */
  taskTitle?: string;
};

export type ApprovalRecord = {
  id: string;
  userId: string;
  actionClass: ActionClass;
  toolName: string;
  actionDigest: string;
  summary: string;
  preview: ApprovalPreview;
  origin: ApprovalOrigin;
  /** Chat id, task id or vault request id. */
  originId: string;
  toolCallId: string | null;
  status: ApprovalStatus;
  expiresAt: string | null;
  decidedVia: ApprovalDecidedVia | null;
  decidedAt: string | null;
  executedAt: string | null;
  supersededById: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateApprovalInput = {
  userId: string;
  actionClass: ActionClass;
  toolName: string;
  actionDigest: string;
  summary: string;
  preview: ApprovalPreview;
  origin: ApprovalOrigin;
  originId: string;
  toolCallId?: string | null;
  expiresAt?: Date | null;
  /**
   * Server-only sealed payload (vault staging: the credential encrypted under
   * the vault key). Never returned by `get` / `list` and never in previews.
   */
  sealed?: string | null;
  now?: Date;
};

export type DecideResult =
  | { ok: true; approval: ApprovalRecord }
  | {
      ok: false;
      reason: "not_found" | "already_decided" | "expired" | "digest_mismatch";
      approval: ApprovalRecord | null;
    };

export type ConsumeResult =
  | { ok: true; approval: ApprovalRecord; sealed: string | null }
  | {
      ok: false;
      reason:
        | "not_found"
        | "not_approved"
        | "denied"
        | "expired"
        | "superseded"
        | "already_executed"
        | "digest_mismatch";
      approval: ApprovalRecord | null;
    };

export interface ApprovalStore {
  create: (input: CreateApprovalInput) => Promise<ApprovalRecord>;
  get: (opts: { userId: string; id: string }) => Promise<ApprovalRecord | null>;
  /** Latest row for a tool call that was not superseded by an edit. */
  findForCall: (opts: {
    userId: string;
    origin: ApprovalOrigin;
    originId: string;
    toolCallId: string;
  }) => Promise<ApprovalRecord | null>;
  list: (opts: {
    userId: string;
    view: "pending" | "decided" | "all";
    limit?: number;
  }) => Promise<ApprovalRecord[]>;
  countPending: (userId: string, now?: Date) => Promise<number>;
  decide: (opts: {
    userId: string;
    id: string;
    decision: "approved" | "denied";
    via: ApprovalDecidedVia;
    /** When given (Telegram, API) the row's digest must match. */
    expectedDigest?: string;
    /** Telegram buttons carry an 8-hex digest prefix. */
    expectedDigestPrefix?: string;
    now?: Date;
  }) => Promise<DecideResult>;
  consume: (opts: {
    userId: string;
    id: string;
    actionDigest: string;
    now?: Date;
  }) => Promise<ConsumeResult>;
  supersede: (opts: {
    userId: string;
    id: string;
    replacement: CreateApprovalInput;
  }) => Promise<
    | { ok: true; previous: ApprovalRecord; approval: ApprovalRecord }
    | { ok: false; reason: "not_found" | "already_decided" }
  >;
  /** Pending rows past `expiresAt` → `expired`. Idempotent. */
  expireDue: (opts: {
    now?: Date;
    limit?: number;
  }) => Promise<ApprovalRecord[]>;
  /** Chat: a new owner message retires the chat's waiting cards. */
  expirePendingForOrigin: (opts: {
    userId: string;
    origin: ApprovalOrigin;
    originId: string;
    now?: Date;
  }) => Promise<number>;
}

// ---------------------------------------------------------------------------
// In-memory store (tests, local scripts, no-database fallback)
// ---------------------------------------------------------------------------

type MemRow = ApprovalRecord & { sealed: string | null };

function publicCopy(row: MemRow): ApprovalRecord {
  const { sealed: _sealed, ...rest } = row;
  return {
    ...rest,
    preview: structuredClone(rest.preview),
  };
}

/** Every status except `superseded` (an edit replaced that row). */
const LIVE: ReadonlySet<ApprovalStatus> = new Set([
  "pending",
  "approved",
  "executed",
  "denied",
  "expired",
]);

export function createInMemoryApprovalStore(): ApprovalStore {
  const rows = new Map<string, MemRow>();
  const nowIso = (now?: Date) => (now ?? new Date()).toISOString();

  const isExpired = (row: MemRow, now: Date) =>
    row.expiresAt !== null &&
    new Date(row.expiresAt).getTime() <= now.getTime();

  const store: ApprovalStore = {
    create(input) {
      for (const row of rows.values()) {
        if (
          row.userId === input.userId &&
          row.origin === input.origin &&
          row.originId === input.originId &&
          (row.toolCallId ?? null) === (input.toolCallId ?? null) &&
          row.actionDigest === input.actionDigest &&
          (row.status === "pending" || row.status === "approved")
        ) {
          return Promise.resolve(publicCopy(row));
        }
      }
      const at = nowIso(input.now);
      const row: MemRow = {
        id: randomUUID(),
        userId: input.userId,
        actionClass: input.actionClass,
        toolName: input.toolName,
        actionDigest: input.actionDigest,
        summary: input.summary,
        preview: structuredClone(input.preview),
        origin: input.origin,
        originId: input.originId,
        toolCallId: input.toolCallId ?? null,
        status: "pending",
        expiresAt: input.expiresAt ? input.expiresAt.toISOString() : null,
        decidedVia: null,
        decidedAt: null,
        executedAt: null,
        supersededById: null,
        createdAt: at,
        updatedAt: at,
        sealed: input.sealed ?? null,
      };
      rows.set(row.id, row);
      return Promise.resolve(publicCopy(row));
    },
    get({ userId, id }) {
      const row = rows.get(id);
      return Promise.resolve(
        row && row.userId === userId ? publicCopy(row) : null
      );
    },
    findForCall({ userId, origin, originId, toolCallId }) {
      const found = [...rows.values()]
        .filter(
          (r) =>
            r.userId === userId &&
            r.origin === origin &&
            r.originId === originId &&
            r.toolCallId === toolCallId &&
            LIVE.has(r.status)
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return Promise.resolve(found ? publicCopy(found) : null);
    },
    list({ userId, view, limit = 50 }) {
      const list = [...rows.values()]
        .filter((r) => r.userId === userId)
        .filter((r) =>
          view === "pending"
            ? r.status === "pending"
            : view === "decided"
              ? r.status !== "pending"
              : true
        )
        .sort((a, b) =>
          view === "decided"
            ? (b.decidedAt ?? b.updatedAt).localeCompare(
                a.decidedAt ?? a.updatedAt
              )
            : b.createdAt.localeCompare(a.createdAt)
        )
        .slice(0, limit)
        .map(publicCopy);
      return Promise.resolve(list);
    },
    countPending(userId, now = new Date()) {
      let n = 0;
      for (const r of rows.values()) {
        if (
          r.userId === userId &&
          r.status === "pending" &&
          !isExpired(r, now)
        ) {
          n += 1;
        }
      }
      return Promise.resolve(n);
    },
    decide({
      userId,
      id,
      decision,
      via,
      expectedDigest,
      expectedDigestPrefix,
      now = new Date(),
    }) {
      // Synchronous check-and-set: the JS event loop makes this atomic, the
      // same guarantee the Postgres store gets from its conditional UPDATE.
      const row = rows.get(id);
      if (!row || row.userId !== userId) {
        return Promise.resolve({
          ok: false as const,
          reason: "not_found" as const,
          approval: null,
        });
      }
      if (
        (expectedDigest && row.actionDigest !== expectedDigest) ||
        (expectedDigestPrefix &&
          !row.actionDigest.startsWith(expectedDigestPrefix.toLowerCase()))
      ) {
        return Promise.resolve({
          ok: false as const,
          reason: "digest_mismatch" as const,
          approval: publicCopy(row),
        });
      }
      if (row.status !== "pending") {
        return Promise.resolve({
          ok: false as const,
          reason: "already_decided" as const,
          approval: publicCopy(row),
        });
      }
      if (isExpired(row, now)) {
        row.status = "expired";
        row.updatedAt = now.toISOString();
        return Promise.resolve({
          ok: false as const,
          reason: "expired" as const,
          approval: publicCopy(row),
        });
      }
      row.status = decision;
      row.decidedVia = via;
      row.decidedAt = now.toISOString();
      row.updatedAt = row.decidedAt;
      return Promise.resolve({ ok: true as const, approval: publicCopy(row) });
    },
    consume({ userId, id, actionDigest, now = new Date() }) {
      const row = rows.get(id);
      if (!row || row.userId !== userId) {
        return Promise.resolve({
          ok: false as const,
          reason: "not_found" as const,
          approval: null,
        });
      }
      if (row.actionDigest !== actionDigest) {
        return Promise.resolve({
          ok: false as const,
          reason: "digest_mismatch" as const,
          approval: publicCopy(row),
        });
      }
      if (row.status !== "approved") {
        const reason =
          row.status === "executed"
            ? ("already_executed" as const)
            : row.status === "denied"
              ? ("denied" as const)
              : row.status === "expired"
                ? ("expired" as const)
                : row.status === "superseded"
                  ? ("superseded" as const)
                  : ("not_approved" as const);
        return Promise.resolve({
          ok: false as const,
          reason,
          approval: publicCopy(row),
        });
      }
      row.status = "executed";
      row.executedAt = now.toISOString();
      row.updatedAt = row.executedAt;
      const sealed = row.sealed;
      row.sealed = null;
      return Promise.resolve({
        ok: true as const,
        approval: publicCopy(row),
        sealed,
      });
    },
    async supersede({ userId, id, replacement }) {
      const row = rows.get(id);
      if (!row || row.userId !== userId) {
        return { ok: false as const, reason: "not_found" as const };
      }
      if (row.status !== "pending" && row.status !== "approved") {
        return { ok: false as const, reason: "already_decided" as const };
      }
      row.status = "superseded";
      row.updatedAt = nowIso(replacement.now);
      row.sealed = null;
      const created = await store.create(replacement);
      row.supersededById = created.id;
      return {
        ok: true as const,
        previous: publicCopy(row),
        approval: created,
      };
    },
    expireDue({ now = new Date(), limit = 100 }) {
      const out: ApprovalRecord[] = [];
      for (const row of rows.values()) {
        if (out.length >= limit) {
          break;
        }
        if (row.status === "pending" && isExpired(row, now)) {
          row.status = "expired";
          row.updatedAt = now.toISOString();
          row.sealed = null;
          out.push(publicCopy(row));
        }
      }
      return Promise.resolve(out);
    },
    expirePendingForOrigin({ userId, origin, originId, now = new Date() }) {
      let n = 0;
      for (const row of rows.values()) {
        if (
          row.userId === userId &&
          row.origin === origin &&
          row.originId === originId &&
          row.status === "pending"
        ) {
          row.status = "expired";
          row.updatedAt = now.toISOString();
          n += 1;
        }
      }
      return Promise.resolve(n);
    },
  };
  return store;
}

// ---------------------------------------------------------------------------
// Postgres store ("Approval" table, migration 0011)
// ---------------------------------------------------------------------------

type Sql = ReturnType<typeof getSharedPostgresClient>;

const COLUMNS = `"id", "userId", "class", "toolName", "actionDigest", "summary", "preview", "origin", "originId", "toolCallId", "status", "expiresAt", "decidedVia", "decidedAt", "executedAt", "supersededById", "createdAt", "updatedAt"`;

function iso(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return new Date(value as string).toISOString();
}

export function mapApprovalRow(row: Record<string, unknown>): ApprovalRecord {
  const preview =
    typeof row.preview === "string"
      ? (JSON.parse(row.preview) as ApprovalPreview)
      : (row.preview as ApprovalPreview);
  return {
    id: String(row.id),
    userId: String(row.userId),
    actionClass: String(row.class) as ActionClass,
    toolName: String(row.toolName),
    actionDigest: String(row.actionDigest),
    summary: String(row.summary),
    preview,
    origin: String(row.origin) as ApprovalOrigin,
    originId: String(row.originId),
    toolCallId: row.toolCallId ? String(row.toolCallId) : null,
    status: String(row.status) as ApprovalStatus,
    expiresAt: iso(row.expiresAt),
    decidedVia: row.decidedVia
      ? (String(row.decidedVia) as ApprovalDecidedVia)
      : null,
    decidedAt: iso(row.decidedAt),
    executedAt: iso(row.executedAt),
    supersededById: row.supersededById ? String(row.supersededById) : null,
    createdAt: iso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: iso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

export function createPostgresApprovalStore(opts?: {
  sql?: Sql;
}): ApprovalStore {
  const getSql = (): Sql => {
    if (opts?.sql) {
      return opts.sql;
    }
    if (!process.env.POSTGRES_URL?.trim()) {
      throw new Error("POSTGRES_URL is not configured");
    }
    return getSharedPostgresClient(process.env.POSTGRES_URL);
  };

  const selectById = async (sql: Sql, userId: string, id: string) => {
    const [row] = await sql.unsafe(
      `SELECT ${COLUMNS} FROM "Approval" WHERE "id" = $1::uuid AND "userId" = $2::uuid LIMIT 1`,
      [id, userId]
    );
    return row ? mapApprovalRow(row) : null;
  };

  const isUuid = (v: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

  const store: ApprovalStore = {
    async create(input) {
      const sql = getSql();
      const [existing] = await sql`
        SELECT "id" FROM "Approval"
        WHERE "userId" = ${input.userId}::uuid
          AND "origin" = ${input.origin}
          AND "originId" = ${input.originId}
          AND "toolCallId" IS NOT DISTINCT FROM ${input.toolCallId ?? null}
          AND "actionDigest" = ${input.actionDigest}
          AND "status" IN ('pending', 'approved')
        LIMIT 1
      `;
      if (existing) {
        const found = await selectById(sql, input.userId, String(existing.id));
        if (found) {
          return found;
        }
      }
      const id = randomUUID();
      const at = (input.now ?? new Date()).toISOString();
      const insert = () =>
        sql.unsafe(
          `INSERT INTO "Approval" ("id", "userId", "class", "toolName", "actionDigest", "summary", "preview", "origin", "originId", "toolCallId", "status", "expiresAt", "sealed", "createdAt", "updatedAt")
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, 'pending', $11::timestamptz, $12, $13::timestamptz, $13::timestamptz)
         RETURNING ${COLUMNS}`,
          [
            id,
            input.userId,
            input.actionClass,
            input.toolName.slice(0, 80),
            input.actionDigest,
            input.summary.slice(0, 500),
            JSON.stringify(input.preview),
            input.origin,
            input.originId.slice(0, 160),
            input.toolCallId ?? null,
            input.expiresAt ? input.expiresAt.toISOString() : null,
            input.sealed ?? null,
            at,
          ]
        );
      try {
        const [row] = await insert();
        return mapApprovalRow(row);
      } catch (err) {
        // Concurrent create of the same live (call, digest): the unique
        // partial index lets one win; return that row.
        if ((err as { code?: string })?.code === "23505") {
          const [again] = await sql`
            SELECT "id" FROM "Approval"
            WHERE "userId" = ${input.userId}::uuid
              AND "origin" = ${input.origin}
              AND "originId" = ${input.originId}
              AND "toolCallId" IS NOT DISTINCT FROM ${input.toolCallId ?? null}
              AND "actionDigest" = ${input.actionDigest}
              AND "status" IN ('pending', 'approved')
            LIMIT 1
          `;
          const found = again
            ? await selectById(sql, input.userId, String(again.id))
            : null;
          if (found) {
            return found;
          }
        }
        throw err;
      }
    },
    async get({ userId, id }) {
      if (!isUuid(id)) {
        return null;
      }
      return await selectById(getSql(), userId, id);
    },
    async findForCall({ userId, origin, originId, toolCallId }) {
      const sql = getSql();
      const [row] = await sql.unsafe(
        `SELECT ${COLUMNS} FROM "Approval"
         WHERE "userId" = $1::uuid AND "origin" = $2 AND "originId" = $3 AND "toolCallId" = $4
           AND "status" <> 'superseded'
         ORDER BY "createdAt" DESC LIMIT 1`,
        [userId, origin, originId, toolCallId]
      );
      return row ? mapApprovalRow(row) : null;
    },
    async list({ userId, view, limit = 50 }) {
      const sql = getSql();
      const where =
        view === "pending"
          ? `AND "status" = 'pending'`
          : view === "decided"
            ? `AND "status" <> 'pending'`
            : "";
      const order =
        view === "decided"
          ? `COALESCE("decidedAt", "updatedAt") DESC`
          : `"createdAt" DESC`;
      const rows = await sql.unsafe(
        `SELECT ${COLUMNS} FROM "Approval" WHERE "userId" = $1::uuid ${where} ORDER BY ${order} LIMIT $2`,
        [userId, Math.min(Math.max(1, limit), 200)]
      );
      return rows.map((r) => mapApprovalRow(r));
    },
    async countPending(userId, now = new Date()) {
      const sql = getSql();
      const [row] = await sql`
        SELECT count(*)::int AS n FROM "Approval"
        WHERE "userId" = ${userId}::uuid AND "status" = 'pending'
          AND ("expiresAt" IS NULL OR "expiresAt" > ${now.toISOString()}::timestamptz)
      `;
      return Number(row?.n ?? 0);
    },
    async decide({
      userId,
      id,
      decision,
      via,
      expectedDigest,
      expectedDigestPrefix,
      now = new Date(),
    }) {
      if (!isUuid(id)) {
        return { ok: false, reason: "not_found", approval: null };
      }
      const sql = getSql();
      const at = now.toISOString();
      // First answer wins: one conditional UPDATE. Concurrent answers race on
      // the row lock; the loser sees status <> 'pending' and updates nothing.
      const [row] = await sql.unsafe(
        `UPDATE "Approval"
         SET "status" = $3, "decidedVia" = $4, "decidedAt" = $5::timestamptz, "updatedAt" = $5::timestamptz
         WHERE "id" = $1::uuid AND "userId" = $2::uuid AND "status" = 'pending'
           AND ("expiresAt" IS NULL OR "expiresAt" > $5::timestamptz)
           AND ($6::text IS NULL OR "actionDigest" = $6::text)
           AND ($7::text IS NULL OR left("actionDigest", 8) = $7::text)
         RETURNING ${COLUMNS}`,
        [
          id,
          userId,
          decision,
          via,
          at,
          expectedDigest ?? null,
          expectedDigestPrefix?.toLowerCase().slice(0, 8) ?? null,
        ]
      );
      if (row) {
        return { ok: true, approval: mapApprovalRow(row) };
      }
      const current = await selectById(sql, userId, id);
      if (!current) {
        return { ok: false, reason: "not_found", approval: null };
      }
      if (
        (expectedDigest && current.actionDigest !== expectedDigest) ||
        (expectedDigestPrefix &&
          !current.actionDigest.startsWith(expectedDigestPrefix.toLowerCase()))
      ) {
        return { ok: false, reason: "digest_mismatch", approval: current };
      }
      if (current.status === "pending") {
        // Past its expiry: record it now (idempotent).
        await sql`
          UPDATE "Approval" SET "status" = 'expired', "sealed" = NULL, "updatedAt" = ${at}::timestamptz
          WHERE "id" = ${id}::uuid AND "status" = 'pending'
        `;
        return {
          ok: false,
          reason: "expired",
          approval: { ...current, status: "expired" },
        };
      }
      return { ok: false, reason: "already_decided", approval: current };
    },
    async consume({ userId, id, actionDigest, now = new Date() }) {
      if (!isUuid(id)) {
        return { ok: false, reason: "not_found", approval: null };
      }
      const sql = getSql();
      const at = now.toISOString();
      const [row] = await sql.unsafe(
        `WITH prior AS (
           SELECT "id", "sealed" FROM "Approval"
           WHERE "id" = $1::uuid AND "userId" = $2::uuid AND "status" = 'approved' AND "actionDigest" = $3
           FOR UPDATE
         )
         UPDATE "Approval" a
         SET "status" = 'executed', "executedAt" = $4::timestamptz, "updatedAt" = $4::timestamptz, "sealed" = NULL
         FROM prior
         WHERE a."id" = prior."id"
         RETURNING ${COLUMNS.split(", ")
           .map((c) => `a.${c}`)
           .join(", ")}, prior."sealed" AS "priorSealed"`,
        [id, userId, actionDigest, at]
      );
      if (row) {
        return {
          ok: true,
          approval: mapApprovalRow(row),
          sealed: row.priorSealed ? String(row.priorSealed) : null,
        };
      }
      const current = await selectById(sql, userId, id);
      if (!current) {
        return { ok: false, reason: "not_found", approval: null };
      }
      if (current.actionDigest !== actionDigest) {
        return { ok: false, reason: "digest_mismatch", approval: current };
      }
      const reason =
        current.status === "executed"
          ? "already_executed"
          : current.status === "denied"
            ? "denied"
            : current.status === "expired"
              ? "expired"
              : current.status === "superseded"
                ? "superseded"
                : "not_approved";
      return { ok: false, reason, approval: current };
    },
    async supersede({ userId, id, replacement }) {
      if (!isUuid(id)) {
        return { ok: false, reason: "not_found" };
      }
      const sql = getSql();
      const at = (replacement.now ?? new Date()).toISOString();
      const [old] = await sql.unsafe(
        `UPDATE "Approval" SET "status" = 'superseded', "sealed" = NULL, "updatedAt" = $3::timestamptz
         WHERE "id" = $1::uuid AND "userId" = $2::uuid AND "status" IN ('pending', 'approved')
         RETURNING ${COLUMNS}`,
        [id, userId, at]
      );
      if (!old) {
        const current = await selectById(sql, userId, id);
        return {
          ok: false,
          reason: current ? "already_decided" : "not_found",
        };
      }
      const created = await store.create(replacement);
      await sql`
        UPDATE "Approval" SET "supersededById" = ${created.id}::uuid
        WHERE "id" = ${id}::uuid
      `;
      return {
        ok: true,
        previous: { ...mapApprovalRow(old), supersededById: created.id },
        approval: created,
      };
    },
    async expireDue({ now = new Date(), limit = 100 }) {
      const sql = getSql();
      const at = now.toISOString();
      const rows = await sql.unsafe(
        `UPDATE "Approval" SET "status" = 'expired', "sealed" = NULL, "updatedAt" = $1::timestamptz
         WHERE "id" IN (
           SELECT "id" FROM "Approval"
           WHERE "status" = 'pending' AND "expiresAt" IS NOT NULL AND "expiresAt" <= $1::timestamptz
           ORDER BY "expiresAt" ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED
         ) AND "status" = 'pending'
         RETURNING ${COLUMNS}`,
        [at, Math.min(Math.max(1, limit), 500)]
      );
      return rows.map((r) => mapApprovalRow(r));
    },
    async expirePendingForOrigin({
      userId,
      origin,
      originId,
      now = new Date(),
    }) {
      const sql = getSql();
      const rows = await sql`
        UPDATE "Approval" SET "status" = 'expired', "sealed" = NULL, "updatedAt" = ${now.toISOString()}::timestamptz
        WHERE "userId" = ${userId}::uuid AND "origin" = ${origin}
          AND "originId" = ${originId} AND "status" = 'pending'
        RETURNING "id"
      `;
      return rows.length;
    },
  };
  return store;
}

let fallbackApprovalStore: ApprovalStore | null = null;

export function resolveApprovalStore(override?: ApprovalStore): ApprovalStore {
  if (override) {
    return override;
  }
  if (process.env.POSTGRES_URL?.trim()) {
    return createPostgresApprovalStore();
  }
  fallbackApprovalStore ??= createInMemoryApprovalStore();
  return fallbackApprovalStore;
}

/** For tests: forget the in-memory fallback. */
export function resetFallbackApprovalStore(): void {
  fallbackApprovalStore = null;
}
