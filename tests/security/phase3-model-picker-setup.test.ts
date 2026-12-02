/**
 * Phase 3 — model picker, honest availability, Setup hub, no budgets (D8).
 * All tests are hermetic: no database, no provider call.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { postRequestBodySchema } from "../../app/(chat)/api/chat/schema";
import {
  buildCapabilityManifestFromStatus,
  formatCapabilityManifestPrompt,
} from "../../lib/ai/capability-manifest";
import {
  AUTO_MODEL_ID,
  EFFORTS,
  getCatalogEntry,
  isForbiddenCatalogId,
  isPickable,
  MODEL_CATALOG,
  normalizeEffort,
  pickerEntries,
} from "../../lib/ai/catalog";
import { detectAskedUnavailableModel } from "../../lib/ai/catalog/ask";
import {
  computeModelAvailability,
  resolveUnavailableChoice,
} from "../../lib/ai/catalog/availability";
import { resolveTurnModelAndEffort } from "../../lib/ai/escalation";
import { isForbiddenChatModel } from "../../lib/ai/google-models";
import {
  buildModelPickerGroups,
  copyText,
  pickerTriggerLabel,
} from "../../lib/ai/model-picker";
import { createUsageLedger } from "../../lib/ai/routing/ledger";
import {
  buildSetupHub,
  type SetupHubInput,
  setupRowCopyKeys,
} from "../../lib/setup-status";
import {
  getCopy,
  uiCopy,
  validateBilingualDictionary,
} from "../../lib/ui-copy";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const ONLINE = {
  vertexReady: true,
  copilotReady: true,
  macBridgeOnline: false,
};

// ---------------------------------------------------------------------------
// Catalogue rules
// ---------------------------------------------------------------------------

test("catalogue: never lists gemini-3.8-flash (or any 3.x Flash) for chat; Copilot is fallback-only; no per-token lane", () => {
  for (const entry of MODEL_CATALOG) {
    assert.equal(isForbiddenChatModel(entry.id), false, entry.id);
    assert.equal(isForbiddenChatModel(entry.runtimeModelId), false, entry.id);
    assert.equal(isForbiddenCatalogId(entry.id), false, entry.id);
    assert.doesNotMatch(entry.id, /gemini-3/);
    assert.ok(
      entry.billing === "google-credit" || entry.billing === "subscription",
      `${entry.id} must not be per-token`
    );
  }
  for (const surface of ["chat", "task"] as const) {
    for (const entry of pickerEntries(surface)) {
      assert.equal(isForbiddenChatModel(entry.runtimeModelId), false);
    }
  }
  assert.equal(isPickable("claude-haiku-5.5", "chat"), false);
  assert.equal(isPickable("claude-haiku-5.5", "task"), false);
  assert.equal(isPickable("gemini-3.8-flash", "chat"), false);
  assert.equal(isPickable("agy:gemini-4-neon", "chat"), false);
  assert.equal(isPickable("agy:gemini-4-neon", "task"), true);
  // Claude and GPT exist only as Mac (subscription) lanes.
  for (const id of [
    "claude-opus-5.5",
    "claude-sonnet-5.5",
    "gpt-6.2-sol",
    "gpt-6.1-terra",
  ]) {
    const entry = getCatalogEntry(id);
    assert.equal(entry?.runsOn, "mac", id);
    assert.equal(entry?.billing, "subscription", id);
  }
});

test("catalogue: effort normalisation per entry (Auto has none)", () => {
  assert.equal(normalizeEffort(AUTO_MODEL_ID, "high"), null);
  assert.equal(normalizeEffort("gemini-4-neon", undefined), "high");
  assert.equal(normalizeEffort("gemini-4-hydrogen", undefined), "low");
  assert.equal(normalizeEffort("gemini-4-hydrogen", "xhigh"), "xhigh");
  assert.equal(normalizeEffort("gemini-4-neon", "turbo"), "high");
  assert.equal(normalizeEffort("unknown-model", "high"), null);
});

// ---------------------------------------------------------------------------
// /api/models availability and reasons
// ---------------------------------------------------------------------------

test("/api/models: every entry has available/reason/connectHref; Mac lanes say 'Needs Mac mini' with a Devices link", () => {
  const entries = computeModelAvailability(ONLINE);
  // Phase 5: the single "Mac mini" row is listed only when the bridge is
  // configured (MAC_BRIDGE_URL + MAC_BRIDGE_SECRET); every other row always.
  assert.equal(
    entries.length,
    MODEL_CATALOG.filter((e) => e.id !== "mac-mini").length
  );
  for (const entry of entries) {
    assert.ok(
      "available" in entry && "reason" in entry && "connectHref" in entry
    );
  }
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const id of ["auto", "gemini-4-hydrogen", "gemini-4-neon"]) {
    assert.equal(byId.get(id)?.available, true, id);
    assert.equal(byId.get(id)?.reason, null, id);
  }
  for (const id of [
    "claude-opus-5.5",
    "claude-sonnet-5.5",
    "gpt-6.2-sol",
    "gpt-6.1-terra",
    "agy:gemini-4-neon",
  ]) {
    assert.equal(byId.get(id)?.available, false, id);
    assert.equal(byId.get(id)?.reason, "needs_mac", id);
    assert.equal(byId.get(id)?.connectHref, "/setup#setup-mac_mini", id);
  }
  const haiku = byId.get("claude-haiku-5.5");
  assert.equal(haiku?.available, false);
  assert.equal(haiku?.reason, "fallback_only");
  assert.equal(haiku?.connectHref, null);

  const offline = computeModelAvailability({
    vertexReady: false,
    copilotReady: false,
    macBridgeOnline: false,
  });
  const hydrogen = offline.find((e) => e.id === "gemini-4-hydrogen");
  assert.equal(hydrogen?.reason, "vertex_not_configured");
  assert.equal(hydrogen?.connectHref, "/setup#setup-model_cloud");
  assert.equal(
    offline.find((e) => e.id === "claude-haiku-5.5")?.reason,
    "copilot_not_configured"
  );

  const withMac = computeModelAvailability({
    ...ONLINE,
    macBridgeOnline: true,
  });
  assert.equal(
    withMac.find((e) => e.id === "claude-opus-5.5")?.available,
    true
  );

  const route = read("app/(chat)/api/models/route.ts");
  assert.match(route, /computeModelAvailability/);
  assert.match(route, /entries/);
  assert.doesNotMatch(route, /spending allowance/i);
});

test("a chat saved on a Mac model answers with Auto at once and says why (§5.4 rule 3)", () => {
  const entries = computeModelAvailability(ONLINE);
  assert.deepEqual(resolveUnavailableChoice("claude-opus-5.5", entries), {
    useModelId: "auto",
    fallbackFrom: "claude-opus-5.5",
    reason: "needs_mac",
  });
  assert.equal(resolveUnavailableChoice("gemini-4-neon", entries), null);
  const route = read("app/(chat)/api/chat/route.ts");
  assert.match(route, /resolveUnavailableChoice\(\s*selectedChatModel/);
  assert.match(route, /unavailableReason: unavailableChoice\.reason/);
});

// ---------------------------------------------------------------------------
// Picker groups (EN + TR)
// ---------------------------------------------------------------------------

test("picker: grouped cloud / Mac mini, says who pays, greys Mac lanes with a Connect link — EN and TR", () => {
  const entries = computeModelAvailability(ONLINE);
  const en = buildModelPickerGroups(entries, "en", "chat");
  assert.deepEqual(
    en.cloud.map((r) => r.id),
    ["auto", "gemini-4-hydrogen", "gemini-4-neon"]
  );
  assert.deepEqual(
    en.mac.map((r) => r.id),
    ["claude-opus-5.5", "claude-sonnet-5.5", "gpt-6.2-sol", "gpt-6.1-terra"]
  );
  assert.equal(en.cloud[0].payer, "Google Cloud credit");
  const opus = en.mac[0];
  assert.equal(opus.available, false);
  assert.equal(opus.reasonText, "Needs Mac mini");
  assert.equal(opus.payer, "Your Claude subscription — needs Mac mini online");
  assert.equal(opus.connectHref, "/setup#setup-mac_mini");
  assert.match(en.fallbackNote ?? "", /Copilot subscription/);

  const tr = buildModelPickerGroups(entries, "tr", "chat");
  assert.equal(tr.cloud[0].name, "Otomatik");
  assert.equal(tr.cloud[0].payer, "Google Cloud kredisi");
  assert.equal(tr.mac[0].reasonText, "Mac mini gerekli");
  assert.match(tr.mac[0].payer, /Claude aboneliğiniz/);
  assert.match(tr.fallbackNote ?? "", /Copilot aboneliğinizden/);

  const tasks = buildModelPickerGroups(entries, "en", "task");
  const agent = tasks.mac.find((r) => r.id === "agy:gemini-4-neon");
  assert.equal(agent?.tasksOnly, true);

  const trigger = pickerTriggerLabel({
    selectedModelId: "claude-opus-5.5",
    entries,
    locale: "tr",
  });
  assert.equal(trigger.available, false);
  assert.equal(trigger.label, "Claude Opus 5.5");
});

// ---------------------------------------------------------------------------
// Persistence (Chat / request schema / client) — A3.1
// ---------------------------------------------------------------------------

test("persistence: request schema carries selectedEffort; Chat stores model/effort/bot; migration 0010 adds them", () => {
  const base = {
    id: "11111111-1111-4111-8111-111111111111",
    message: {
      id: "22222222-2222-4222-8222-222222222222",
      role: "user",
      parts: [{ type: "text", text: "hi" }],
    },
    selectedChatModel: "gemini-4-neon",
    selectedVisibilityType: "private",
  };
  assert.equal(
    postRequestBodySchema.safeParse({ ...base, selectedEffort: "high" })
      .success,
    true
  );
  assert.equal(
    postRequestBodySchema.safeParse({ ...base, selectedEffort: "turbo" })
      .success,
    false
  );
  for (const effort of EFFORTS) {
    assert.equal(
      postRequestBodySchema.safeParse({ ...base, selectedEffort: effort })
        .success,
      true,
      effort
    );
  }

  const schema = read("lib/db/schema.ts");
  assert.match(schema, /modelId: varchar\("modelId", \{ length: 64 \}\)/);
  assert.match(schema, /effort: varchar\("effort", \{ length: 16 \}\)/);
  assert.match(schema, /botSlug: varchar\("botSlug", \{ length: 80 \}\)/);

  const migrations = readdirSync(join(ROOT, "lib/db/migrations")).filter((f) =>
    f.endsWith(".sql")
  );
  assert.ok(migrations.includes("0010_phase3_chat_model.sql"));
  const m10 = read("lib/db/migrations/0010_phase3_chat_model.sql");
  for (const col of ["modelId", "effort", "botSlug"]) {
    assert.match(
      m10,
      new RegExp(`ALTER TABLE "Chat" ADD COLUMN IF NOT EXISTS "${col}"`)
    );
  }
  const journal = JSON.parse(read("lib/db/migrations/meta/_journal.json"));
  assert.ok(
    journal.entries.some(
      (e: { tag: string }) => e.tag === "0010_phase3_chat_model"
    )
  );

  // Server: saved on the first turn and when switched mid-chat.
  const route = read("app/(chat)/api/chat/route.ts");
  assert.match(route, /modelId: savedModelId,\s*effort: savedEffort/);
  assert.match(route, /updateChatModelSettings\(/);
  const messages = read("app/(chat)/api/messages/route.ts");
  assert.match(messages, /modelId: chat\.modelId \?\? null/);
  assert.match(messages, /effort: chat\.effort \?\? null/);
  const actions = read("app/(chat)/actions.ts");
  assert.match(actions, /export async function saveChatModelSettings/);
  assert.match(actions, /isPickable\(modelId, "chat"\)/);
  assert.match(actions, /chat\.userId !== session\.user\.id/);
  const queries = read("lib/db/queries.ts");
  assert.match(
    queries,
    /and\(eq\(chat\.id, chatId\), eq\(chat\.userId, userId\)\)/
  );

  // Client: reads the chat's saved choice, sends model + effort every turn.
  const hook = read("hooks/use-active-chat.tsx");
  assert.match(hook, /chatData\?\.modelId/);
  assert.match(hook, /selectedEffort: currentEffortRef\.current/);
  assert.match(hook, /saveChatModelSettings\(/);
  assert.doesNotMatch(hook, /chat-model-manual-v2/);
});

test("explicit choice is respected (A3.9): Hydrogen-low stays Hydrogen-low on a research question; Auto still escalates", () => {
  const research =
    "Research and compare the top 5 economies with a detailed analysis";
  const explicit = resolveTurnModelAndEffort({
    selectedModelId: "gemini-4-hydrogen",
    availableModelIds: ["gemini-4-hydrogen", "gemini-4-neon"],
    userText: research,
    requestedTools: ["webSearch"],
    baseEffort: "low",
    explicitChoice: true,
  });
  assert.deepEqual(explicit, {
    modelId: "gemini-4-hydrogen",
    reasoningEffort: "low",
    escalated: false,
  });
  const neonHigh = resolveTurnModelAndEffort({
    selectedModelId: "gemini-4-neon",
    availableModelIds: ["gemini-4-hydrogen", "gemini-4-neon"],
    userText: "hi",
    requestedTools: ["getWeather"],
    baseEffort: "xhigh",
    explicitChoice: true,
  });
  assert.equal(neonHigh.reasoningEffort, "xhigh");
  const auto = resolveTurnModelAndEffort({
    selectedModelId: "gemini-4-hydrogen",
    availableModelIds: ["gemini-4-hydrogen", "gemini-4-neon"],
    userText: research,
    requestedTools: [],
  });
  assert.equal(auto.modelId, "gemini-4-neon");
  assert.equal(auto.escalated, true);
  const route = read("app/(chat)/api/chat/route.ts");
  assert.match(route, /explicitChoice: !isAutoChoice,/);
});

// ---------------------------------------------------------------------------
// "Can you use Claude?" — A3.3
// ---------------------------------------------------------------------------

test("asking about Claude / GPT while unavailable → Connect card (EN + TR); manifest says not connected", () => {
  const entries = computeModelAvailability(ONLINE);
  assert.equal(
    detectAskedUnavailableModel("Can you use Claude?", entries)?.id,
    "claude-opus-5.5"
  );
  assert.equal(
    detectAskedUnavailableModel("Claude kullanabilir misin?", entries)?.id,
    "claude-opus-5.5"
  );
  assert.equal(
    detectAskedUnavailableModel("Sonnet ile yazabilir misin?", entries)?.id,
    "claude-sonnet-5.5"
  );
  assert.equal(
    detectAskedUnavailableModel("Can you switch to GPT?", entries)?.id,
    "gpt-6.2-sol"
  );
  assert.equal(
    detectAskedUnavailableModel("What's the weather?", entries),
    null
  );
  const withMac = computeModelAvailability({
    ...ONLINE,
    macBridgeOnline: true,
  });
  assert.equal(
    detectAskedUnavailableModel("Can you use Claude?", withMac),
    null
  );

  const manifest = buildCapabilityManifestFromStatus({
    googleConnected: false,
    githubConnected: false,
    macBridgeConnected: false,
    cloudComputerConnected: false,
    voiceReady: false,
    imageReady: false,
    webSearchReady: true,
    memoryReady: false,
    routinesReady: false,
    vertexReady: true,
    copilotTokenReady: true,
  });
  const claude = manifest.entries.find((e) => e.id === "model_mac_claude");
  assert.equal(claude?.state, "not_connected");
  assert.equal(claude?.setupHref, "/setup#setup-mac_mini");
  assert.match(claude?.reason ?? "", /Mac mini/);
  const prompt = formatCapabilityManifestPrompt(manifest);
  assert.match(prompt, /\[Model: Claude Opus 5\.5[^\]]*\] state=not_connected/);
  assert.match(prompt, /\[Model: GPT-6\.2 Sol[^\]]*\] state=not_connected/);

  const route = read("app/(chat)/api/chat/route.ts");
  assert.match(route, /type: "data-model-connect"/);
  const message = read("components/chat/message.tsx");
  assert.match(message, /<ModelConnectCard/);
  for (const locale of ["en", "tr"] as const) {
    const copy = getCopy(locale);
    assert.ok(copy.modelConnectCardTitle.includes("{model}"));
    assert.ok(copy.modelConnectCardBody_needs_mac.includes("{model}"));
  }
});

// ---------------------------------------------------------------------------
// Setup hub — A3.4, A3.6
// ---------------------------------------------------------------------------

function hubInput(env: Record<string, boolean>, over?: Partial<SetupHubInput>) {
  const base: SetupHubInput = {
    hasEnv: (name) => env[name] === true,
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
    googleConnected: false,
    googleDisabledServices: [],
    githubConnected: false,
    githubOAuthReady: true,
    billing: null,
  };
  return { ...base, ...over };
}

const ALL_ENV = Object.fromEntries(
  [
    "GOOGLE_VERTEX_PROJECT_ID",
    "GOOGLE_VERTEX_WORKLOAD_AUDIENCE",
    "COPILOT_GITHUB_TOKEN",
    "POSTGRES_URL",
    "SECRET_VAULT_KEY",
    "REDIS_URL",
    "BLOB_READ_WRITE_TOKEN",
    "CRON_SECRET",
    "FIRECRAWL_API_KEY",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_WEBHOOK_SECRET",
    "CLOUD_COMPUTER_RELAY_URL",
    "CLOUD_COMPUTER_HMAC_SECRET",
  ].map((n) => [n, true])
);

test("Setup hub: five sections with the planned rows; Connect buttons for Gmail/Calendar/Drive/GitHub", () => {
  const sections = buildSetupHub(hubInput(ALL_ENV));
  assert.deepEqual(
    sections.map((s) => s.id),
    ["models", "you_connect", "set_up_for_you", "devices", "usage"]
  );
  const ids = (id: string) =>
    sections.find((s) => s.id === id)?.rows.map((r) => r.id);
  assert.deepEqual(ids("you_connect"), [
    "gmail",
    "calendar",
    "drive",
    // Phase 4: "Reconnect for sending" (wider Google scopes, owner consent).
    "google_send",
    "github",
  ]);
  assert.deepEqual(ids("set_up_for_you"), [
    "database",
    "vault",
    "redis",
    "files",
    "schedule",
    "firecrawl",
    "telegram",
    "voice",
    "cloud_computer",
  ]);
  assert.deepEqual(ids("devices"), ["mac_mini"]);
  assert.deepEqual(ids("usage"), ["gcp_spend", "budget_alert"]);
  const connect = sections
    .find((s) => s.id === "you_connect")
    ?.rows.map((r) => r.action.kind);
  assert.deepEqual(connect, [
    "connect_google",
    "connect_google",
    "connect_google",
    "link",
    "connect_github",
  ]);
  for (const row of sections.find((s) => s.id === "set_up_for_you")?.rows ??
    []) {
    assert.equal(row.status, "ready", row.id);
  }
});

test("Setup hub (A3.4): removing FIRECRAWL_API_KEY turns its row to 'action needed' with the variable's name and a link; restoring → ready", () => {
  const without = { ...ALL_ENV, FIRECRAWL_API_KEY: false };
  const row = buildSetupHub(hubInput(without))
    .flatMap((s) => s.rows)
    .find((r) => r.id === "firecrawl");
  assert.equal(row?.status, "action_needed");
  assert.deepEqual(row?.missingSettings, ["FIRECRAWL_API_KEY"]);
  assert.equal(row?.action.kind, "link");
  const back = buildSetupHub(hubInput(ALL_ENV))
    .flatMap((s) => s.rows)
    .find((r) => r.id === "firecrawl");
  assert.equal(back?.status, "ready");
  assert.deepEqual(back?.missingSettings, []);
  // The route recomputes env flags on every request (no stale cache).
  const routeSrc = read("app/api/setup-status/route.ts");
  assert.match(
    routeSrc,
    /hasEnv: \(name\) => Boolean\(process\.env\[name\]\?\.trim\(\)\)/
  );
  assert.match(routeSrc, /assemble: \(probes\) =>/);
});

test("Setup hub usage (A3.6): spend + remaining from billing export, link to billing; 'not connected yet' names the two billing vars; budget alert is a recommendation", () => {
  const live = buildSetupHub(
    hubInput(ALL_ENV, {
      billing: {
        reachable: true,
        spentUsd: 3.25,
        leftUsd: 36.75,
        currency: "USD",
        consoleUrl: "https://console.cloud.google.com/billing/ACC",
        budgetAlertConfigured: true,
        budgetAlertUrl: "https://console.cloud.google.com/billing/ACC/budgets",
        exportVarsMissing: [],
        howToConnectUrl: "https://console.cloud.google.com/billing/ACC/export",
      },
    })
  ).find((s) => s.id === "usage")?.rows;
  const spend = live?.find((r) => r.id === "gcp_spend");
  assert.equal(spend?.status, "ready");
  assert.deepEqual(spend?.params, { spent: "$3.25", left: "$36.75" });
  assert.equal(
    spend?.action.kind === "link" ? spend.action.href : "",
    "https://console.cloud.google.com/billing/ACC"
  );
  assert.equal(live?.find((r) => r.id === "budget_alert")?.status, "ready");

  const missing = buildSetupHub(
    hubInput(ALL_ENV, {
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
    })
  ).find((s) => s.id === "usage")?.rows;
  const spendMissing = missing?.find((r) => r.id === "gcp_spend");
  assert.equal(spendMissing?.status, "action_needed");
  assert.deepEqual(spendMissing?.missingSettings, [
    "GOOGLE_CLOUD_BILLING_ACCOUNT_ID",
    "GOOGLE_BIGQUERY_BILLING_TABLE",
  ]);
  const alert = missing?.find((r) => r.id === "budget_alert");
  assert.equal(alert?.variant, "unknown");
  for (const locale of ["en", "tr"] as const) {
    const copy = getCopy(locale);
    // An alert is an email, never a cap.
    assert.match(
      copy.setupRow_budget_alert_missing,
      locale === "en" ? /never stops/ : /hiçbir şeyi durdurmaz/
    );
  }
  const billingSrc = read("lib/billing/vertex-cloud-usage.ts");
  assert.match(billingSrc, /GOOGLE_CLOUD_BILLING_ACCOUNT_ID/);
  assert.match(billingSrc, /GOOGLE_BIGQUERY_BILLING_TABLE/);
  assert.match(billingSrc, /budgetAlertConfigured/);
});

// ---------------------------------------------------------------------------
// EN / TR copy completeness
// ---------------------------------------------------------------------------

test("EN/TR: dictionary complete; every picker, reason, effort and Setup row key exists in both, and Turkish characters are intact", () => {
  const report = validateBilingualDictionary(
    uiCopy.en as unknown as Record<string, unknown>,
    uiCopy.tr as unknown as Record<string, unknown>
  );
  assert.deepEqual(report.missingInTr, []);
  assert.deepEqual(report.missingInEn, []);
  assert.deepEqual(report.emptyInTr, []);

  const keys = new Set<string>();
  for (const entry of MODEL_CATALOG) {
    keys.add(`modelPayer_${entry.payer}`);
    keys.add(`lane_${entry.lane.replace("-", "_")}`);
  }
  for (const reason of [
    "needs_mac",
    "vertex_not_configured",
    "fallback_only",
    "copilot_not_configured",
  ]) {
    keys.add(`modelReason_${reason}`);
    keys.add(`modelConnectCardBody_${reason}`);
  }
  for (const effort of EFFORTS) {
    keys.add(`effort_${effort}`);
  }
  // Every row in every state the hub can produce.
  const variants: SetupHubInput[] = [
    hubInput(ALL_ENV),
    hubInput({}),
    hubInput(
      { REDIS_URL: true },
      { redisReachable: false, googleSignInReady: false }
    ),
    hubInput(ALL_ENV, {
      googleConnected: true,
      googleDisabledServices: ["Gmail"],
      githubConnected: true,
      macModelBridgeOnline: true,
    }),
  ];
  for (const input of variants) {
    for (const section of buildSetupHub(input)) {
      keys.add(`setupSection_${section.id}`);
      keys.add(`setupSectionHint_${section.id}`);
      for (const row of section.rows) {
        const k = setupRowCopyKeys(row);
        keys.add(k.label);
        keys.add(k.text);
        keys.add(`setupStatus_${row.status}`);
        if (row.action.kind === "link") {
          keys.add(row.action.labelKey);
        }
      }
    }
  }
  for (const v of ["ready", "missing"]) {
    keys.add(`setupRow_gcp_spend_${v}`);
    keys.add(`setupRow_budget_alert_${v}`);
  }
  keys.add("setupRow_gcp_spend_ready_no_budget");
  keys.add("setupRow_budget_alert_unknown");
  // Phase 3c: every Skills and Routines page label.
  const pageKeys = Object.keys(uiCopy.en).filter((k) =>
    /^(routines|skills)_/.test(k)
  );
  assert.ok(pageKeys.length >= 80, `only ${pageKeys.length} page keys`);
  for (const key of pageKeys) {
    keys.add(key);
  }
  for (const key of keys) {
    const en = copyText(uiCopy.en, key);
    const tr = copyText(uiCopy.tr, key);
    assert.ok(en.trim(), `EN missing ${key}`);
    assert.ok(tr.trim(), `TR missing ${key}`);
  }
  // Turkish renders with its own letters, and no mojibake slipped in.
  const trText = Object.values(uiCopy.tr)
    .filter((v): v is string => typeof v === "string")
    .join(" ");
  for (const ch of ["ş", "ğ", "ı", "ü", "ö", "ç", "İ"]) {
    assert.ok(trText.includes(ch), `TR copy has no ${ch}`);
  }
  assert.doesNotMatch(trText, /Ã|Ä±|Å|�/);
  assert.equal(uiCopy.tr.modelGroupMac, "Mac mini'nizde çalışır");
});

// ---------------------------------------------------------------------------
// D8: no in-app budget, cap or reservation
// ---------------------------------------------------------------------------

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) {
      walk(rel, out);
    } else if (/\.(ts|tsx)$/.test(name)) {
      out.push(rel);
    }
  }
  return out;
}

test("D8 (A3.7): nothing blocks or reserves by the app's own counters — code search", () => {
  const files = [
    ...walk("lib"),
    ...walk("app"),
    ...walk("components"),
    ...walk("hooks"),
  ];
  const forbidden =
    /AI_MONTHLY_ALLOWANCE_USD|reserveUsd|reserveCost|IMAGE_RESERVE_USD|VIDEO_RESERVE_USD|spend_cap_exceeded|ledger\.reserve\(|reservationId/;
  const hits: string[] = [];
  for (const file of files) {
    const src = readFileSync(join(ROOT, file), "utf8");
    if (forbidden.test(src)) {
      hits.push(file);
    }
    // ModelUsage.reservedUsd may only appear as the legacy column written as
    // a constant 0 in the ledger INSERT (never read).
    // (lib/db/ensure-parity-schema.ts only declares the column, DEFAULT 0.)
    if (
      /reservedUsd/.test(src) &&
      file !== "lib/ai/routing/ledger.ts" &&
      file !== "lib/db/ensure-parity-schema.ts"
    ) {
      hits.push(`${file} (reservedUsd)`);
    }
  }
  assert.deepEqual(hits, []);
  const ledger = read("lib/ai/routing/ledger.ts");
  assert.doesNotMatch(ledger, /SELECT[^`]*"reservedUsd"/);
  assert.match(
    ledger,
    /\$\{0 \/\* legacy NOT NULL column; never read \(D8\) \*\/\}/
  );
});

test("D8: the ledger records a call without any amount and never rejects", async () => {
  const saved = process.env.POSTGRES_URL;
  Reflect.deleteProperty(process.env, "POSTGRES_URL");
  try {
    const ledger = createUsageLedger("owner", "req");
    const ids = await Promise.all(
      Array.from({ length: 25 }, () =>
        ledger.begin({ model: "gemini-nano-banana-2.1" })
      )
    );
    assert.equal(new Set(ids).size, 25);
    await ledger.settle(ids[0], "gemini-nano-banana-2.1", "media_image_ok");
  } finally {
    if (saved !== undefined) {
      process.env.POSTGRES_URL = saved;
    }
  }
});

test("housekeeping: no billing-account or project identifiers in app source", () => {
  const files = [...walk("lib"), ...walk("app"), ...walk("components")];
  const hits = files.filter((file) =>
    /0140A2-72DEB2-62EDCD|project-cd0bc64c/.test(
      readFileSync(join(ROOT, file), "utf8")
    )
  );
  assert.deepEqual(hits, []);
});

// ---------------------------------------------------------------------------
// Per-task choice — A3.2
// ---------------------------------------------------------------------------

test("per-task choice (A3.2): 'on Neon, high' is stored on the task and used by the executor; routines carry their own model", async () => {
  const { createInMemoryTaskStore } = await import("../../lib/tasks/runner");
  const { createDelegateTaskTool, registerDelegatedTaskDispatcher } =
    await import("../../lib/ai/tools/delegate-task");
  const { claimDueRoutinesInMemory } = await import("../../lib/cron/claim");
  const { resolveTaskRuntime, resolveTaskRuntimeModel } = await import(
    "../../lib/tasks/runtime"
  );
  const { generateTextModelStep } = await import("../../lib/tasks/executor");

  const store = createInMemoryTaskStore();
  registerDelegatedTaskDispatcher(async ({ task }) => {
    await Promise.resolve();
    return { task, mode: "inline" };
  });
  try {
    const delegate = createDelegateTaskTool({ userId: "owner", store }) as any;
    const out = await delegate.execute(
      {
        title: "ISA research",
        prompt: "Research UK ISA allowance changes for 2027.",
        model: "gemini-4-neon",
        effort: "high",
      },
      { toolCallId: "t1", messages: [] }
    );
    assert.equal(out.status, "queued");
    const saved = await store.getTaskById(out.task.id);
    assert.equal(saved?.modelId, "gemini-4-neon");
    assert.equal(saved?.effort, "high");
    assert.equal(saved?.runtime, "cloud");

    // Nothing named → inherits the chat's choice.
    const inherit = createDelegateTaskTool({
      userId: "owner",
      store,
      defaultModelId: "gemini-4-hydrogen",
      defaultEffort: "medium",
    }) as any;
    const out2 = await inherit.execute(
      { title: "Brief", prompt: "Summarise today's FTSE moves." },
      { toolCallId: "t2", messages: [] }
    );
    const saved2 = await store.getTaskById(out2.task.id);
    assert.equal(saved2?.modelId, "gemini-4-hydrogen");
    assert.equal(saved2?.effort, "medium");
  } finally {
    registerDelegatedTaskDispatcher(null);
  }

  // A Claude task goes to the Mac runtime (fails honestly until Phase 5).
  assert.equal(
    resolveTaskRuntime({
      kind: "executor",
      prompt: "Write the page",
      modelId: "claude-opus-5.5",
    }),
    "mac"
  );
  assert.equal(resolveTaskRuntimeModel("auto"), "gemini-4-hydrogen");
  assert.equal(resolveTaskRuntimeModel(null), "gemini-4-hydrogen");
  assert.equal(resolveTaskRuntimeModel("gemini-4-neon"), "gemini-4-neon");

  // Routine: its next run uses the routine's model and effort.
  const now = new Date("2026-12-01T09:00:00Z");
  const claimed = await claimDueRoutinesInMemory({
    routines: [
      {
        id: "r1",
        userId: "owner",
        cronExpression: "0 9 * * *",
        timezone: "UTC",
        prompt: "Morning brief",
        enabled: true,
        nextRunAt: new Date("2026-12-01T08:59:00Z"),
        lastOutput: null,
        lastError: null,
        modelId: "gemini-4-neon",
        effort: "xhigh",
      },
    ],
    store,
    now,
    maxBatch: 5,
  });
  const routineTask = await store.getTaskById(claimed[0].taskId);
  assert.equal(routineTask?.modelId, "gemini-4-neon");
  assert.equal(routineTask?.effort, "xhigh");
  const claimSrc = read("lib/cron/claim.ts");
  assert.match(claimSrc, /c\."modelId", c\."effort"/);

  // The executor passes the task's effort to the model call.
  const seen: unknown[] = [];
  const step = generateTextModelStep(
    () => {
      throw new Error("stop");
    },
    (task) => task.effort
  );
  await step({
    task: { ...(routineTask as any) },
    system: "",
    messages: [],
    tools: {},
  } as never).catch((e: Error) => seen.push(e.message));
  assert.deepEqual(seen, ["stop"]);
  const execSrc = read("lib/tasks/executor.ts");
  assert.match(
    execSrc,
    /providerOptions: \{ openai: \{ reasoningEffort: effort \} \}/
  );
  const runtimeSrc = read("lib/tasks/executor-runtime.ts");
  assert.match(runtimeSrc, /resolveTaskRuntimeModel\(task\.modelId\)/);
  assert.match(runtimeSrc, /\(task\) => task\.effort/);
});
