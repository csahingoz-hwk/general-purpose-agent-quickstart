"use client";

import { ExternalLinkIcon } from "lucide-react";
import { getCatalogEntry } from "@/lib/ai/catalog";
import { copyText } from "@/lib/ai/model-picker";
import {
  type SetupHubSection,
  type SetupRow,
  setupRowCopyKeys,
} from "@/lib/setup-hub";
import { fillCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";
import { cn } from "@/lib/utils";

export type SetupUsageResponse = {
  byModel?: Array<{
    model: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
  }>;
};

/** Server action for the GitHub Connect form (kept out of this file). */
export type GithubConnectAction = (formData: FormData) => void | Promise<void>;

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
  githubAction,
}: {
  row: SetupRow;
  copy: UiCopy;
  busy: boolean;
  onDisconnect: (target: "google" | "github") => void;
  githubAction?: GithubConnectAction;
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
      <form action={githubAction}>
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
  githubAction,
}: {
  row: SetupRow;
  copy: UiCopy;
  busy: boolean;
  onDisconnect: (target: "google" | "github") => void;
  githubAction?: GithubConnectAction;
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
          githubAction={githubAction}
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
  usage: SetupUsageResponse | undefined;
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

/** The Setup hub sections (Models, You connect, Set up for you, Devices, Usage). */
export function SetupHubSections({
  sections,
  usage,
  copy,
  locale,
  busy = false,
  onDisconnect = () => undefined,
  githubAction,
}: {
  sections: SetupHubSection[];
  usage?: SetupUsageResponse;
  copy: UiCopy;
  locale: UiLocale;
  busy?: boolean;
  onDisconnect?: (target: "google" | "github") => void;
  githubAction?: GithubConnectAction;
}) {
  return (
    <>
      {sections.map((section) => (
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
                githubAction={githubAction}
                key={row.id}
                onDisconnect={onDisconnect}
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
    </>
  );
}
