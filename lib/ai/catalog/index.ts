/**
 * One model catalogue (REDESIGN_PLAN §5.1, D7).
 *
 * Every model the owner can see is listed here with its lane (where it runs),
 * who pays for it, which effort levels it accepts and whether it can be picked
 * for a chat or a background task. Availability is computed separately
 * (`availability.ts`) so this module stays pure and safe for browser code.
 *
 * Owner rules encoded here:
 * - No per-token lanes. Claude and GPT only run through the vendor's own CLI
 *   on the Mac mini (subscription), so they are listed but unavailable until
 *   the Mac bridge exists (Phase 5).
 * - Copilot Claude Haiku is a fallback only — never pickable.
 * - `gemini-3.8-flash` (and any 3.x text model) is never listed.
 */

export type Lane =
  | "vertex"
  | "mac-claude"
  | "mac-codex"
  | "mac-agy"
  | "copilot";

export type Billing = "google-credit" | "subscription";
export type Effort = "low" | "medium" | "high" | "xhigh";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh"];
export type RunsOn = "cloud" | "mac";

/** Who pays, in words the owner reads in the picker (copy key suffix). */
export type Payer =
  | "google_credit"
  | "claude_subscription"
  | "chatgpt_plan"
  | "ultra_plan"
  | "copilot_subscription";

export type ModelSurface = "chat" | "task";

export type ModelEntry = {
  /** What is stored on `Chat.modelId` / `BackgroundTask.modelId`. */
  id: string;
  label: { en: string; tr: string };
  lane: Lane;
  billing: Billing;
  payer: Payer;
  runsOn: RunsOn;
  capabilities: {
    tools: boolean;
    vision: boolean;
    longOutput: boolean;
  };
  /** Empty for Auto: the router chooses the effort per turn. */
  efforts: readonly Effort[];
  defaultEffort: Effort | null;
  /** Real provider output ceiling (not an app budget); null when unknown. */
  maxOutputTokens: number | null;
  /** Where the owner can pick it. Empty = never pickable (fallback only). */
  surfaces: readonly ModelSurface[];
  /** The id the runtime actually calls for this entry (Auto → Hydrogen). */
  runtimeModelId: string;
};

export const AUTO_MODEL_ID = "auto" as const;
export const HYDROGEN_ID = "gemini-4-hydrogen" as const;
export const NEON_ID = "gemini-4-neon" as const;
export const CARBON_ID = "gemini-4-carbon" as const;
export const COPILOT_HAIKU_ID = "claude-haiku-5.5" as const;
/** Phase 5: one picker row for the Mac mini bridge (default Claude Sonnet). */
export const MAC_MINI_ID = "mac-mini" as const;
/** Runtime lane id for every Mac mini entry (lib/ai/routing/catalog.ts). */
export const MAC_BRIDGE_RUNTIME_ID = "mac-bridge" as const;

/** Gemini 4 single-segment output ceiling (model cards, verified 30 Nov 2026). */
const GEMINI_4_OUTPUT = 65_536;
const VERTEX_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh"];
const CLI_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh"];

