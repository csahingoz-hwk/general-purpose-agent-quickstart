"use client";

import {
  AlertTriangleIcon,
  GlobeIcon,
  KeyRoundIcon,
  PackageIcon,
  ShieldAlertIcon,
  Undo2Icon,
  WalletIcon,
} from "lucide-react";
import { copyText } from "@/lib/ai/model-picker";
import type { ClassWarning } from "@/lib/safety/action-class-table";
import { fillCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";
import { cn } from "@/lib/utils";

/**
 * Shared, presentational pieces of an approval (§6.3): exactly what will
 * happen, the short check code and the warnings. Used by the chat card, the
 * Approvals inbox and the vault confirmation. Pure: no data fetching.
 */

export type ApprovalFieldView = { key: string; value: string };

export function sourceLabel(source: string, copy: UiCopy): string {
  const [kind, detail] = source.split(":", 2);
  const label = copyText(copy, `approvalSource_${kind}`);
  if (label) {
    return detail ? `${label} (${detail})` : label;
  }
  return source;
}

export function warningText(warning: ClassWarning, copy: UiCopy): string {
  switch (warning.code) {
    case "irreversible":
      return copy.approvalWarnIrreversible;
    case "shares_outside":
      return copy.approvalWarnSharesOutside;
    case "spends_money":
      return copy.approvalWarnSpendsMoney;
    case "stores_credential":
      return copy.approvalWarnStoresCredential;
    case "installs_software":
      return copy.approvalWarnInstalls;
    case "untrusted_source":
      return fillCopy(copy.approvalWarnUntrusted, {
        source: sourceLabel(warning.source, copy),
      });
    default:
      return copy.approvalWarnSuspicious;
  }
}

function WarningIcon({ code }: { code: ClassWarning["code"] }) {
  const cls = "mt-0.5 size-4 shrink-0";
  switch (code) {
    case "irreversible":
      return <Undo2Icon className={cls} />;
    case "shares_outside":
      return <GlobeIcon className={cls} />;
    case "spends_money":
      return <WalletIcon className={cls} />;
    case "stores_credential":
      return <KeyRoundIcon className={cls} />;
    case "installs_software":
      return <PackageIcon className={cls} />;
    case "untrusted_source":
      return <ShieldAlertIcon className={cls} />;
    default:
      return <AlertTriangleIcon className={cls} />;
  }
}

export function ApprovalWarnings({
  warnings,
  copy,
}: {
  warnings: readonly ClassWarning[];
  copy: UiCopy;
}) {
  if (warnings.length === 0) {
    return null;
  }
  return (
    <ul className="mt-3 space-y-1.5" data-testid="approval-warnings">
      {warnings.map((w) => (
        <li
          className={cn(
            "flex items-start gap-2 rounded-xl px-3 py-2 text-[13px] leading-snug",
            w.code === "untrusted_source" ||
              w.code === "suspicious_instructions"
              ? "bg-destructive/10 text-destructive"
              : "bg-amber-500/10 text-amber-900 dark:text-amber-200"
          )}
          data-testid={`approval-warning-${w.code}`}
          key={`${w.code}:${"source" in w ? w.source : ""}`}
        >
          <WarningIcon code={w.code} />
          <span className="min-w-0 break-words">{warningText(w, copy)}</span>
        </li>
      ))}
    </ul>
  );
}

function fieldLabel(key: string, copy: UiCopy): string {
  return copyText(copy, `approvalField_${key}`) || key;
}

function formatValue(key: string, value: string, locale: UiLocale): string {
  if ((key === "startIso" || key === "endIso") && value) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      try {
        return new Intl.DateTimeFormat(locale === "tr" ? "tr-TR" : "en-GB", {
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }).format(date);
      } catch {
        return value;
      }
    }
  }
  return value;
}

const LONG_FIELDS = new Set(["body", "content", "description", "prompt"]);

export function ApprovalFields({
  fields,
  copy,
  locale,
}: {
  fields: readonly ApprovalFieldView[];
  copy: UiCopy;
  locale: UiLocale;
}) {
  if (fields.length === 0) {
    return null;
  }
  return (
    <dl
      className="mt-3 divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-muted/20 text-[14px]"
      data-testid="approval-fields"
    >
      {fields.map((f) =>
        LONG_FIELDS.has(f.key) ? (
          <div className="px-3.5 py-2.5" key={f.key}>
            <dt className="font-medium text-muted-foreground text-xs">
              {fieldLabel(f.key, copy)}
            </dt>
            <dd
              className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-[15px] text-foreground leading-relaxed"
              data-testid={`approval-field-${f.key}`}
            >
              {f.value}
            </dd>
          </div>
        ) : (
          <div
            className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3.5 py-2.5"
            key={f.key}
          >
            <dt className="w-24 shrink-0 font-medium text-muted-foreground text-xs">
              {fieldLabel(f.key, copy)}
            </dt>
            <dd
              className={cn(
                "min-w-0 flex-1 break-words text-foreground",
                f.key === "command" && "font-mono text-[13px]"
              )}
              data-testid={`approval-field-${f.key}`}
            >
              {formatValue(f.key, f.value, locale)}
            </dd>
          </div>
        )
      )}
    </dl>
  );
}

export function DigestChip({ digest, copy }: { digest: string; copy: UiCopy }) {
  if (!digest) {
    return null;
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-[color:var(--hairline)] bg-background px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
      data-testid="approval-digest"
      title={digest}
    >
      {copy.approvalDigestLabel}: {digest.slice(0, 8)}
    </span>
  );
}

export function HardFloorNote({ copy }: { copy: UiCopy }) {
  return (
    <p
      className="mt-2 text-[12px] text-muted-foreground"
      data-testid="approval-hard-floor-note"
    >
      {copy.approvalHardFloorNote}
    </p>
  );
}
