import { NextResponse } from "next/server";
import { auth } from "@/app/(auth)/auth";
import { clearLiveCapabilityManifestCache } from "@/lib/ai/capability-manifest";
import { isCopilotTokenConfigured } from "@/lib/ai/copilot-vm-model";
import { vertexEnabled } from "@/lib/ai/routing/catalog";
import { buildRoutingFallbackStatus } from "@/lib/ai/routing/fallback-status";
import { isOwnerSession } from "@/lib/auth/require-owner";
import {
  buildBudgetAlertUrl,
  getVertexCloudBillingStatus,
} from "@/lib/billing/vertex-cloud-usage";
import { isCloudComputerConfigured } from "@/lib/cloud-computer/client";
import {
  GITHUB_VAULT_SECRET_NAME,
  isGithubConnectorEnabled,
} from "@/lib/connectors/calendar-and-github";
import {
  FIRECRAWL_KEY_CREATE_URL,
  isFirecrawlConfigured,
  VERCEL_ENV_VARS_URL,
} from "@/lib/connectors/firecrawl";
import {
  type GoogleWorkspaceHealthResult,
  probeGoogleWorkspaceApiHealth,
} from "@/lib/connectors/google-health";
import { hasStoredGoogleConnection } from "@/lib/connectors/google-vault-auth";
import { isRoutinesEnabled } from "@/lib/cron/routine-presets";
import { isGoogleSignInConfigured } from "@/lib/google-owner";
import { isMacBridgeConfigured } from "@/lib/mac-bridge/client";
import {
  bridgeHealth,
  isHttpBridgeConfigured,
} from "@/lib/mac-bridge/http-bridge";
import { pingRedis } from "@/lib/ratelimit";
import {
  buildSetupHub,
  clearSetupProbesCache,
  resolveSetupStatusWithLiveEnv,
  type SetupChecklistItem,
  type SetupStatusPayload,
} from "@/lib/setup-status";
import { isTelegramWebhookEnabled } from "@/lib/telegram-hardened";
import {
  createPostgresVaultStore,
  isVaultConfigured,
} from "@/lib/vault/secret-vault";
import {
  isVoiceEnabled,
  VOICE_VAULT_SECRET_NAMES,
} from "@/lib/voice/voice-service";

export type { SetupChecklistItem } from "@/lib/setup-status";

export function clearSetupStatusCache(userId?: string): void {
  clearLiveCapabilityManifestCache(userId);
  clearSetupProbesCache(userId);
}

