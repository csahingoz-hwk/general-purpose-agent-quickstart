/**
 * Browser entry for the Phase 3 screenshot harness. Renders the REAL model
 * picker (components/chat/model-picker.tsx), the Connect card and the REAL
 * Setup hub sections (components/setup/setup-hub.tsx) from the same pure
 * builders the server uses — with fake, clearly-labelled inputs. No app
 * routes, no auth, no database, no provider call.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ModelConnectCard } from "@/components/chat/model-connect-card";
import { ModelPicker } from "@/components/chat/model-picker";
import { SetupHubSections } from "@/components/setup/setup-hub";
import { useUiLocale } from "@/hooks/use-ui-locale";
import type { Effort } from "@/lib/ai/catalog";
import { computeModelAvailability } from "@/lib/ai/catalog/availability";
import { buildSetupHub } from "@/lib/setup-hub";

declare global {
  interface Window {
    __P3__?: { view: "picker" | "setup" };
  }
}

const entries = computeModelAvailability({
  vertexReady: true,
  copilotReady: true,
  macBridgeOnline: false,
});

const SET = new Set([
  "GOOGLE_VERTEX_PROJECT_ID",
  "GOOGLE_VERTEX_WORKLOAD_AUDIENCE",
  "COPILOT_GITHUB_TOKEN",
  "POSTGRES_URL",
  "SECRET_VAULT_KEY",
  "REDIS_URL",
  "BLOB_READ_WRITE_TOKEN",
  "CRON_SECRET",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "CLOUD_COMPUTER_RELAY_URL",
  "CLOUD_COMPUTER_HMAC_SECRET",
  // FIRECRAWL_API_KEY deliberately missing (A3.4 view).
]);

const sections = buildSetupHub({
  hasEnv: (name) => SET.has(name),
  vertexReady: true,
  copilotReady: true,
  cloudComputerReady: true,
  macModelBridgeOnline: false,
  macLegacyBridgeReady: false,
  redisReachable: true,
  vaultReady: true,
  voiceReady: true,
  routinesEnabled: true,
  telegramReady: true,
  googleSignInReady: true,
  googleConnected: true,
  googleDisabledServices: ["Google Drive"],
  googleEnableApiUrl: "https://console.cloud.google.com/apis/library",
  githubConnected: false,
  githubOAuthReady: true,
  billing: {
    reachable: false,
    spentUsd: null,
    leftUsd: null,
    currency: "USD",
    consoleUrl: "https://console.cloud.google.com/billing",
    budgetAlertConfigured: null,
    budgetAlertUrl: "https://console.cloud.google.com/billing/budgets",
    exportVarsMissing: [
      "GOOGLE_CLOUD_BILLING_ACCOUNT_ID",
      "GOOGLE_BIGQUERY_BILLING_TABLE",
    ],
    howToConnectUrl: "https://console.cloud.google.com/billing/export",
  },
});

const usage = {
  byModel: [
    {
      model: "gemini-4-hydrogen",
      calls: 41,
      inputTokens: 182_340,
      outputTokens: 21_877,
    },
    {
      model: "gemini-4-neon",
      calls: 9,
      inputTokens: 96_120,
      outputTokens: 18_402,
    },
    {
      model: "claude-haiku-5.5",
      calls: 1,
      inputTokens: 3210,
      outputTokens: 512,
    },
    {
      model: "gemini-nano-banana-2.1",
      calls: 2,
      inputTokens: 0,
      outputTokens: 0,
    },
  ],
};

function PickerView() {
  const { copy, locale } = useUiLocale();
  const [model, setModel] = useState("gemini-4-neon");
  const [effort, setEffort] = useState<Effort | null>("high");
  return (
    <div className="mx-auto flex min-h-dvh max-w-[760px] flex-col justify-end gap-4 p-3">
      <ModelConnectCard
        connectHref="/setup#setup-mac_mini"
        locale={locale}
        modelName="Claude Opus 5.5"
        reason="needs_mac"
      />
      <div
        className="rounded-[26px] border border-[color:var(--hairline)] bg-card p-2 shadow-[var(--shadow-float)]"
        data-testid="harness-composer"
      >
        <p className="px-3 pt-2 pb-3 text-muted-foreground text-[15px]">
          {copy.composerPlaceholder}
        </p>
        <ModelPicker
          entries={entries}
          onChange={(m, e) => {
            setModel(m);
            setEffort(e);
          }}
          selectedEffort={effort}
          selectedModelId={model}
        />
      </div>
    </div>
  );
}

function SetupView() {
  const { copy, locale } = useUiLocale();
  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-4 py-6 md:px-6">
      <div>
        <h1 className="font-semibold text-2xl tracking-tight">
          {copy.setupHubHeading}
        </h1>
        <p className="mt-1 text-muted-foreground text-sm">
          {copy.setupHubSubtitle}
        </p>
      </div>
      <SetupHubSections
        copy={copy}
        locale={locale}
        sections={sections}
        usage={usage}
      />
    </main>
  );
}

const view = window.__P3__?.view ?? "picker";
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <div className="min-h-dvh bg-background text-foreground">
      {view === "setup" ? <SetupView /> : <PickerView />}
    </div>
  );
}
