import type { VertexCloudBillingStatus } from "@/lib/billing/vertex-cloud-usage";
import {
  FIRECRAWL_KEY_CREATE_URL,
  isFirecrawlConfigured,
  VERCEL_ENV_VARS_URL,
} from "@/lib/connectors/firecrawl";
import type { GoogleWorkspaceHealthResult } from "@/lib/connectors/google-health";
import type { CloudBillingMissingCode } from "@/lib/ui-copy";

export type SetupChecklistItem = {
  id: string;
  label: string;
  summary: string;
  status: "ready" | "action_needed" | "optional";
  actionKind: "none" | "connect_google" | "connect_github" | "external_link";
  externalUrl?: string;
  externalLabel?: string;
  secondaryExternalUrl?: string;
  secondaryExternalLabel?: string;
  connectedProvider?: "google" | "github";
  variant?: string;
  meta?: {
    disabledServices?: string[];
    projectNumber?: string | null;
    billingUsedUsd?: number;
    billingRemainingUsd?: number | null;
    billingMissingCode?: CloudBillingMissingCode | null;
    billingMissingDetail?: string | null;
    billingMissingReason?: string | null;
    billingProjectId?: string | null;
    billingAccountId?: string | null;
  };
};

export type SetupStatusPayload = {
  /** Phase 3 Setup hub. */
  sections: SetupHubSection[];
  /** Older flat checklist (kept for the Usage and Routines pages). */
  items: SetupChecklistItem[];
  googleConnected: boolean;
  githubConnected: boolean;
  googleSignInReady: boolean;
  githubOAuthReady: boolean;
  vaultReady: boolean;
};

export type SetupStatusProbes = {
  redisReady: boolean;
  storedSecretNames: string[];
  googleHealth: GoogleWorkspaceHealthResult | null;
  gcpBilling: VertexCloudBillingStatus | null;
};

type CachedSetupProbes = {
  probes: SetupStatusProbes;
  expiresAt: number;
};

const setupProbesCache = new Map<string, CachedSetupProbes>();
export const SETUP_STATUS_PROBES_TTL_MS = 10 * 60_000;

export function clearSetupProbesCache(userId?: string): void {
  if (userId) {
    setupProbesCache.delete(userId);
    return;
  }
  setupProbesCache.clear();
}

export function buildFirecrawlChecklistItem(
  firecrawlReady: boolean = isFirecrawlConfigured()
): SetupChecklistItem {
  if (firecrawlReady) {
    return {
      id: "firecrawl",
      label: "Firecrawl web search, scrape & site map",
      summary:
        "Active via FIRECRAWL_API_KEY in Vercel environment variables — server-side search, clean URL-to-Markdown scrape, and site mapping.",
      status: "ready",
      actionKind: "external_link",
      externalUrl: FIRECRAWL_KEY_CREATE_URL,
      externalLabel: "Manage key",
    };
  }
  return {
    id: "firecrawl",
    label: "Firecrawl web search, scrape & site map",
    summary:
      "Optional — There is no in-app API key input field. Connect in 2 steps: 1) Get your key at firecrawl.dev. 2) Add FIRECRAWL_API_KEY in Vercel Environment Variables and redeploy.",
    status: "optional",
    actionKind: "external_link",
    externalUrl: FIRECRAWL_KEY_CREATE_URL,
    externalLabel: "1. Get Firecrawl key",
    secondaryExternalUrl: VERCEL_ENV_VARS_URL,
    secondaryExternalLabel: "2. Vercel Env Variables",
  };
}

/**
 * Resolves `/api/setup-status` by caching only slow network/DB probes while
 * ALWAYS recomputing cheap server env flags (such as `FIRECRAWL_API_KEY`,
 * Vertex WIF, Cloud Computer, Mac Bridge, and Copilot token presence) live on
 * every request. Never caches a stale "not connected" state for env-backed
 * connectors.
 */
