import "server-only";
import { approvalOriginForTask } from "@/lib/tasks/executor";
import { createPostgresTaskStore } from "@/lib/tasks/runner";
import { buildApprovalRowButtons } from "@/lib/telegram-hardened";
import type { UiLocale } from "@/lib/ui-copy";
import { getCopy } from "@/lib/ui-copy";
import {
  createPostgresVaultStore,
  normalizeSecretName,
  openStaged,
} from "@/lib/vault/secret-vault";
import {
  answerApproval,
  type ContinueTask,
  ensureTaskApprovalRow,
  expireDueApprovals,
  type OnVaultApproved,
} from "./approval-service";
import {
  type ApprovalDecidedVia,
  type ApprovalStore,
  resolveApprovalStore,
} from "./approvals";

/**
 * Production wiring for the approval service (Postgres stores, the Phase 2
 * executor, the vault). Pure logic lives in approval-service.ts so tests can
 * run it with in-memory stores.
 */

export const productionContinueTask: ContinueTask = async ({
  userId,
  taskId,
  decision,
  approvalId,
  note,
}) => {
  const { executeApprovedTask } = await import("@/lib/ai/tools/delegate-task");
  return await executeApprovedTask({
    userId,
    taskId,
    decision,
    approvalId,
    note,
    store: createPostgresTaskStore(),
  });
};

/** A "store this login" approval was allowed: open the staged value, store it. */
export const productionOnVaultApproved: OnVaultApproved = async ({
  userId,
  approval,
  sealed,
}) => {
  if (!sealed || approval.toolName !== "vaultStoreSiteLogin") {
    return;
  }
  const name =
    approval.preview.fields.find((f) => f.key === "name")?.value ?? "";
  if (!name) {
    return;
  }
  const plaintext = openStaged({
    userId,
    name,
    requestId: approval.originId,
    sealed,
  });
  await createPostgresVaultStore().upsertSecret({
    userId,
    name: normalizeSecretName(name),
    provider: "site_login",
    kind: "site_login",
    plaintext,
  });
};

export async function answerApprovalInProduction(opts: {
  userId: string;
  approvalId: string;
  decision: "approved" | "denied";
  via: ApprovalDecidedVia;
  expectedDigest?: string;
  expectedDigestPrefix?: string;
  approvals?: ApprovalStore;
}) {
  return await answerApproval({
    approvals: opts.approvals ?? resolveApprovalStore(),
    userId: opts.userId,
    approvalId: opts.approvalId,
    decision: opts.decision,
    via: opts.via,
    expectedDigest: opts.expectedDigest,
    expectedDigestPrefix: opts.expectedDigestPrefix,
    continueTask: productionContinueTask,
    onVaultApproved: productionOnVaultApproved,
  });
}

export async function expireApprovalsInProduction(now?: Date) {
  return await expireDueApprovals({
    approvals: resolveApprovalStore(),
    continueTask: productionContinueTask,
    now,
  });
}

/** Telegram Allow once / Deny buttons for the row a paused task waits on. */
export async function taskApprovalButtons(
  task: Parameters<typeof ensureTaskApprovalRow>[0]["task"],
  locale: UiLocale
) {
  const row = await ensureTaskApprovalRow({
    approvals: resolveApprovalStore(),
    task,
    origin: approvalOriginForTask(task),
  });
  if (!row || row.status !== "pending") {
    return undefined;
  }
  const copy = getCopy(locale);
  return buildApprovalRowButtons({
    approval: row,
    secret: process.env.TELEGRAM_WEBHOOK_SECRET,
    labels: { approve: copy.approvalAllowOnce, deny: copy.approvalDeny },
  });
}

export async function taskApprovalIdInProduction(
  task: Parameters<typeof ensureTaskApprovalRow>[0]["task"]
): Promise<string | null> {
  const row = await ensureTaskApprovalRow({
    approvals: resolveApprovalStore(),
    task,
    origin: approvalOriginForTask(task),
  });
  return row?.id ?? null;
}
