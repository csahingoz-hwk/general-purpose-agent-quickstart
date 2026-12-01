/**
 * Phase 3 Setup hub — sections and rows with plain-language status. Pure and
 * browser-safe (no server imports): the route passes in live flags, the page
 * and the screenshot harness render the same rows. Text: lib/ui-copy.ts
 * (`setupRow_<id>_label|ready|missing|...`).
 */
import { FIRECRAWL_KEY_CREATE_URL } from "@/lib/ui-copy";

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
  | "google_send"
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
  | "setupReconnectForSending"
  | "setupOpenVault"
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
  /** Phase 4: real sends switched on (CONNECTOR_SENDS_ENABLED). */
  connectorSendsEnabled?: boolean;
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

  // Phase 4: sending needs wider Google permissions, granted once by the
  // owner ("Reconnect for sending"); every send still asks (hard floor).
  const sendsOn = Boolean(input.connectorSendsEnabled);
  const googleSend: SetupRow = {
    id: "google_send",
    section: "you_connect",
    status: input.googleConnected && sendsOn ? "ready" : "optional",
    variant: input.googleConnected && sendsOn ? "ready" : "missing",
    missingSettings: sendsOn ? [] : ["CONNECTOR_SENDS_ENABLED"],
    action: input.googleSignInReady
      ? {
          kind: "link",
          href: `/connect/google/start?scopes=send&returnTo=${encodeURIComponent("/setup?connected=google")}`,
          labelKey: "setupReconnectForSending",
        }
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
    {
      ...envRow(
        input,
        "vault",
        "set_up_for_you",
        ["SECRET_VAULT_KEY"],
        input.vaultReady
      ),
      action: input.vaultReady
        ? { kind: "link", href: "/setup/vault", labelKey: "setupOpenVault" }
        : { kind: "none" },
    },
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
    { id: "you_connect", rows: [...googleRows, googleSend, github] },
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