export async function resolveSetupStatusWithLiveEnv<T>(opts: {
  userId: string;
  forceRefresh?: boolean;
  now?: number;
  loadProbes: () => Promise<SetupStatusProbes>;
  assemble: (probes: SetupStatusProbes) => T;
}): Promise<T> {
  const now = opts.now ?? Date.now();
  let probes: SetupStatusProbes | null = null;

  if (!opts.forceRefresh) {
    const cached = setupProbesCache.get(opts.userId);
    if (cached && cached.expiresAt > now) {
      probes = cached.probes;
    }
  }

  if (!probes) {
    probes = await opts.loadProbes();
    setupProbesCache.set(opts.userId, {
      probes,
      expiresAt: now + SETUP_STATUS_PROBES_TTL_MS,
    });
  }

  return opts.assemble(probes);
}

// ---------------------------------------------------------------------------
// Phase 3: Setup hub (sections, rows, plain-language status). Pure: the route
// passes in live flags, so tests can flip one setting and see its row change.
// Row text lives in lib/ui-copy.ts (`setupRow_<id>_label|ready|missing`).
// ---------------------------------------------------------------------------

export type SetupSectionId =
  | "models"
  | "you_connect"
  | "set_up_for_you"
  | "devices"
  | "usage";

export type SetupRowId =
  | "model_cloud"
  | "model_copilot"
  | "model_mac_claude"
  | "model_mac_codex"
  | "gmail"
  | "calendar"
  | "drive"
  | "github"
  | "database"
  | "vault"
  | "redis"
  | "files"
  | "schedule"
  | "firecrawl"
  | "telegram"
  | "voice"
  | "cloud_computer"
  | "mac_mini"
  | "gcp_spend"
  | "budget_alert";

export type SetupRowStatus = "ready" | "action_needed" | "optional" | "later";

export type SetupRowAction =
  | { kind: "none" }
  | { kind: "connect_google" }
  | { kind: "connect_github" }
  | { kind: "link"; href: string; labelKey: SetupLinkLabelKey };

export type SetupLinkLabelKey =
  | "setupOpenBilling"
  | "setupCreateBudgetAlert"
  | "setupHowToConnect"
  | "setupOpenDevices"
  | "setupReconnect"
  | "setupOpen";

export type SetupRow = {
  id: SetupRowId;
  section: SetupSectionId;
  status: SetupRowStatus;
  /**
   * Which copy variant to show: `ready`, `missing`, or a named variant
   * (`unreachable`, `unknown`, `ready_no_budget`, `service_off`,
   * `signin_missing`).
   */
  variant: string;
  /** Env var names that are not set (names only, never values). */
  missingSettings: string[];
  action: SetupRowAction;
  /** Values for `{placeholders}` in the row text. */
  params?: Record<string, string>;
};

export type SetupHubSection = { id: SetupSectionId; rows: SetupRow[] };

export type SetupHubInput = {
  /** True when the named env var is set (value never read here). */
  hasEnv: (name: string) => boolean;
  vertexReady: boolean;
  copilotReady: boolean;
  cloudComputerReady: boolean;
  macModelBridgeOnline: boolean;
  macLegacyBridgeReady: boolean;
  redisReachable: boolean;
  vaultReady: boolean;
  voiceReady: boolean;
  routinesEnabled: boolean;
  telegramReady: boolean;
  googleSignInReady: boolean;
  googleConnected: boolean;
  googleDisabledServices: readonly string[];
  googleEnableApiUrl?: string | null;
  githubConnected: boolean;
  githubOAuthReady: boolean;
  billing: {
    reachable: boolean;
    spentUsd: number | null;
    leftUsd: number | null;
    currency: string;
    consoleUrl: string;
    budgetAlertConfigured: boolean | null;
    budgetAlertUrl: string;
    exportVarsMissing: readonly string[];
    howToConnectUrl: string;
  } | null;
};

const GOOGLE_SERVICE_BY_ROW: Record<"gmail" | "calendar" | "drive", string> = {
  gmail: "Gmail",
  calendar: "Google Calendar",
  drive: "Google Drive",
};

