/**
 * Honest availability for every catalogue entry (REDESIGN_PLAN §5.6, A3.3).
 *
 * Pure: takes the live flags as input so it can be unit-tested and reused by
 * `/api/models`, the chat route and the capability manifest. Every entry is
 * returned — unavailable ones carry a reason code (rendered in EN/TR by
 * `lib/ui-copy.ts`) and the Setup row to fix it.
 */
import {
  type Effort,
  type Lane,
  laneConnectHref,
  MAC_MINI_ID,
  MODEL_CATALOG,
  type ModelEntry,
  type ModelSurface,
  type Payer,
  type RunsOn,
} from "./index";

export type UnavailableReason =
  | "needs_mac"
  | "vertex_not_configured"
  | "fallback_only"
  | "copilot_not_configured";

export type LaneFlags = {
  /** Vertex WIF configured (or Copilot fallback, which still answers). */
  vertexReady: boolean;
  copilotReady: boolean;
  /**
   * The Mac bridge that runs `claude` / `codex` / `agy` jobs. It does not
   * exist before Phase 5, so callers pass false today.
   */
  macBridgeOnline: boolean;
  /**
   * Phase 5: MAC_BRIDGE_URL + MAC_BRIDGE_SECRET are set. The single
   * "Mac mini (Claude / Codex / Antigravity)" row is only listed when true.
   */
  macBridgeConfigured?: boolean;
};

export type ModelAvailabilityEntry = {
  id: string;
  label: { en: string; tr: string };
  lane: Lane;
  payer: Payer;
  runsOn: RunsOn;
  surfaces: readonly ModelSurface[];
  efforts: readonly Effort[];
  defaultEffort: Effort | null;
  available: boolean;
  reason: UnavailableReason | null;
  connectHref: string | null;
};

function reasonFor(
  entry: ModelEntry,
  flags: LaneFlags
): UnavailableReason | null {
  switch (entry.lane) {
    case "vertex":
      return flags.vertexReady || flags.copilotReady
        ? null
        : "vertex_not_configured";
    case "copilot":
      return flags.copilotReady ? "fallback_only" : "copilot_not_configured";
    default:
      return flags.macBridgeOnline ? null : "needs_mac";
  }
}

export function computeModelAvailability(
  flags: LaneFlags
): ModelAvailabilityEntry[] {
  return MODEL_CATALOG.filter(
    (entry) => entry.id !== MAC_MINI_ID || flags.macBridgeConfigured === true
  ).map((entry) => {
    const reason = reasonFor(entry, flags);
    // "fallback_only" is informational: the entry works, but only as the
    // automatic fallback, so it is never selectable.
    const available = reason === null;
    return {
      id: entry.id,
      label: entry.label,
      lane: entry.lane,
      payer: entry.payer,
      runsOn: entry.runsOn,
      surfaces: entry.surfaces,
      efforts: entry.efforts,
      defaultEffort: entry.defaultEffort,
      available,
      reason,
      connectHref:
        reason && reason !== "fallback_only"
          ? laneConnectHref(entry.lane)
          : null,
    };
  });
}

/**
 * The model a turn actually uses when the stored choice cannot run right now
 * (§5.4 rule 3: a Mac-lane chat falls back at once, with a note). Returns
 * null when the stored choice is fine.
 */
export function resolveUnavailableChoice(
  modelId: string,
  entries: readonly ModelAvailabilityEntry[]
): {
  useModelId: string;
  fallbackFrom: string;
  reason: UnavailableReason;
} | null {
  const entry = entries.find((e) => e.id === modelId);
  if (!entry || entry.available) {
    return null;
  }
  return {
    useModelId: "auto",
    fallbackFrom: modelId,
    reason: entry.reason ?? "needs_mac",
  };
}

/**
 * Phase 3 placeholder kept for callers without a health check. Phase 5
 * callers pass the live bridge health (`lib/mac-bridge/http-bridge.ts`).
 */
export function isMacModelBridgeOnline(): boolean {
  return false;
}
