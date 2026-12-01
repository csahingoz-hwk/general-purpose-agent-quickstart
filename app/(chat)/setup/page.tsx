"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { connectGithubAccount } from "@/app/(auth)/actions";
import { SubpageHeader } from "@/components/chat/subpage-header";
import { toast } from "@/components/chat/toast";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { getCatalogEntry } from "@/lib/ai/catalog";
import { copyText } from "@/lib/ai/model-picker";
import {
  type SetupHubSection,
  type SetupRow,
  setupRowCopyKeys,
} from "@/lib/setup-status";
import { fillCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";
import { cn } from "@/lib/utils";

type SetupStatusResponse = {
  sections: SetupHubSection[];
  googleConnected: boolean;
  githubConnected: boolean;
};

type UsageResponse = {
  byModel?: Array<{
    model: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
  }>;
};

/** Older Setup anchors still linked from chat answers and cards. */
const LEGACY_ANCHORS: Partial<Record<SetupRow["id"], string[]>> = {
  model_cloud: ["core_ai"],
  model_copilot: ["copilot_fallback"],
  gmail: ["google_workspace"],
  database: ["database_vault"],
  redis: ["redis_store"],
  voice: ["gemini_live"],
  mac_mini: ["mac_bridge"],
  gcp_spend: ["gcp_billing"],
};

async function jsonFetcher<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("setup_status_failed");
  }
  return response.json() as Promise<T>;
}

export default function SetupPage() {
  return (
    <Suspense fallback={<div className="h-dvh w-full bg-background" />}>
      <SetupPageContent />
    </Suspense>
  );
}

function laneLabel(model: string, copy: UiCopy): string {
  const lane = getCatalogEntry(model)?.lane;
  if (!lane) {
    return copy.lane_media;
  }
  return copyText(copy, `lane_${lane.replace("-", "_")}`) || lane;
}

function statusClass(status: SetupRow["status"]) {
  switch (status) {
    case "ready":
      return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300";
    case "action_needed":
      return "bg-amber-500/15 text-amber-800 dark:text-amber-300";
    default:
      return "bg-muted text-muted-foreground";
  }
}

function RowAction({
  row,
  copy,
  busy,
  onDisconnect,
}: {
  row: SetupRow;
  copy: UiCopy;
  busy: boolean;
  onDisconnect: (target: "google" | "github") => void;
}) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const buttonClass =
    "inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 font-medium text-xs";
  const action = row.action;
  if (action.kind === "connect_google") {
    return (
      <a
        className={cn(
          buttonClass,
          "bg-primary text-primary-foreground hover:bg-primary/90"
        )}
        data-testid={`setup-connect-${row.id}`}
        href={`${basePath}/connect/google/start?returnTo=${encodeURIComponent("/setup?connected=google")}`}
      >
        {copy.setupConnect}
      </a>
    );
  }
  if (action.kind === "connect_github") {
    return (
      <form action={connectGithubAccount}>
        <input name="returnTo" type="hidden" value="/setup?connected=github" />
        <button
          className={cn(
            buttonClass,
            "bg-primary text-primary-foreground hover:bg-primary/90"
          )}
          data-testid={`setup-connect-${row.id}`}
          type="submit"
        >
          {copy.setupConnect}
        </button>
      </form>
    );
  }
  if (action.kind === "link") {
    const internal = action.href.startsWith("/");
    return (
      <a
        className={cn(
          buttonClass,
          "border border-[color:var(--hairline)] bg-background text-foreground hover:bg-muted"
        )}
        data-testid={`setup-link-${row.id}`}
        href={internal ? `${basePath}${action.href}` : action.href}
        rel={internal ? undefined : "noopener noreferrer"}
        target={internal ? undefined : "_blank"}
      >
        {copyText(copy, action.labelKey) || copy.setupOpen}
        {!internal && <ExternalLinkIcon className="size-3.5" />}
      </a>
    );
  }
  if (
    row.status === "ready" &&
    (row.id === "gmail" || row.id === "github") &&
    row.section === "you_connect"
  ) {
    return (
      <button
        className={cn(
          buttonClass,
          "border border-[color:var(--hairline)] text-muted-foreground hover:bg-muted hover:text-foreground"
        )}
        disabled={busy}
        onClick={() => onDisconnect(row.id === "gmail" ? "google" : "github")}
        type="button"
      >
        {copy.setupDisconnect}
      </button>
    );
  }
  return null;
}