function envRow(
  input: SetupHubInput,
  id: SetupRowId,
  section: SetupSectionId,
  names: readonly string[],
  extraReady = true,
  missingStatus: SetupRowStatus = "action_needed"
): SetupRow {
  const missingSettings = names.filter((name) => !input.hasEnv(name));
  const ready = missingSettings.length === 0 && extraReady;
  return {
    id,
    section,
    status: ready ? "ready" : missingStatus,
    variant: ready ? "ready" : "missing",
    missingSettings,
    action: { kind: "none" },
  };
}

function money(value: number, currency: string): string {
  const symbol = currency === "USD" ? "$" : `${currency} `;
  return `${symbol}${value.toFixed(2)}`;
}

export function buildSetupHub(input: SetupHubInput): SetupHubSection[] {
  const models: SetupRow[] = [
    {
      ...envRow(
        input,
        "model_cloud",
        "models",
        ["GOOGLE_VERTEX_PROJECT_ID", "GOOGLE_VERTEX_WORKLOAD_AUDIENCE"],
        input.vertexReady
      ),
    },
    {
      ...envRow(
        input,
        "model_copilot",
        "models",
        ["COPILOT_GITHUB_TOKEN"],
        input.copilotReady
      ),
    },
    ...(["model_mac_claude", "model_mac_codex"] as const).map(
      (id): SetupRow => ({
        id,
        section: "models",
        status: input.macModelBridgeOnline ? "ready" : "later",
        variant: input.macModelBridgeOnline ? "ready" : "missing",
        missingSettings: [],
        action: input.macModelBridgeOnline
          ? { kind: "none" }
          : {
              kind: "link",
              href: "/setup#setup-mac_mini",
              labelKey: "setupOpenDevices",
            },
      })
    ),
  ];

  const googleRows = (["gmail", "calendar", "drive"] as const).map(
    (id): SetupRow => {
      const service = GOOGLE_SERVICE_BY_ROW[id];
      if (input.googleConnected) {
        const off = input.googleDisabledServices.includes(service);
        return {
          id,
          section: "you_connect",
          status: off ? "action_needed" : "ready",
          variant: off ? "service_off" : "ready",
          missingSettings: [],
          action:
            off && input.googleEnableApiUrl
              ? {
                  kind: "link",
                  href: input.googleEnableApiUrl,
                  labelKey: "setupOpen",
                }
              : { kind: "none" },
          params: { service },
        };
      }
      return {
        id,
        section: "you_connect",
        status: "action_needed",
        variant: input.googleSignInReady ? "missing" : "signin_missing",
        missingSettings: input.googleSignInReady
          ? []
          : ["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET"].filter(
              (name) => !input.hasEnv(name)
            ),
        action: input.googleSignInReady
          ? { kind: "connect_google" }
          : { kind: "none" },
      };
    }
  );
  const github: SetupRow = input.githubConnected
    ? {
        id: "github",
        section: "you_connect",
        status: "ready",
        variant: "ready",
        missingSettings: [],
        action: { kind: "none" },
      }
    : {
        id: "github",
        section: "you_connect",
        status: "action_needed",
        variant: "missing",
        missingSettings: input.githubOAuthReady
          ? []
          : ["AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET"].filter(
              (name) => !input.hasEnv(name)
            ),
        action: input.githubOAuthReady
          ? { kind: "connect_github" }
          : { kind: "none" },
      };

  const redisSet = input.hasEnv("REDIS_URL");
  const redis: SetupRow = {
    id: "redis",
    section: "set_up_for_you",
    status: redisSet && input.redisReachable ? "ready" : "action_needed",
    variant:
      redisSet && input.redisReachable
        ? "ready"
        : redisSet
          ? "unreachable"
          : "missing",
    missingSettings: redisSet ? [] : ["REDIS_URL"],
    action: { kind: "none" },
  };

  const setUpForYou: SetupRow[] = [
    envRow(input, "database", "set_up_for_you", ["POSTGRES_URL"]),
    envRow(
      input,
      "vault",
      "set_up_for_you",
      ["SECRET_VAULT_KEY"],
      input.vaultReady
    ),
    redis,
    envRow(input, "files", "set_up_for_you", ["BLOB_READ_WRITE_TOKEN"]),
    envRow(
      input,
      "schedule",
      "set_up_for_you",
      ["CRON_SECRET"],
      input.routinesEnabled
    ),
    {
      ...envRow(input, "firecrawl", "set_up_for_you", ["FIRECRAWL_API_KEY"]),
      action: {
        kind: "link",
        href: FIRECRAWL_KEY_CREATE_URL,
        labelKey: "setupHowToConnect",
      },
    },
    envRow(
      input,
      "telegram",
      "set_up_for_you",
      ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"],
      input.telegramReady
    ),
    {
      ...envRow(input, "voice", "set_up_for_you", [], input.voiceReady),
      missingSettings: input.voiceReady
        ? []
        : input.vertexReady
          ? ["VOICE_ENABLED"]
          : ["GOOGLE_VERTEX_PROJECT_ID"].filter((n) => !input.hasEnv(n)),
    },
    envRow(
      input,
      "cloud_computer",
      "set_up_for_you",
      ["CLOUD_COMPUTER_RELAY_URL", "CLOUD_COMPUTER_HMAC_SECRET"],
      input.cloudComputerReady
    ),
  ];

  const devices: SetupRow[] = [
    {
      id: "mac_mini",
      section: "devices",
      status:
        input.macModelBridgeOnline || input.macLegacyBridgeReady
          ? "ready"
          : "later",
      variant:
        input.macModelBridgeOnline || input.macLegacyBridgeReady
          ? "ready"
          : "missing",
      missingSettings: [],
      action: { kind: "none" },
    },
  ];

  const billing = input.billing;
  const spend: SetupRow =
    billing?.reachable && billing.spentUsd !== null
      ? {
          id: "gcp_spend",
          section: "usage",
          status: "ready",
          variant: billing.leftUsd !== null ? "ready" : "ready_no_budget",
          missingSettings: [],
          action: {
            kind: "link",
            href: billing.consoleUrl,
            labelKey: "setupOpenBilling",
          },
          params: {
            spent: money(billing.spentUsd, billing.currency),
            left:
              billing.leftUsd !== null
                ? money(billing.leftUsd, billing.currency)
                : "",
          },
        }
      : {
          id: "gcp_spend",
          section: "usage",
          status: "action_needed",
          variant: "missing",
          missingSettings: [...(billing?.exportVarsMissing ?? [])],
          action: {
            kind: "link",
            href:
              billing?.howToConnectUrl ??
              "https://console.cloud.google.com/billing/export",
            labelKey: "setupHowToConnect",
          },
        };
  const alertState = billing?.budgetAlertConfigured ?? null;
  const budgetAlert: SetupRow = {
    id: "budget_alert",
    section: "usage",
    status: alertState === true ? "ready" : "action_needed",
    variant:
      alertState === true
        ? "ready"
        : alertState === false
          ? "missing"
          : "unknown",
    missingSettings: [],
    action: {
      kind: "link",
      href:
        billing?.budgetAlertUrl ??
        "https://console.cloud.google.com/billing/budgets",
      labelKey:
        alertState === true ? "setupOpenBilling" : "setupCreateBudgetAlert",
    },
  };

  return [
    { id: "models", rows: models },
    { id: "you_connect", rows: [...googleRows, github] },
    { id: "set_up_for_you", rows: setUpForYou },
    { id: "devices", rows: devices },
    { id: "usage", rows: [spend, budgetAlert] },
  ];
}

/** Every copy key a Setup row can render (used by the EN/TR completeness test). */
export function setupRowCopyKeys(row: Pick<SetupRow, "id" | "variant">): {
  label: string;
  text: string;
} {
  const label = `setupRow_${row.id}_label`;
  if (row.variant === "service_off") {
    return { label, text: "setupRowGoogleServiceOff" };
  }
  if (row.variant === "signin_missing") {
    return { label, text: "setupRowGoogleSignInMissing" };
  }
  return { label, text: `setupRow_${row.id}_${row.variant}` };
}
