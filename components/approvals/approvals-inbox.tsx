"use client";

import { CheckIcon, PencilIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "@/components/chat/toast";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { copyText } from "@/lib/ai/model-picker";
import type { ClassWarning } from "@/lib/safety/action-class-table";
import { fillCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";
import { cn, fetcher } from "@/lib/utils";
import {
  ApprovalFields,
  ApprovalWarnings,
  DigestChip,
  HardFloorNote,
} from "./approval-details";

/**
 * Unified Approvals inbox (REDESIGN_PLAN Phase 4): every pending approval
 * from chat, background tasks, routines, Telegram and webhooks in one list,
 * with Allow once / Deny / Edit, and the decided history as the audit trail
 * (who/when/via/what digest, done or not). `ApprovalsInboxView` is pure (the
 * screenshot harness renders it with fake rows); `ApprovalsInbox` loads data.
 */

export type InboxRow = {
  id: string;
  actionClass: string;
  toolName: string;
  actionDigest: string;
  summary: string;
  origin: string;
  originId: string;
  toolCallId: string | null;
  status: string;
  expiresAt: string | null;
  decidedVia: string | null;
  decidedAt: string | null;
  executedAt: string | null;
  createdAt: string;
  preview: {
    fields: { key: string; value: string }[];
    editable: string[];
    warnings: ClassWarning[];
    hardFloor: boolean;
    taskTitle?: string;
  };
};

const TASK_ORIGINS = new Set([
  "task",
  "routine",
  "telegram",
  "webhook",
  "voice",
]);
const LONG = new Set(["body", "content", "description", "prompt"]);

function age(createdAt: string, now: number, copy: UiCopy): string {
  const minutes = Math.max(
    0,
    Math.round((now - new Date(createdAt).getTime()) / 60_000)
  );
  if (minutes < 1) {
    return copy.approvalsJustNow;
  }
  if (minutes < 120) {
    return fillCopy(copy.approvalsAgeMinutes, { minutes });
  }
  return fillCopy(copy.approvalsAgeHours, {
    hours: Math.round(minutes / 60),
  });
}

function when(iso: string | null, locale: UiLocale): string {
  if (!iso) {
    return "—";
  }
  try {
    return new Intl.DateTimeFormat(locale === "tr" ? "tr-TR" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function rowTitle(row: InboxRow, copy: UiCopy): string {
  return copyText(copy, `approvalTitle_${row.toolName}`) || row.summary;
}

function Chip({
  children,
  tone = "muted",
  testId,
}: {
  children: React.ReactNode;
  tone?: "muted" | "warn" | "danger";
  testId?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-medium text-[11px]",
        tone === "muted" &&
          "border-[color:var(--hairline)] bg-muted/40 text-muted-foreground",
        tone === "warn" &&
          "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
        tone === "danger" &&
          "border-destructive/40 bg-destructive/10 text-destructive"
      )}
      data-testid={testId}
    >
      {children}
    </span>
  );
}

function PendingRow({
  row,
  copy,
  locale,
  now,
  busy,
  onDecide,
  onEdit,
}: {
  row: InboxRow;
  copy: UiCopy;
  locale: UiLocale;
  now: number;
  busy: boolean;
  onDecide: (row: InboxRow, decision: "approve" | "deny") => void;
  onEdit: (row: InboxRow, fields: Record<string, string>) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const editable =
    TASK_ORIGINS.has(row.origin) && row.preview.editable.length > 0;
  const expiresMin = row.expiresAt
    ? Math.max(0, Math.ceil((new Date(row.expiresAt).getTime() - now) / 60_000))
    : null;
  const danger =
    row.actionClass === "destructive" || row.actionClass === "purchase";

  return (
    <li
      className="rounded-2xl border border-[color:var(--hairline)] bg-card p-4"
      data-testid={`approval-row-${row.id}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip
          testId="approval-row-class"
          tone={danger ? "danger" : row.preview.hardFloor ? "warn" : "muted"}
        >
          {copyText(copy, `approvalClass_${row.actionClass}`) ||
            row.actionClass}
        </Chip>
        <Chip testId="approval-row-origin">
          {copyText(copy, `approvalOrigin_${row.origin}`) || row.origin}
        </Chip>
        <span className="ml-auto text-[12px] text-muted-foreground">
          {age(row.createdAt, now, copy)}
        </span>
      </div>
      <h3 className="mt-2 break-words font-semibold text-[15px] leading-snug">
        {rowTitle(row, copy)}
      </h3>
      {row.preview.taskTitle ? (
        <p className="mt-0.5 break-words text-[13px] text-muted-foreground">
          {row.preview.taskTitle}
        </p>
      ) : null}

      {editing ? (
        <div className="mt-3 space-y-3" data-testid="approval-edit-form">
          <p className="font-medium text-[13px]">{copy.approvalsEditHeading}</p>
          {row.preview.editable.map((key) => {
            const current =
              draft[key] ??
              row.preview.fields.find((f) => f.key === key)?.value ??
              "";
            const label = copyText(copy, `approvalField_${key}`) || key;
            const fieldId = `approval-edit-${row.id}-${key}`;
            return (
              <div className="space-y-1" key={key}>
                <label
                  className="block font-medium text-muted-foreground text-xs"
                  htmlFor={fieldId}
                >
                  {label}
                </label>
                {LONG.has(key) ? (
                  <textarea
                    className="w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 py-2 text-base"
                    id={fieldId}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, [key]: e.target.value }))
                    }
                    rows={5}
                    value={current}
                  />
                ) : (
                  <input
                    className="w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 py-2 text-base"
                    id={fieldId}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, [key]: e.target.value }))
                    }
                    type="text"
                    value={current}
                  />
                )}
              </div>
            );
          })}
          <p className="text-[12px] text-muted-foreground">
            {copy.approvalEditInvalidates}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              className="inline-flex min-h-11 items-center rounded-full border border-[color:var(--hairline)] px-4 text-[13px]"
              onClick={() => {
                setEditing(false);
                setDraft({});
              }}
              type="button"
            >
              {copy.approvalCancelEdit}
            </button>
            <button
              className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 font-medium text-[13px] text-primary-foreground disabled:opacity-50"
              disabled={busy || Object.keys(draft).length === 0}
              onClick={async () => {
                if (await onEdit(row, draft)) {
                  setEditing(false);
                  setDraft({});
                }
              }}
              type="button"
            >
              {copy.approvalSaveEdit}
            </button>
          </div>
        </div>
      ) : (
        <ApprovalFields
          copy={copy}
          fields={row.preview.fields}
          locale={locale}
        />
      )}

      <ApprovalWarnings copy={copy} warnings={row.preview.warnings} />

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        <DigestChip copy={copy} digest={row.actionDigest} />
        <span data-testid="approval-row-expiry">
          {expiresMin === null
            ? copy.approvalWaitsForYou
            : fillCopy(copy.approvalExpiresIn, { minutes: expiresMin })}
        </span>
      </div>
      {row.preview.hardFloor ? <HardFloorNote copy={copy} /> : null}

      {editing ? null : (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-[color:var(--hairline)] border-t pt-3">
          {row.origin === "chat" ? (
            <Link
              className="mr-auto inline-flex min-h-11 items-center text-[13px] text-primary underline-offset-4 hover:underline"
              href={`/chat/${row.originId}`}
            >
              {copy.approvalsOpenChat}
            </Link>
          ) : null}
          {editable ? (
            <button
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-4 text-[13px]"
              data-testid="approval-row-edit"
              disabled={busy}
              onClick={() => setEditing(true)}
              type="button"
            >
              <PencilIcon className="size-3.5" />
              {copy.approvalEdit}
            </button>
          ) : null}
          <button
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-4 text-[13px] disabled:opacity-50"
            data-testid="approval-row-deny"
            disabled={busy}
            onClick={() => onDecide(row, "deny")}
            type="button"
          >
            <XIcon className="size-3.5" />
            {copy.approvalDeny}
          </button>
          <button
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-4 font-medium text-[13px] text-primary-foreground disabled:opacity-50"
            data-testid="approval-row-allow"
            disabled={busy}
            onClick={() => onDecide(row, "approve")}
            type="button"
          >
            <CheckIcon className="size-3.5" />
            {copy.approvalAllowOnce}
          </button>
        </div>
      )}
    </li>
  );
}

function DecidedRow({
  row,
  copy,
  locale,
}: {
  row: InboxRow;
  copy: UiCopy;
  locale: UiLocale;
}) {
  const status = copyText(copy, `approvalStatus_${row.status}`) || row.status;
  const via = row.decidedVia
    ? copyText(copy, `approvalsVia_${row.decidedVia}`) || row.decidedVia
    : copy.approvalsVia_none;
  const done = row.status === "executed";
  return (
    <li
      className="flex flex-col gap-1 px-4 py-3 text-[13px]"
      data-testid={`approval-decided-${row.id}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="min-w-0 flex-1 break-words font-medium text-[14px]">
          {rowTitle(row, copy)}
        </span>
        <Chip tone={done ? "muted" : "warn"}>
          {done ? copy.approvalsExecutedYes : copy.approvalsExecutedNo}
        </Chip>
      </div>
      <p className="break-words text-muted-foreground">{row.summary}</p>
      <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <span>
          {fillCopy(copy.approvalsDecidedLine, {
            status,
            via,
            when: when(
              row.decidedAt ?? row.executedAt ?? row.createdAt,
              locale
            ),
          })}
        </span>
        <span className="text-[11px]">
          {copyText(copy, `approvalOrigin_${row.origin}`) || row.origin}
        </span>
        <DigestChip copy={copy} digest={row.actionDigest} />
      </p>
    </li>
  );
}

export function ApprovalsInboxView({
  pending,
  decided,
  copy,
  locale,
  busyId = null,
  now = Date.now(),
  onDecide,
  onEdit,
  loadError = false,
  defaultShowHistory = true,
}: {
  pending: InboxRow[];
  decided: InboxRow[];
  copy: UiCopy;
  locale: UiLocale;
  busyId?: string | null;
  now?: number;
  onDecide: (row: InboxRow, decision: "approve" | "deny") => void;
  onEdit: (row: InboxRow, fields: Record<string, string>) => Promise<boolean>;
  loadError?: boolean;
  defaultShowHistory?: boolean;
}) {
  const [showHistory, setShowHistory] = useState(defaultShowHistory);
  return (
    <section
      aria-labelledby="approvals-heading"
      className="space-y-4"
      data-testid="approvals-inbox"
      id="approvals"
    >
      <div>
        <h2
          className="font-semibold text-xl tracking-tight"
          id="approvals-heading"
        >
          {copy.approvalsTitle}
        </h2>
        <p className="mt-1 text-muted-foreground text-sm">
          {copy.approvalsSubtitle}
        </p>
      </div>
      {loadError ? (
        <p className="text-red-600 text-sm">{copy.approvalsLoadError}</p>
      ) : null}
      <div className="space-y-2">
        <h3 className="font-medium text-muted-foreground text-sm">
          {copy.approvalsPendingHeading} ({pending.length})
        </h3>
        {pending.length === 0 ? (
          <p
            className="rounded-2xl border border-[color:var(--hairline)] border-dashed px-4 py-6 text-center text-muted-foreground text-sm"
            data-testid="approvals-empty"
          >
            {copy.approvalsEmpty}
          </p>
        ) : (
          <ul className="space-y-3">
            {pending.map((row) => (
              <PendingRow
                busy={busyId === row.id}
                copy={copy}
                key={row.id}
                locale={locale}
                now={now}
                onDecide={onDecide}
                onEdit={onEdit}
                row={row}
              />
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium text-muted-foreground text-sm">
            {copy.approvalsDecidedHeading}
          </h3>
          <button
            className="min-h-11 rounded-full px-3 text-[13px] text-primary"
            onClick={() => setShowHistory((v) => !v)}
            type="button"
          >
            {showHistory
              ? copy.approvalsHideHistory
              : copy.approvalsShowHistory}
          </button>
        </div>
        {showHistory ? (
          decided.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {copy.approvalsDecidedEmpty}
            </p>
          ) : (
            <ul
              className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card"
              data-testid="approvals-decided"
            >
              {decided.map((row) => (
                <DecidedRow
                  copy={copy}
                  key={row.id}
                  locale={locale}
                  row={row}
                />
              ))}
            </ul>
          )
        ) : null}
      </div>
    </section>
  );
}

type InboxResponse = {
  pending: InboxRow[];
  decided: InboxRow[];
  pendingCount: number;
};

export function ApprovalsInbox({
  defaultShowHistory = false,
}: {
  defaultShowHistory?: boolean;
}) {
  const { copy, locale } = useUiLocale();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const key = `${basePath}/api/approvals`;
  const { mutate: globalMutate } = useSWRConfig();
  const { data, error, mutate } = useSWR<InboxResponse>(key, fetcher, {
    refreshInterval: 10_000,
  });
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = async () => {
    await Promise.all([
      mutate(),
      globalMutate(`${basePath}/api/approvals?count=1`),
      globalMutate("/api/tasks"),
    ]);
  };

  const onDecide = async (row: InboxRow, decision: "approve" | "deny") => {
    setBusyId(row.id);
    try {
      const res = await fetch(`${basePath}/api/approvals/${row.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, digest: row.actionDigest }),
      });
      if (res.status === 409) {
        toast({ type: "error", description: copy.approvalAlreadyDecided });
      } else if (res.ok) {
        toast({
          type: "success",
          description:
            decision === "approve"
              ? copy.approvalsApprovedToast
              : copy.approvalsDeniedToast,
        });
      } else {
        toast({ type: "error", description: copy.approvalsLoadError });
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  const onEdit = async (row: InboxRow, fields: Record<string, string>) => {
    setBusyId(row.id);
    try {
      const res = await fetch(`${basePath}/api/approvals/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields }),
      });
      if (!res.ok) {
        toast({
          type: "error",
          description:
            res.status === 409
              ? copy.approvalAlreadyDecided
              : copy.approvalsEditNotAllowed,
        });
        return false;
      }
      toast({ type: "success", description: copy.approvalsEditedToast });
      await refresh();
      return true;
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ApprovalsInboxView
      busyId={busyId}
      copy={copy}
      decided={data?.decided ?? []}
      defaultShowHistory={defaultShowHistory}
      loadError={Boolean(error)}
      locale={locale}
      onDecide={onDecide}
      onEdit={onEdit}
      pending={data?.pending ?? []}
    />
  );
}