export async function GET(request: Request) {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      {
        status: 401,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      }
    );
  }

  const userId = session.user.id;
  const forceRefresh = new URL(request.url).searchParams.get("refresh") === "1";

  // Phase 5 Mac mini bridge: signed /health, 4 s timeout, cached ~30 s.
  const macHttpBridgeConfigured = isHttpBridgeConfigured();
  const macHealth = macHttpBridgeConfigured
    ? await bridgeHealth({ force: forceRefresh }).catch(() => null)
    : null;
  const macModelBridgeOnline = Boolean(macHealth?.online);

  const payload = await resolveSetupStatusWithLiveEnv<SetupStatusPayload>({
    userId,
    forceRefresh,
    loadProbes: async () => {
      const dbReady = Boolean(process.env.POSTGRES_URL?.trim());
      const vaultReady = isVaultConfigured();
      const googleSignInReady = isGoogleSignInConfigured();
      const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
      const vaultStore =
        vaultReady && dbReady ? createPostgresVaultStore() : undefined;

      const [redisReady, secretsResult, gcpBilling] = await Promise.all([
        redisConfigured
          ? Promise.race([
              pingRedis(),
              new Promise<boolean>((resolve) =>
                setTimeout(() => resolve(false), 1500)
              ),
            ]).catch(() => false)
          : Promise.resolve(false),
        vaultStore
          ? vaultStore.listSecrets(userId).catch(() => [])
          : Promise.resolve([]),
        Promise.race([
          getVertexCloudBillingStatus({ forceRefresh }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]).catch(() => null),
      ]);

      const storedSecretNames = secretsResult.map((s) => s.name);
      const storedNames = new Set(storedSecretNames);
      const googleConnected = hasStoredGoogleConnection(
        storedNames,
        googleSignInReady
      );

      let googleHealth: GoogleWorkspaceHealthResult | null = null;
      if (googleConnected && vaultStore) {
        try {
          googleHealth = await Promise.race([
            probeGoogleWorkspaceApiHealth({
              userId,
              vaultStore,
              forceRefresh,
            }),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), 2500)
            ),
          ]);
        } catch {
          googleHealth = null;
        }
      }

      return {
        redisReady,
        storedSecretNames,
        googleHealth,
        gcpBilling,
      };
    },
    assemble: (probes) => {
      // Cheap env-backed connector flags are ALWAYS recomputed live on every
      // request so a cached probe payload never reports stale "not connected".
      const vertexReady = vertexEnabled();
      const aiReady = vertexReady;
      const dbReady = Boolean(process.env.POSTGRES_URL?.trim());
      const vaultReady = isVaultConfigured();
      const googleSignInReady = isGoogleSignInConfigured();
      const githubOAuthReady = Boolean(
        process.env.AUTH_GITHUB_ID?.trim() &&
          process.env.AUTH_GITHUB_SECRET?.trim()
      );
      const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
      const redisReady = redisConfigured && probes.redisReady;
      const cloudComputerReady = isCloudComputerConfigured();
      const copilotTokenReady = isCopilotTokenConfigured();
      const copilotFallbackReady = cloudComputerReady && copilotTokenReady;
      const macBridgeReady = isMacBridgeConfigured();
      const routing = buildRoutingFallbackStatus({
        hasEnv: (name) => Boolean(process.env[name]?.trim()),
        cloudComputerReady,
        macBridgeConfigured: macHttpBridgeConfigured,
        macHealth,
      });
      const firecrawlReady = isFirecrawlConfigured();

      const storedNames = new Set(probes.storedSecretNames);
      const googleConnected = hasStoredGoogleConnection(
        storedNames,
        googleSignInReady
      );
      const googleHealth = probes.googleHealth;
      const gcpBilling = probes.gcpBilling;
      const googleServiceDisabled =
        googleHealth?.status === "service_disabled" ? googleHealth : null;

      const githubConnected =
        isGithubConnectorEnabled() &&
        (Boolean(process.env.GITHUB_CONNECTOR_PAT?.trim()) ||
          storedNames.has(GITHUB_VAULT_SECRET_NAME));

      const geminiReady =
        aiReady ||
        Boolean(process.env.GEMINI_API_KEY?.trim()) ||
        storedNames.has(VOICE_VAULT_SECRET_NAMES.geminiApiKey);

      const items: SetupChecklistItem[] = [
        {
          id: "core_ai",
          label: "Chat, web search, voice & images",
          summary: vertexReady
            ? "Active via Google Cloud Vertex AI (Gemini 4 Hydrogen -> Neon escalation on Google AI Ultra credit — zero pay-per-use APIs, no internal spend cap)."
            : "Turn on Vertex AI WIF (GOOGLE_VERTEX_PROJECT_ID + GOOGLE_VERTEX_WORKLOAD_AUDIENCE) in your Vercel project settings.",
          status: aiReady ? "ready" : "action_needed",
          actionKind: aiReady ? "none" : "external_link",
          externalUrl: aiReady ? undefined : "https://vercel.com/dashboard",
          externalLabel: aiReady ? undefined : "Open Vercel",
        },
        {
          id: "gcp_billing",
          label: "Google Cloud Billing telemetry (Vertex)",
          summary: gcpBilling?.reachable
            ? gcpBilling.creditsRemainingUsd !== null
              ? `Live Google Cloud billing — $${(gcpBilling.mtdCreditsUsedUsd ?? gcpBilling.mtdGrossCostUsd ?? 0).toFixed(2)} used this month, $${gcpBilling.creditsRemainingUsd.toFixed(2)} left in the budget (cached 1 hour).`
              : `Live Google Cloud billing — $${(gcpBilling.mtdGrossCostUsd ?? gcpBilling.mtdCreditsUsedUsd ?? 0).toFixed(2)} recorded this month (cached 1 hour).`
            : (gcpBilling?.missingReason ??
              "Turn on Cloud Billing + BigQuery billing export and the Billing Viewer role to see live Google Cloud spend."),
          status: gcpBilling?.reachable ? "ready" : "action_needed",
          actionKind: "external_link",
          externalUrl:
            gcpBilling?.setupActionUrl ??
            "https://console.cloud.google.com/flows/enableapi?apiid=cloudbilling.googleapis.com,billingbudgets.googleapis.com,bigquery.googleapis.com",
          externalLabel: gcpBilling?.setupActionLabel ?? "Enable Billing APIs",
          meta: gcpBilling
            ? {
                billingUsedUsd:
                  gcpBilling.mtdCreditsUsedUsd ??
                  gcpBilling.mtdGrossCostUsd ??
                  undefined,
                billingRemainingUsd: gcpBilling.creditsRemainingUsd,
                billingMissingCode: gcpBilling.missingCode ?? null,
                billingMissingDetail: gcpBilling.missingDetail ?? null,
                billingMissingReason: gcpBilling.missingReason ?? null,
                billingProjectId: gcpBilling.projectId,
                billingAccountId: gcpBilling.billingAccountId,
              }
            : undefined,
        },
        {
          id: "copilot_fallback",
          label: "Copilot Claude Haiku 5.5 fallback (Cloud VM)",
          summary: copilotFallbackReady
            ? "Active via Cloud VM bridge (COPILOT_GITHUB_TOKEN configured in Vercel/VM server env — answers only on Vertex failure or timeout)."
            : cloudComputerReady
              ? "Set COPILOT_GITHUB_TOKEN (GitHub token with Copilot Requests permission) in Vercel & Cloud VM server env."
              : "Connect Cloud Computer VM relay and set COPILOT_GITHUB_TOKEN in Vercel/VM server env to enable Claude Haiku 5.5 fallback.",
          status: copilotFallbackReady ? "ready" : "action_needed",
          actionKind: "external_link",
          externalUrl: "https://github.com/settings/personal-access-tokens/new",
          externalLabel: "Copilot token",
          variant: copilotFallbackReady
            ? "ready"
            : cloudComputerReady
              ? "copilot_need_token"
              : "copilot_need_vm",
        },
        {
          id: "database_vault",
          label: "Private database & encrypted vault",
          summary:
            dbReady && vaultReady
              ? "Active automatically on Neon Postgres with AES-256-GCM encryption."
              : "Connect a Postgres store in Vercel.",
          status: dbReady && vaultReady ? "ready" : "action_needed",
          actionKind: dbReady && vaultReady ? "none" : "external_link",
          externalUrl:
            dbReady && vaultReady
              ? undefined
              : "https://vercel.com/dashboard/stores",
          externalLabel: dbReady && vaultReady ? undefined : "Vercel Stores",
        },
        {
          id: "google_workspace",
          label: "Google Gmail, Calendar & Drive",
          summary: googleServiceDisabled
            ? `Google account connected — enable ${googleServiceDisabled.disabledServices.join(", ")} API${googleServiceDisabled.projectNumber ? ` on project #${googleServiceDisabled.projectNumber}` : ""} once.`
            : googleConnected
              ? "Connected (read & unsent drafts only — never sends automatically)."
              : googleSignInReady
                ? "Click Connect to link your Google account for read & draft help."
                : "Create a Google OAuth client to enable one-click Google connection.",
          status: googleServiceDisabled
            ? "action_needed"
            : googleConnected
              ? "ready"
              : "action_needed",
          actionKind: googleServiceDisabled
            ? "external_link"
            : googleConnected
              ? "none"
              : googleSignInReady
                ? "connect_google"
                : "external_link",
          externalUrl: googleServiceDisabled
            ? googleServiceDisabled.enableApiUrl
            : !googleConnected && !googleSignInReady
              ? "https://console.cloud.google.com/apis/credentials"
              : undefined,
          externalLabel: googleServiceDisabled
            ? "Enable Google APIs"
            : !googleConnected && !googleSignInReady
              ? "Google Cloud Credentials"
              : undefined,
          connectedProvider:
            googleConnected && !googleServiceDisabled ? "google" : undefined,
          variant: googleServiceDisabled
            ? "service_disabled"
            : googleConnected
              ? "connected"
              : googleSignInReady
                ? "oauth_ready"
                : "manual",
          meta: googleServiceDisabled
            ? {
                disabledServices: googleServiceDisabled.disabledServices,
                projectNumber: googleServiceDisabled.projectNumber,
              }
            : undefined,
        },
        {
          id: "github",
          label: "GitHub pull requests",
          summary: githubConnected
            ? "Connected (read pull requests & prepare draft reviews)."
            : githubOAuthReady
              ? "Click Connect to link your GitHub account."
              : "Optional — create a fine-grained GitHub token if you want PR review drafts.",
          status: githubConnected ? "ready" : "optional",
          actionKind: githubConnected
            ? "none"
            : githubOAuthReady
              ? "connect_github"
              : "external_link",
          externalUrl:
            !githubConnected && !githubOAuthReady
              ? "https://github.com/settings/tokens?type=beta"
              : undefined,
          externalLabel:
            !githubConnected && !githubOAuthReady
              ? "Create GitHub token"
              : undefined,
          connectedProvider: githubConnected ? "github" : undefined,
        },
        {
          id: "firecrawl",
          label: "Firecrawl web search, scrape & site map",
          summary: firecrawlReady
            ? "Active via FIRECRAWL_API_KEY in Vercel environment variables — server-side search, clean URL-to-Markdown scrape, and site mapping."
            : "Optional — There is no in-app API key input field. Connect in 2 steps: 1) Get your key at firecrawl.dev. 2) Add FIRECRAWL_API_KEY in Vercel Environment Variables and redeploy.",
          status: firecrawlReady ? "ready" : "optional",
          actionKind: "external_link",
          externalUrl: FIRECRAWL_KEY_CREATE_URL,
          externalLabel: firecrawlReady ? "Manage key" : "1. Get Firecrawl key",
          ...(firecrawlReady
            ? {}
            : {
                secondaryExternalUrl: VERCEL_ENV_VARS_URL,
                secondaryExternalLabel: "2. Vercel Env Variables",
              }),
        },
        {
          id: "gemini_live",
          label: "Live voice conversations (Gemini 3.8 Live)",
          summary: vertexReady
            ? "Active automatically via Google Cloud Vertex AI — no separate API key needed."
            : geminiReady
              ? "Active — hands-free voice runs on Gemini 3.8 Live."
              : "Configure Google Cloud Vertex AI WIF to enable hands-free voice.",
          status: geminiReady ? "ready" : "action_needed",
          actionKind: geminiReady ? "none" : "external_link",
          externalUrl: geminiReady
            ? undefined
            : "https://console.cloud.google.com/vertex-ai",
          externalLabel: geminiReady ? undefined : "Vertex AI",
          variant: vertexReady
            ? "vertex_ready"
            : geminiReady
              ? "gemini_key_fallback"
              : "action_needed",
        },
        {
          id: "cloud_computer",
          label: "Cloud Computer (Linux VM)",
          summary: cloudComputerReady
            ? "Active on Google Cloud (auto-wakes on demand for sandbox & browser runs)."
            : "Optional — connect your Google Cloud sandbox relay for remote Linux & browser runs.",
          status: cloudComputerReady ? "ready" : "optional",
          actionKind: "none",
        },
        {
          id: "model_fallback_copilot",
          label: "Backup model: Claude Haiku (GitHub Copilot)",
          summary: copilotFallbackReady
            ? "Ready — answers automatically when Google Vertex is rate-limited, overloaded or times out."
            : `Not ready — missing: ${routing.copilot.missing.join(", ") || "Cloud VM relay"}. Without it a Vertex 429 has no Copilot backup.`,
          status: copilotFallbackReady ? "ready" : "action_needed",
          actionKind: "none",
          variant: copilotFallbackReady ? "ready" : "missing_token",
        },
        {
          id: "mac_bridge_http",
          label: "Mac mini bridge (Claude / Codex / Antigravity)",
          summary:
            routing.macBridge.state === "online"
              ? `Online — engines: ${
                  Object.entries(routing.macBridge.engines)
                    .filter(([, e]) => e?.installed)
                    .map(([name]) => name)
                    .join(", ") || "none detected"
                }.`
              : routing.macBridge.state === "offline"
                ? "Configured, but the Mac mini looks asleep or offline."
                : `Optional — set ${routing.macBridge.missing.join(", ")} to add the Mac mini as the last backup and a pickable model.`,
          status:
            routing.macBridge.state === "online"
              ? "ready"
              : routing.macBridge.state === "offline"
                ? "action_needed"
                : "optional",
          actionKind: "none",
          variant: routing.macBridge.state,
        },
        {
          id: "mac_bridge",
          label: "Mac mini Tailscale bridge (tmux)",
          summary: macBridgeReady
            ? "Connected via private Tailscale SSH (non-admin botrunner, logged tmux sessions)."
            : "Optional — install standalone tailscaled and run ops/mac-bridge/setup-mac-bridge.sh.",
          status: macBridgeReady ? "ready" : "optional",
          actionKind: "none",
        },
        {
          id: "redis_store",
          label: "Background stream resume & rate limits",
          summary: redisReady
            ? "Active via Vercel Redis (ephemeral rate limits & mid-stream resume only — zero permanent data)."
            : redisConfigured
              ? "Redis URL is set, but the store could not be reached."
              : "Optional — add a Redis store in Vercel only if you want mid-stream mobile reconnects.",
          status: redisReady
            ? "ready"
            : redisConfigured
              ? "action_needed"
              : "optional",
          actionKind: redisReady ? "none" : "external_link",
          externalUrl: redisReady
            ? undefined
            : "https://vercel.com/dashboard/stores",
          externalLabel: redisReady ? undefined : "Vercel Stores",
          variant: redisReady
            ? "ready"
            : redisConfigured
              ? "unreachable"
              : "optional",
        },
      ];

      const sections = buildSetupHub({
        hasEnv: (name) => Boolean(process.env[name]?.trim()),
        vertexReady,
        copilotReady: copilotFallbackReady,
        cloudComputerReady,
        macModelBridgeOnline,
        macLegacyBridgeReady: macBridgeReady,
        redisReachable: redisReady,
        vaultReady: dbReady && vaultReady,
        voiceReady: isVoiceEnabled() && geminiReady,
        routinesEnabled: isRoutinesEnabled(),
        telegramReady: isTelegramWebhookEnabled(),
        googleSignInReady,
        googleConnected,
        googleDisabledServices: googleServiceDisabled?.disabledServices ?? [],
        googleEnableApiUrl: googleServiceDisabled?.enableApiUrl ?? null,
        githubConnected,
        githubOAuthReady,
        connectorSendsEnabled: process.env.CONNECTOR_SENDS_ENABLED === "true",
        billing: gcpBilling
          ? {
              reachable: gcpBilling.reachable,
              spentUsd:
                gcpBilling.mtdCreditsUsedUsd ??
                gcpBilling.mtdGrossCostUsd ??
                null,
              leftUsd: gcpBilling.creditsRemainingUsd,
              currency: gcpBilling.currency,
              consoleUrl: gcpBilling.billingConsoleUrl,
              budgetAlertConfigured: gcpBilling.budgetAlertConfigured,
              budgetAlertUrl: buildBudgetAlertUrl(gcpBilling.billingAccountId),
              exportVarsMissing: gcpBilling.exportVarsMissing,
              howToConnectUrl: gcpBilling.setupActionUrl,
            }
          : null,
      });

      return {
        sections,
        items,
        googleConnected,
        githubConnected,
        googleSignInReady,
        githubOAuthReady,
        vaultReady: dbReady && vaultReady,
        routing,
      };
    },
  });

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
