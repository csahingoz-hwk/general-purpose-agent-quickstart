import { randomUUID } from "node:crypto";
import { ensureParitySchema } from "@/lib/db/ensure-parity-schema";
import { getSharedPostgresClient } from "@/lib/db/shared-pool";
import {
  classifyAction,
  isActionClass,
  isHardFloorClass,
} from "./action-classes";
import {
  type ApprovalOrigin,
  type ApprovalStore,
  approvalExpiresAt,
  resolveApprovalStore,
} from "./approvals";
import {
  currentApprovedAction,
  runWithApprovedAction,
} from "./approved-context";
import type { ModelReviewer } from "./auto-review";
import {
  buildApprovalPreview,
  decideAction,
  type OwnerRuleLike,
  type PipelineDecision,
  summarizeAction,
} from "./pipeline";

export type OwnerApprovalMode = "ask_every_time" | "draft_without_asking";

/**
 * Owner rules (REDESIGN_PLAN §4.4, §6.3). Phase 4 values:
 * `allow_automatically` / `ask_first` (migration 0011 rewrote the old
 * `always_allow` → `allow_automatically` and `never_allow` → `ask_first`).
 * `scope`: "tool" (one tool) or "class" (a whole action class, e.g. every
 * `write`). Ask first wins whenever rules overlap.
 */
export type ToolRuleDecision = "allow_automatically" | "ask_first";
export type ToolRuleScope = "tool" | "class";

export const MAX_RULES_PER_KIND = 20;

export type OwnerAssistantSettingsRecord = {
  userId: string;
  approvalMode: OwnerApprovalMode;
  uiLocale: "auto" | "en" | "tr";
  updatedAt: string;
};

export type ToolApprovalRuleRecord = {
  id: string;
  userId: string;
  /** Tool name (scope "tool") or action class (scope "class"). */
  toolName: string;
  scope: ToolRuleScope;
  decision: ToolRuleDecision;
  createdAt: string;
  updatedAt: string;
};

/** Old values still arriving from older clients or rows. */
export function normalizeRuleDecision(raw: unknown): ToolRuleDecision | null {
  if (raw === "allow_automatically" || raw === "always_allow") {
    return "allow_automatically";
  }
  if (raw === "ask_first" || raw === "never_allow") {
    return "ask_first";
  }
  return null;
}

export function normalizeRuleScope(raw: unknown): ToolRuleScope {
  return raw === "class" ? "class" : "tool";
}