function SetupRowItem({
  row,
  copy,
  busy,
  onDisconnect,
}: {
  row: SetupRow;
  copy: UiCopy;
  busy: boolean;
  onDisconnect: (target: "google" | "github") => void;
}) {
  const keys = setupRowCopyKeys(row);
  const text = fillCopy(copyText(copy, keys.text), row.params ?? {});
  return (
    <li
      className="flex scroll-mt-20 flex-col items-start justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
      data-status={row.status}
      data-testid={`setup-row-${row.id}`}
      id={`setup-${row.id}`}
    >
      {(LEGACY_ANCHORS[row.id] ?? []).map((legacy) => (
        <span className="sr-only" id={`setup-${legacy}`} key={legacy} />
      ))}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-foreground">
            {copyText(copy, keys.label)}
          </p>
          <span
            className={cn(
              "inline-flex items-center rounded-full px-2 py-0.5 font-medium text-[11px]",
              statusClass(row.status)
            )}
            data-testid={`setup-status-${row.id}`}
          >
            {copyText(copy, `setupStatus_${row.status}`)}
          </span>
        </div>
        <p className="mt-1 break-words text-[13px] text-muted-foreground leading-snug [overflow-wrap:anywhere]">
          {text}
        </p>
        {row.missingSettings.length > 0 && (
          <p
            className="mt-1 break-words font-mono text-[11.5px] text-muted-foreground/90 [overflow-wrap:anywhere]"
            data-testid={`setup-missing-${row.id}`}
          >
            {fillCopy(copy.setupMissingSettings, {
              vars: row.missingSettings.join(", "),
            })}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <RowAction
          busy={busy}
          copy={copy}
          onDisconnect={onDisconnect}
          row={row}
        />
      </div>
    </li>
  );
}

function TokenTable({
  usage,
  copy,
  locale,
}: {
  usage: UsageResponse | undefined;
  copy: UiCopy;
  locale: UiLocale;
}) {
  const rows = (usage?.byModel ?? []).filter((r) => r.calls > 0);
  const fmt = new Intl.NumberFormat(locale === "tr" ? "tr-TR" : "en-GB");
  return (
    <div className="px-4 py-3.5" data-testid="setup-token-table">
      <p className="font-medium text-foreground text-sm">
        {copy.setupTokensHeading}
      </p>
      {rows.length === 0 ? (
        <p className="mt-1 text-[13px] text-muted-foreground">
          {copy.setupTokensEmpty}
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[20rem] text-left text-[13px]">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">
                  {copy.setupTokensColModel}
                </th>
                <th className="py-1 pr-3 font-medium">
                  {copy.setupTokensColLane}
                </th>
                <th className="py-1 pr-3 text-right font-medium">
                  {copy.setupTokensColIn}
                </th>
                <th className="py-1 text-right font-medium">
                  {copy.setupTokensColOut}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  className="border-[color:var(--hairline)] border-t"
                  key={row.model}
                >
                  <td className="py-1.5 pr-3">
                    {getCatalogEntry(row.model)?.label[locale] ?? row.model}
                  </td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {laneLabel(row.model, copy)}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {fmt.format(row.inputTokens)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {fmt.format(row.outputTokens)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SetupPageContent() {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const searchParams = useSearchParams();
  const { mutate: globalMutate } = useSWRConfig();
  const { locale, copy } = useUiLocale();
  const [busy, setBusy] = useState(false);

  const connectedParam = searchParams.get("connected");
  const { data, error, isLoading, mutate } = useSWR<SetupStatusResponse>(
    `${basePath}/api/setup-status${connectedParam ? "?refresh=1" : ""}`,
    jsonFetcher<SetupStatusResponse>,
    {
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      revalidateOnMount: true,
      dedupingInterval: 2000,
    }
  );
  const { data: usage } = useSWR<UsageResponse>(
    `${basePath}/api/usage`,
    jsonFetcher<UsageResponse>,
    { revalidateOnFocus: false }
  );

  useEffect(() => {
    if (connectedParam === "google") {
      toast({ type: "success", description: copy.toastGoogleConnected });
    } else if (connectedParam === "github") {
      toast({ type: "success", description: copy.toastGithubConnected });
    }
  }, [connectedParam, copy.toastGoogleConnected, copy.toastGithubConnected]);

  // Jump to the row named in the URL hash once the rows exist.
  useEffect(() => {
    if (!data || typeof window === "undefined" || !window.location.hash) {
      return;
    }
    const target = document.getElementById(window.location.hash.slice(1));
    target?.scrollIntoView({ block: "center" });
  }, [data]);

  async function handleDisconnect(target: "google" | "github") {
    setBusy(true);
    try {
      const res = await fetch(`${basePath}/api/connectors?provider=${target}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await Promise.all([
          mutate(),
          globalMutate(`${basePath}/api/connectors`),
        ]);
        toast({
          type: "success",
          description:
            target === "google"
              ? copy.toastGoogleDisconnected
              : copy.toastGithubDisconnected,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="h-dvh w-full overflow-y-auto overflow-x-hidden bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader />

        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            {copy.setupHubHeading}
          </h1>
          <p className="mt-1 text-muted-foreground text-sm">
            {copy.setupHubSubtitle}
          </p>
        </div>

        {error && !data ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[color:var(--hairline)] bg-card p-4 text-sm"
            data-testid="setup-checklist-error"
          >
            <p className="text-muted-foreground">{copy.setupLoadError}</p>
            <button
              className="inline-flex min-h-10 items-center rounded-full border border-[color:var(--hairline)] bg-background px-4 font-medium text-foreground text-xs hover:bg-muted"
              onClick={() => mutate()}
              type="button"
            >
              {copy.setupRetry}
            </button>
          </div>
        ) : null}

        {isLoading && !data ? (
          <div
            className="h-64 animate-pulse rounded-2xl border border-[color:var(--hairline)] bg-card"
            data-testid="setup-checklist-skeleton"
          />
        ) : null}

        {(data?.sections ?? []).map((section) => (
          <section
            aria-labelledby={`setup-section-${section.id}`}
            className="space-y-2"
            data-testid={`setup-section-${section.id}`}
            key={section.id}
          >
            <div>
              <h2
                className="font-semibold text-base tracking-tight"
                id={`setup-section-${section.id}`}
              >
                {copyText(copy, `setupSection_${section.id}`)}
              </h2>
              <p className="text-[13px] text-muted-foreground">
                {copyText(copy, `setupSectionHint_${section.id}`)}
              </p>
            </div>
            <ul className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card text-sm">
              {section.rows.map((row) => (
                <SetupRowItem
                  busy={busy}
                  copy={copy}
                  key={row.id}
                  onDisconnect={handleDisconnect}
                  row={row}
                />
              ))}
              {section.id === "usage" && (
                <li>
                  <TokenTable copy={copy} locale={locale} usage={usage} />
                </li>
              )}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