export const MODEL_CATALOG: readonly ModelEntry[] = [
  {
    id: AUTO_MODEL_ID,
    label: { en: "Auto", tr: "Otomatik" },
    lane: "vertex",
    billing: "google-credit",
    payer: "google_credit",
    runsOn: "cloud",
    capabilities: { tools: true, vision: true, longOutput: true },
    efforts: [],
    defaultEffort: null,
    maxOutputTokens: GEMINI_4_OUTPUT,
    surfaces: ["chat", "task"],
    runtimeModelId: HYDROGEN_ID,
  },
  {
    id: HYDROGEN_ID,
    label: { en: "Gemini 4 Hydrogen", tr: "Gemini 4 Hydrogen" },
    lane: "vertex",
    billing: "google-credit",
    payer: "google_credit",
    runsOn: "cloud",
    capabilities: { tools: true, vision: true, longOutput: true },
    efforts: VERTEX_EFFORTS,
    defaultEffort: "low",
    maxOutputTokens: GEMINI_4_OUTPUT,
    surfaces: ["chat", "task"],
    runtimeModelId: HYDROGEN_ID,
  },
  {
    id: NEON_ID,
    label: { en: "Gemini 4 Neon", tr: "Gemini 4 Neon" },
    lane: "vertex",
    billing: "google-credit",
    payer: "google_credit",
    runsOn: "cloud",
    capabilities: { tools: true, vision: true, longOutput: true },
    efforts: VERTEX_EFFORTS,
    defaultEffort: "high",
    maxOutputTokens: GEMINI_4_OUTPUT,
    surfaces: ["chat", "task"],
    runtimeModelId: NEON_ID,
  },
  {
    id: MAC_MINI_ID,
    label: {
      en: "Mac mini (Claude / Codex / Antigravity)",
      tr: "Mac mini (Claude / Codex / Antigravity)",
    },
    lane: "mac-claude",
    billing: "subscription",
    payer: "claude_subscription",
    runsOn: "mac",
    capabilities: { tools: false, vision: false, longOutput: true },
    efforts: [],
    defaultEffort: null,
    maxOutputTokens: null,
    surfaces: ["chat"],
    runtimeModelId: MAC_BRIDGE_RUNTIME_ID,
  },
  {
    id: "claude-opus-5.5",
    label: { en: "Claude Opus 5.5", tr: "Claude Opus 5.5" },
    lane: "mac-claude",
    billing: "subscription",
    payer: "claude_subscription",
    runsOn: "mac",
    capabilities: { tools: false, vision: true, longOutput: true },
    efforts: CLI_EFFORTS,
    defaultEffort: "high",
    maxOutputTokens: null,
    surfaces: ["chat", "task"],
    runtimeModelId: "claude-opus-5.5",
  },
  {
    id: "claude-sonnet-5.5",
    label: { en: "Claude Sonnet 5.5", tr: "Claude Sonnet 5.5" },
    lane: "mac-claude",
    billing: "subscription",
    payer: "claude_subscription",
    runsOn: "mac",
    capabilities: { tools: false, vision: true, longOutput: true },
    efforts: CLI_EFFORTS,
    defaultEffort: "medium",
    maxOutputTokens: null,
    surfaces: ["chat", "task"],
    runtimeModelId: "claude-sonnet-5.5",
  },
  {
    id: "gpt-6.2-sol",
    label: { en: "GPT-6.2 Sol", tr: "GPT-6.2 Sol" },
    lane: "mac-codex",
    billing: "subscription",
    payer: "chatgpt_plan",
    runsOn: "mac",
    capabilities: { tools: false, vision: false, longOutput: true },
    efforts: CLI_EFFORTS,
    defaultEffort: "high",
    maxOutputTokens: null,
    surfaces: ["chat", "task"],
    runtimeModelId: "gpt-6.2-sol",
  },
  {
    id: "gpt-6.1-terra",
    label: { en: "GPT-6.1 Terra", tr: "GPT-6.1 Terra" },
    lane: "mac-codex",
    billing: "subscription",
    payer: "chatgpt_plan",
    runsOn: "mac",
    capabilities: { tools: false, vision: false, longOutput: true },
    efforts: CLI_EFFORTS,
    defaultEffort: "medium",
    maxOutputTokens: null,
    surfaces: ["chat", "task"],
    runtimeModelId: "gpt-6.1-terra",
  },
  {
    id: "agy:gemini-4-neon",
    label: { en: "Gemini 4 Neon (agent)", tr: "Gemini 4 Neon (ajan)" },
    lane: "mac-agy",
    billing: "subscription",
    payer: "ultra_plan",
    runsOn: "mac",
    capabilities: { tools: true, vision: true, longOutput: true },
    efforts: CLI_EFFORTS,
    defaultEffort: "high",
    maxOutputTokens: null,
    surfaces: ["task"],
    runtimeModelId: "gemini-4-neon",
  },
  {
    id: COPILOT_HAIKU_ID,
    label: { en: "Claude Haiku 5.5", tr: "Claude Haiku 5.5" },
    lane: "copilot",
    billing: "subscription",
    payer: "copilot_subscription",
    runsOn: "cloud",
    capabilities: { tools: true, vision: true, longOutput: false },
    efforts: [],
    defaultEffort: null,
    maxOutputTokens: 8192,
    surfaces: [],
    runtimeModelId: COPILOT_HAIKU_ID,
  },
];

const BY_ID = new Map(MODEL_CATALOG.map((entry) => [entry.id, entry]));

export function getCatalogEntry(id: string | null | undefined) {
  return id ? BY_ID.get(id) : undefined;
}

export function isCatalogModelId(id: string | null | undefined): boolean {
  return Boolean(getCatalogEntry(id));
}

export function isPickable(id: string, surface: ModelSurface): boolean {
  return getCatalogEntry(id)?.surfaces.includes(surface) ?? false;
}

export function isEffort(value: unknown): value is Effort {
  return (
    typeof value === "string" && (EFFORTS as readonly string[]).includes(value)
  );
}

/**
 * The effort to use for an entry: the requested one if the entry accepts it,
 * else the entry's default. Auto returns null (the router decides).
 */
export function normalizeEffort(
  modelId: string,
  requested: unknown
): Effort | null {
  const entry = getCatalogEntry(modelId);
  if (!entry || entry.efforts.length === 0) {
    return null;
  }
  if (isEffort(requested) && entry.efforts.includes(requested)) {
    return requested;
  }
  return entry.defaultEffort;
}

/** Rows shown in the picker, in display order, for one surface. */
export function pickerEntries(surface: ModelSurface): ModelEntry[] {
  return MODEL_CATALOG.filter((entry) => entry.surfaces.includes(surface));
}

/** The Connect target for a lane (Setup anchors, see setup page ids). */
export function laneConnectHref(lane: Lane): string {
  switch (lane) {
    case "vertex":
      return "/setup#setup-model_cloud";
    case "copilot":
      return "/setup#setup-model_copilot";
    default:
      return "/setup#setup-mac_mini";
  }
}

/**
 * Mac mini bridge target (engine + allowlisted model id from
 * lib/mac-bridge/core.mjs) for a Mac-lane catalogue entry, else null.
 */
const MAC_BRIDGE_TARGETS: Record<
  string,
  { engine: "claude" | "codex" | "agy"; model: string }
> = {
  [MAC_MINI_ID]: { engine: "claude", model: "sonnet" },
  "claude-opus-5.5": { engine: "claude", model: "opus" },
  "claude-sonnet-5.5": { engine: "claude", model: "sonnet" },
  "gpt-6.2-sol": { engine: "codex", model: "gpt-6.2-sol" },
  "gpt-6.1-terra": { engine: "codex", model: "gpt-6.1-terra" },
  "agy:gemini-4-neon": { engine: "agy", model: "gemini-4-neon-high" },
};

export function macBridgeTargetFor(
  id: string | null | undefined
): { engine: "claude" | "codex" | "agy"; model: string } | null {
  return id && Object.hasOwn(MAC_BRIDGE_TARGETS, id)
    ? (MAC_BRIDGE_TARGETS[id] ?? null)
    : null;
}

/** Owner rule: no picker entry may ever be a 3.x Flash text model. */
export function isForbiddenCatalogId(id: string): boolean {
  return /gemini-3(\.\d+)?-flash/i.test(id);
}