export class RuleRejectedError extends Error {
  readonly code: RuleRejectionCode;
  constructor(code: RuleRejectionCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type RuleRejectionCode =
  | "hard_floor"
  | "rule_limit"
  | "invalid_target"
  | "invalid_rule";

/**
 * API-side checks (A4.5, A4.6): "Allow automatically" is refused for every
 * hard-floor class (send, destructive, purchase, install, credential) — by
 * tool or by class — and each kind of rule is capped at 20.
 */
export function validateRuleRequest(opts: {
  scope: ToolRuleScope;
  target: string;
  decision: ToolRuleDecision;
  existing: readonly ToolApprovalRuleRecord[];
}): { ok: true } | { ok: false; code: RuleRejectionCode; message: string } {
  const target = opts.target.trim();
  if (!target) {
    return {
      ok: false,
      code: "invalid_target",
      message: "Rule needs a target.",
    };
  }
  if (opts.scope === "class" && !isActionClass(target)) {
    return {
      ok: false,
      code: "invalid_target",
      message: `Unknown action class: ${target}`,
    };
  }
  if (opts.decision === "allow_automatically") {
    const actionClass =
      opts.scope === "class" && isActionClass(target)
        ? target
        : classifyAction({ toolName: target, input: {} }).actionClass;
    const commandTool = target === "cloudExec" || target === "macExec";
    if (isHardFloorClass(actionClass) || commandTool) {
      return {
        ok: false,
        code: "hard_floor",
        message:
          "Sends, deletions, purchases, installs and stored logins always ask. They cannot be allowed automatically.",
      };
    }
  }
  const replacing = opts.existing.some(
    (r) => r.scope === opts.scope && r.toolName === target
  );
  const sameKind = opts.existing.filter(
    (r) => r.decision === opts.decision
  ).length;
  if (!replacing && sameKind >= MAX_RULES_PER_KIND) {
    return {
      ok: false,
      code: "rule_limit",
      message: `At most ${MAX_RULES_PER_KIND} rules of each kind.`,
    };
  }
  return { ok: true };
}

export function rulesToPipeline(
  rules: readonly ToolApprovalRuleRecord[]
): OwnerRuleLike[] {
  return rules.map((r) => ({
    scope: r.scope,
    target: r.toolName,
    decision: r.decision,
  }));
}

function mapRuleRow(r: Record<string, unknown>): ToolApprovalRuleRecord | null {
  const decision = normalizeRuleDecision(r.decision);
  if (!decision) {
    return null;
  }
  return {
    id: String(r.id),
    userId: String(r.userId),
    toolName: String(r.toolName),
    scope: normalizeRuleScope(r.scope),
    decision,
    createdAt: new Date(String(r.createdAt)).toISOString(),
    updatedAt: new Date(String(r.updatedAt)).toISOString(),
  };
}

export interface ApprovalPreferencesStore {
  getSettings: (userId: string) => Promise<OwnerAssistantSettingsRecord>;
  updateSettings: (opts: {
    userId: string;
    approvalMode?: OwnerApprovalMode;
    uiLocale?: "auto" | "en" | "tr";
  }) => Promise<OwnerAssistantSettingsRecord>;
  listToolRules: (userId: string) => Promise<ToolApprovalRuleRecord[]>;
  /** Throws `RuleRejectedError` (hard floor, 20-cap). */
  setToolRule: (opts: {
    userId: string;
    toolName: string;
    decision: ToolRuleDecision;
    scope?: ToolRuleScope;
  }) => Promise<ToolApprovalRuleRecord>;
  deleteToolRule: (opts: {
    userId: string;
    toolName: string;
    scope?: ToolRuleScope;
  }) => Promise<boolean>;
}

export function createInMemoryApprovalPreferencesStore(): ApprovalPreferencesStore {
  const settingsMap = new Map<string, OwnerAssistantSettingsRecord>();
  const rulesMap = new Map<string, ToolApprovalRuleRecord>();
  let seq = 0;

  return {
    getSettings(userId) {
      const existing = settingsMap.get(userId);
      if (existing) {
        return Promise.resolve({ ...existing });
      }
      return Promise.resolve({
        userId,
        approvalMode: "ask_every_time",
        uiLocale: "auto",
        updatedAt: new Date(0).toISOString(),
      });
    },
    async updateSettings({ userId, approvalMode, uiLocale }) {
      const current = await this.getSettings(userId);
      const updated: OwnerAssistantSettingsRecord = {
        userId,
        approvalMode: approvalMode ?? current.approvalMode,
        uiLocale: uiLocale ?? current.uiLocale,
        updatedAt: new Date(Date.now() + seq++).toISOString(),
      };
      settingsMap.set(userId, updated);
      return { ...updated };
    },
    listToolRules(userId) {
      const list = [...rulesMap.values()]
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((r) => ({ ...r }));
      return Promise.resolve(list);
    },
    async setToolRule({ userId, toolName, decision, scope = "tool" }) {
      const cleanTool = toolName.trim();
      const existingRules = await this.listToolRules(userId);
      const check = validateRuleRequest({
        scope,
        target: cleanTool,
        decision,
        existing: existingRules,
      });
      if (!check.ok) {
        throw new RuleRejectedError(check.code, check.message);
      }
      const key = `${userId}:${scope}:${cleanTool}`;
      const existing = rulesMap.get(key);
      const now = new Date(Date.now() + seq++).toISOString();
      const record: ToolApprovalRuleRecord = {
        id: existing?.id ?? randomUUID(),
        userId,
        toolName: cleanTool,
        scope,
        decision,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      rulesMap.set(key, record);
      return { ...record };
    },
    deleteToolRule({ userId, toolName, scope }) {
      const scopes: ToolRuleScope[] = scope ? [scope] : ["tool", "class"];
      let deleted = false;
      for (const sc of scopes) {
        deleted =
          rulesMap.delete(`${userId}:${sc}:${toolName.trim()}`) || deleted;
      }
      return Promise.resolve(deleted);
    },
  };
}

// ---------------------------------------------------------------------------
// Restart-safe Mid-Flight Tool Execution Journal (Item 6)
// ---------------------------------------------------------------------------

export const PROCESS_BOOT_ID = randomUUID();

export type ExecutionJournalStatus =
  | "in_flight"
  | "completed"
  /** Ran once under a consumed Approval (hard floor / asked actions). */
  | "executed"
  | "interrupted"
  | "failed";

export type ExecutionJournalEntry = {
  id: string;
  userId: string;
  chatId: string;
  toolCallId: string;
  toolName: string;
  digest: string;
  bootId: string;
  status: ExecutionJournalStatus;
  startedAt: string;
  finishedAt: string | null;
};

export interface ToolExecutionJournalStore {
  beginExecution: (opts: {
    userId: string;
    chatId: string;
    toolCallId: string;
    toolName: string;
    digest: string;
    bootId?: string;
  }) => Promise<
    | { allowed: true }
    | {
        allowed: false;
        reason: "interrupted_on_restart" | "already_completed" | "in_flight";
        entry: ExecutionJournalEntry;
      }
  >;
  finishExecution: (opts: {
    chatId: string;
    toolCallId: string;
    status: "completed" | "executed" | "failed" | "interrupted";
  }) => Promise<void>;
  sweepStaleInFlightForBoot: (opts: {
    userId?: string;
    chatId?: string;
    currentBootId?: string;
  }) => Promise<number>;
  getEntry: (opts: {
    chatId: string;
    toolCallId: string;
  }) => Promise<ExecutionJournalEntry | null>;
}

export function createInMemoryExecutionJournalStore(): ToolExecutionJournalStore {
  const entries = new Map<string, ExecutionJournalEntry>();

  return {
    async sweepStaleInFlightForBoot({
      userId,
      chatId,
      currentBootId = PROCESS_BOOT_ID,
    }) {
      let count = 0;
      const nowIso = new Date().toISOString();
      for (const entry of entries.values()) {
        if (entry.status !== "in_flight") {
          continue;
        }
        if (userId && entry.userId !== userId) {
          continue;
        }
        if (chatId && entry.chatId !== chatId) {
          continue;
        }
        if (entry.bootId !== currentBootId) {
          entry.status = "interrupted";
          entry.finishedAt = nowIso;
          count += 1;
        }
      }
      return await Promise.resolve(count);
    },
    async beginExecution({
      userId,
      chatId,
      toolCallId,
      toolName,
      digest,
      bootId = PROCESS_BOOT_ID,
    }) {
      await this.sweepStaleInFlightForBoot({
        chatId,
        currentBootId: bootId,
      });
      const key = `${chatId}:${toolCallId}`;
      const existing = entries.get(key);
      if (existing) {
        if (existing.status === "interrupted") {
          return {
            allowed: false,
            reason: "interrupted_on_restart",
            entry: { ...existing },
          };
        }
        if (existing.status === "completed" || existing.status === "executed") {
          return {
            allowed: false,
            reason: "already_completed",
            entry: { ...existing },
          };
        }
        if (existing.status === "in_flight") {
          return {
            allowed: false,
            reason:
              existing.bootId !== bootId
                ? "interrupted_on_restart"
                : "in_flight",
            entry: { ...existing },
          };
        }
      }
      const created: ExecutionJournalEntry = {
        id: randomUUID(),
        userId,
        chatId,
        toolCallId,
        toolName,
        digest,
        bootId,
        status: "in_flight",
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      entries.set(key, created);
      return { allowed: true };
    },
    finishExecution({ chatId, toolCallId, status }) {
      const key = `${chatId}:${toolCallId}`;
      const existing = entries.get(key);
      if (existing) {
        existing.status = status;
        existing.finishedAt = new Date().toISOString();
      }
      return Promise.resolve();
    },
    getEntry({ chatId, toolCallId }) {
      const found = entries.get(`${chatId}:${toolCallId}`);
      return Promise.resolve(found ? { ...found } : null);
    },
  };
}

function getSql() {
  if (!process.env.POSTGRES_URL) {
    throw new Error("POSTGRES_URL is not configured");
  }
  return getSharedPostgresClient(process.env.POSTGRES_URL);
}

async function readySql() {
  const sql = getSql();
  await ensureParitySchema(sql);
  return sql;
}

function normalizeMode(raw: unknown): OwnerApprovalMode {
  return raw === "draft_without_asking"
    ? "draft_without_asking"
    : "ask_every_time";
}

function normalizeLocale(raw: unknown): "auto" | "en" | "tr" {
  if (raw === "en" || raw === "tr") {
    return raw;
  }
  return "auto";
}

let fallbackPrefsStore: ApprovalPreferencesStore | null = null;
export function resolveApprovalPreferencesStore(
  override?: ApprovalPreferencesStore
): ApprovalPreferencesStore {
  if (override) {
    return override;
  }
  if (process.env.POSTGRES_URL?.trim()) {
    return createPostgresApprovalPreferencesStore();
  }
  fallbackPrefsStore ??= createInMemoryApprovalPreferencesStore();
  return fallbackPrefsStore;
}

let fallbackJournalStore: ToolExecutionJournalStore | null = null;
export function resolveExecutionJournalStore(
  override?: ToolExecutionJournalStore
): ToolExecutionJournalStore {
  if (override) {
    return override;
  }
  if (process.env.POSTGRES_URL?.trim()) {
    return createPostgresExecutionJournalStore();
  }
  fallbackJournalStore ??= createInMemoryExecutionJournalStore();
  return fallbackJournalStore;
}

export function createPostgresApprovalPreferencesStore(): ApprovalPreferencesStore {
  return {
    async getSettings(userId) {
      const sql = await readySql();
      const [row] = await sql`
        SELECT "userId", "approvalMode", "uiLocale", "updatedAt"
        FROM "OwnerAssistantSettings"
        WHERE "userId" = ${userId}::uuid
        LIMIT 1
      `;
      if (!row) {
        return {
          userId,
          approvalMode: "ask_every_time",
          uiLocale: "auto",
          updatedAt: new Date(0).toISOString(),
        };
      }
      return {
        userId: String(row.userId),
        approvalMode: normalizeMode(row.approvalMode),
        uiLocale: normalizeLocale(row.uiLocale),
        updatedAt: new Date(String(row.updatedAt)).toISOString(),
      };
    },
    async updateSettings({ userId, approvalMode, uiLocale }) {
      const current = await this.getSettings(userId);
      const nextMode = approvalMode ?? current.approvalMode;
      const nextLocale = uiLocale ?? current.uiLocale;
      const sql = await readySql();
      const [row] = await sql`
        INSERT INTO "OwnerAssistantSettings" ("userId", "approvalMode", "uiLocale", "updatedAt")
        VALUES (${userId}::uuid, ${nextMode}, ${nextLocale}, now())
        ON CONFLICT ("userId")
        DO UPDATE SET
          "approvalMode" = EXCLUDED."approvalMode",
          "uiLocale" = EXCLUDED."uiLocale",
          "updatedAt" = now()
        RETURNING "userId", "approvalMode", "uiLocale", "updatedAt"
      `;
      return {
        userId: String(row.userId),
        approvalMode: normalizeMode(row.approvalMode),
        uiLocale: normalizeLocale(row.uiLocale),
        updatedAt: new Date(String(row.updatedAt)).toISOString(),
      };
    },
    async listToolRules(userId) {
      const sql = await readySql();
      const rows = await sql`
        SELECT "id", "userId", "toolName", "scope", "decision", "createdAt", "updatedAt"
        FROM "ToolApprovalRule"
        WHERE "userId" = ${userId}::uuid
        ORDER BY "updatedAt" DESC
      `;
      return rows
        .map((r) => mapRuleRow(r))
        .filter((r): r is ToolApprovalRuleRecord => r !== null);
    },
    async setToolRule({ userId, toolName, decision, scope = "tool" }) {
      const cleanName = toolName.trim().slice(0, 80);
      const existing = await this.listToolRules(userId);
      const check = validateRuleRequest({
        scope,
        target: cleanName,
        decision,
        existing,
      });
      if (!check.ok) {
        throw new RuleRejectedError(check.code, check.message);
      }
      const sql = await readySql();
      const id = randomUUID();
      const [row] = await sql`
        INSERT INTO "ToolApprovalRule" ("id", "userId", "toolName", "scope", "decision", "createdAt", "updatedAt")
        VALUES (${id}::uuid, ${userId}::uuid, ${cleanName}, ${scope}, ${decision}, now(), now())
        ON CONFLICT ("userId", "scope", "toolName")
        DO UPDATE SET
          "decision" = EXCLUDED."decision",
          "updatedAt" = now()
        RETURNING "id", "userId", "toolName", "scope", "decision", "createdAt", "updatedAt"
      `;
      const mapped = mapRuleRow(row);
      if (!mapped) {
        throw new RuleRejectedError("invalid_rule", "Rule could not be saved.");
      }
      return mapped;
    },
    async deleteToolRule({ userId, toolName, scope }) {
      const sql = await readySql();
      const rows = scope
        ? await sql`
            DELETE FROM "ToolApprovalRule"
            WHERE "userId" = ${userId}::uuid AND "toolName" = ${toolName.trim()} AND "scope" = ${scope}
            RETURNING "id"
          `
        : await sql`
            DELETE FROM "ToolApprovalRule"
            WHERE "userId" = ${userId}::uuid AND "toolName" = ${toolName.trim()}
            RETURNING "id"
          `;
      return rows.length > 0;
    },
  };
}

function mapJournalRow(row: Record<string, unknown>): ExecutionJournalEntry {
  return {
    id: String(row.id),
    userId: String(row.userId),
    chatId: String(row.chatId),
    toolCallId: String(row.toolCallId),
    toolName: String(row.toolName),
    digest: String(row.digest),
    bootId: String(row.bootId),
    status: row.status as ExecutionJournalStatus,
    startedAt: new Date(String(row.startedAt)).toISOString(),
    finishedAt: row.finishedAt
      ? new Date(String(row.finishedAt)).toISOString()
      : null,
  };
}

export function createPostgresExecutionJournalStore(): ToolExecutionJournalStore {
  return {
    async sweepStaleInFlightForBoot({
      userId,
      chatId,
      currentBootId = PROCESS_BOOT_ID,
    }) {
      const sql = await readySql();
      const rows = chatId
        ? await sql`
            UPDATE "ToolExecutionJournal"
            SET "status" = 'interrupted', "finishedAt" = now()
            WHERE "chatId" = ${chatId}::uuid
              AND "status" = 'in_flight'
              AND "bootId" <> ${currentBootId}
            RETURNING "id"
          `
        : userId
          ? await sql`
              UPDATE "ToolExecutionJournal"
              SET "status" = 'interrupted', "finishedAt" = now()
              WHERE "userId" = ${userId}::uuid
                AND "status" = 'in_flight'
                AND "bootId" <> ${currentBootId}
              RETURNING "id"
            `
          : await sql`
              UPDATE "ToolExecutionJournal"
              SET "status" = 'interrupted', "finishedAt" = now()
              WHERE "status" = 'in_flight'
                AND "bootId" <> ${currentBootId}
              RETURNING "id"
            `;
      return rows.length;
    },
    async beginExecution({
      userId,
      chatId,
      toolCallId,
      toolName,
      digest,
      bootId = PROCESS_BOOT_ID,
    }) {
      await this.sweepStaleInFlightForBoot({
        chatId,
        currentBootId: bootId,
      });
      const sql = await readySql();
      const [existing] = await sql`
        SELECT * FROM "ToolExecutionJournal"
        WHERE "chatId" = ${chatId}::uuid AND "toolCallId" = ${toolCallId}
        LIMIT 1
      `;
      if (existing) {
        const mapped = mapJournalRow(existing);
        if (mapped.status === "interrupted") {
          return {
            allowed: false,
            reason: "interrupted_on_restart",
            entry: mapped,
          };
        }
        if (mapped.status === "completed" || mapped.status === "executed") {
          return { allowed: false, reason: "already_completed", entry: mapped };
        }
        if (mapped.status === "in_flight") {
          return {
            allowed: false,
            reason:
              mapped.bootId !== bootId ? "interrupted_on_restart" : "in_flight",
            entry: mapped,
          };
        }
      }
      const id = randomUUID();
      await sql`
        INSERT INTO "ToolExecutionJournal" (
          "id", "userId", "chatId", "toolCallId", "toolName", "digest", "bootId", "status", "startedAt"
        )
        VALUES (
          ${id}::uuid, ${userId}::uuid, ${chatId}::uuid, ${toolCallId}, ${toolName}, ${digest}, ${bootId}, 'in_flight', now()
        )
        ON CONFLICT ("chatId", "toolCallId")
        DO UPDATE SET
          "status" = 'in_flight',
          "bootId" = EXCLUDED."bootId",
          "startedAt" = now(),
          "finishedAt" = NULL
      `;
      return { allowed: true };
    },
    async finishExecution({ chatId, toolCallId, status }) {
      const sql = await readySql();
      await sql`
        UPDATE "ToolExecutionJournal"
        SET "status" = ${status}, "finishedAt" = now()
        WHERE "chatId" = ${chatId}::uuid AND "toolCallId" = ${toolCallId}
      `.catch(() => null);
    },
    async getEntry({ chatId, toolCallId }) {
      const sql = await readySql();
      const [row] = await sql`
        SELECT * FROM "ToolExecutionJournal"
        WHERE "chatId" = ${chatId}::uuid AND "toolCallId" = ${toolCallId}
        LIMIT 1
      `;
      return row ? mapJournalRow(row) : null;
    },
  };
}

/** Non-enumerable handle on a wrapped tool: the executor asks the pipeline. */
export const PIPELINE_DECIDER = Symbol.for("gpa.approvalPipeline");

export type PipelineDecider = {
  toolName: string;
  decide: (input: unknown) => Promise<PipelineDecision>;
};

export function getPipelineDecider(toolObj: unknown): PipelineDecider | null {
  if (!toolObj || typeof toolObj !== "object") {
    return null;
  }
  const found = (toolObj as Record<symbol, unknown>)[PIPELINE_DECIDER];
  return found ? (found as PipelineDecider) : null;
}

export type ApprovalRefusal = {
  status: "approval_required" | "blocked_by_policy";
  toolName: string;
  reason: string;
  approvalId?: string;
  message: string;
};

function refusal(
  toolName: string,
  reason: string,
  approvalId?: string
): ApprovalRefusal {
  const message =
    reason === "digest_mismatch" || reason === "superseded"
      ? "This action changed after it was approved, so it was not run. It needs a new approval."
      : reason === "denied"
        ? "The owner declined this action. It was not run."
        : reason === "expired"
          ? "The approval expired. The action was not run."
          : reason === "already_executed"
            ? "This approved action already ran once. It was not run again."
            : "This action needs the owner's approval. It was not run.";
  return {
    status: "approval_required",
    toolName,
    reason,
    ...(approvalId ? { approvalId } : {}),
    message,
  };
}

/**
 * Wraps a tool set so every call goes through the ONE approval pipeline
 * (lib/safety/pipeline.ts) — chat, Telegram turns, voice hand-off and
 * background tasks all use this function:
 *
 * - `needsApproval(input)` = the pipeline's verdict is ASK. When the surface
 *   shows cards itself (`approvalOrigin`), the `Approval` row is created
 *   here, bound to the action digest.
 * - `execute(input)` re-decides, refuses BLOCK, and for an asked action runs
 *   only after consuming an approved row whose digest matches this exact
 *   input (status → executed), inside an approved-action scope that the
 *   sending connectors require. The execution journal records it once.
 */
export function applyOwnerPoliciesToToolSet<
  TTools extends Record<string, unknown>,
>(
  tools: TTools,
  opts: {
    userId: string;
    chatId: string;
    approvalMode: OwnerApprovalMode;
    rules: readonly ToolApprovalRuleRecord[];
    hasUntrustedContext?: boolean;
    /** Names of untrusted sources on this turn (shown on the card). */
    untrustedSources?: readonly string[];
    /** The owner's own words on this turn (auto review input). */
    ownerMessages?: readonly string[];
    journalStore?: ToolExecutionJournalStore;
    bootId?: string;
    approvalStore?: ApprovalStore;
    /**
     * Where this surface shows its cards. `null`/absent: the caller creates
     * and consumes approval rows itself (background-task executor; Telegram
     * turns hand asked actions to a task).
     */
    approvalOrigin?: { origin: ApprovalOrigin; originId: string } | null;
    reviewer?: ModelReviewer | null;
    now?: () => Date;
  }
): TTools {
  const pipelineRules = rulesToPipeline(opts.rules);
  const journal = opts.journalStore ?? resolveExecutionJournalStore();
  const now = opts.now ?? (() => new Date());
  const untrustedSources = [
    ...(opts.untrustedSources ?? []),
    ...(opts.hasUntrustedContext && !(opts.untrustedSources ?? []).length
      ? ["outside-content"]
      : []),
  ];
  const wrapped: Record<string, unknown> = {};
  const ruleTargets = new Set(opts.rules.map((r) => r.toolName));

  for (const [toolName, rawTool] of Object.entries(tools)) {
    if (!rawTool || typeof rawTool !== "object") {
      wrapped[toolName] = rawTool;
      continue;
    }
    const toolObj = rawTool as {
      needsApproval?:
        | boolean
        | ((input: unknown, o: unknown) => boolean | Promise<boolean>);
      execute?: (
        input: unknown,
        ctx: {
          toolCallId: string;
          messages: unknown[];
          abortSignal?: AbortSignal;
        }
      ) => Promise<unknown>;
      [key: string]: unknown;
    };

    const staticClass = classifyAction({ toolName, input: {} });
    const dynamicClass = toolName === "cloudExec" || toolName === "macExec";
    if (
      staticClass.actionClass === "read" &&
      staticClass.known &&
      !dynamicClass &&
      !ruleTargets.has(toolName) &&
      !ruleTargets.has("read")
    ) {
      wrapped[toolName] = rawTool;
      continue;
    }

    const toolDefaultAsk = toolObj.needsApproval === true ? true : undefined;
    const cache = new Map<string, Promise<PipelineDecision>>();
    const decide = (input: unknown): Promise<PipelineDecision> => {
      let key = "";
      try {
        key = JSON.stringify(input ?? {});
      } catch {
        key = String(Math.random());
      }
      let hit = cache.get(key);
      if (!hit) {
        hit = decideAction({
          toolName,
          input,
          rules: pipelineRules,
          approvalMode: opts.approvalMode,
          toolDefaultAsk,
          untrustedSources,
          ownerMessages: opts.ownerMessages,
          reviewer: opts.reviewer,
        });
        cache.set(key, hit);
      }
      return hit;
    };

    const approvals = () => opts.approvalStore ?? resolveApprovalStore();
    const originalExecute = toolObj.execute;
    const next: Record<string, unknown> = {
      ...toolObj,
      needsApproval: async (
        input: unknown,
        options?: { toolCallId?: string }
      ) => {
        const decision = await decide(input);
        if (decision.verdict !== "ask") {
          return false;
        }
        if (opts.approvalOrigin && options?.toolCallId) {
          await approvals()
            .create({
              userId: opts.userId,
              actionClass: decision.actionClass,
              toolName,
              actionDigest: decision.digest,
              summary: summarizeAction(toolName, input),
              preview: buildApprovalPreview(decision, input),
              origin: opts.approvalOrigin.origin,
              originId: opts.approvalOrigin.originId,
              toolCallId: options.toolCallId,
              expiresAt: approvalExpiresAt(opts.approvalOrigin.origin, now()),
              now: now(),
            })
            .catch(() => null);
        }
        return true;
      },
    };

    if (typeof originalExecute === "function") {
      next.execute = async (
        input: unknown,
        ctx: {
          toolCallId: string;
          messages: unknown[];
          abortSignal?: AbortSignal;
        }
      ) => {
        const decision = await decide(input);
        if (decision.verdict === "block") {
          return {
            status: "blocked_by_policy" as const,
            toolName,
            reason: "hard_rule",
            message: decision.blockedReason ?? "Blocked by safety policy.",
          } satisfies ApprovalRefusal;
        }

        const callId = ctx?.toolCallId || `call_${randomUUID()}`;
        const proof = currentApprovedAction();
        let approvalId: string | null =
          proof &&
          proof.toolName === toolName &&
          proof.actionDigest === decision.digest
            ? proof.approvalId
            : null;

        if (!approvalId) {
          const row = opts.approvalOrigin
            ? await approvals()
                .findForCall({
                  userId: opts.userId,
                  origin: opts.approvalOrigin.origin,
                  originId: opts.approvalOrigin.originId,
                  toolCallId: callId,
                })
                .catch(() => null)
            : null;
          if (row) {
            const consumed = await approvals().consume({
              userId: opts.userId,
              id: row.id,
              actionDigest: decision.digest,
              now: now(),
            });
            if (!consumed.ok) {
              return refusal(toolName, consumed.reason, row.id);
            }
            approvalId = row.id;
          } else if (decision.verdict === "ask") {
            return refusal(toolName, "not_approved");
          }
        }

        const run = () => originalExecute.call(toolObj, input, ctx);
        const boundId = approvalId;
        const exec = boundId
          ? () =>
              runWithApprovedAction(
                {
                  approvalId: boundId,
                  toolName,
                  actionDigest: decision.digest,
                },
                run
              )
          : run;

        const journaled = Boolean(boundId) || decision.actionClass !== "read";
        if (!journaled) {
          return await exec();
        }
        const guard = await journal
          .beginExecution({
            userId: opts.userId,
            chatId: opts.chatId,
            toolCallId: callId,
            toolName,
            digest: decision.digest,
            bootId: opts.bootId,
          })
          .catch(() => ({ allowed: true as const }));
        if (!guard.allowed) {
          return {
            status: "interrupted_on_restart" as const,
            reason: guard.reason,
            toolName,
            message:
              "This action was mid-flight during a server restart and was marked interrupted so it cannot run or send twice.",
          };
        }
        try {
          const output = await exec();
          await journal
            .finishExecution({
              chatId: opts.chatId,
              toolCallId: callId,
              status: boundId ? "executed" : "completed",
            })
            .catch(() => undefined);
          return output;
        } catch (err) {
          await journal
            .finishExecution({
              chatId: opts.chatId,
              toolCallId: callId,
              status: "failed",
            })
            .catch(() => undefined);
          throw err;
        }
      };
    }
    Object.defineProperty(next, PIPELINE_DECIDER, {
      value: { toolName, decide } satisfies PipelineDecider,
      enumerable: false,
    });
    wrapped[toolName] = next;
  }

  return wrapped as TTools;
}

export { UNSENT_DRAFT_TOOLS } from "./pipeline";
