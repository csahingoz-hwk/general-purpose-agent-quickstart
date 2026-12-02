import { isHttpBridgeConfigured } from "../../mac-bridge/http-bridge";
import { isCopilotFallbackConfigured } from "../copilot-vm-model";
import { isVertexWifConfigured } from "../vertex-auth";

/**
 * Model pricing & budget catalog.
 * - `gemini-4-hydrogen` and `gemini-4-neon` execute directly on Google Cloud
 *   Vertex AI (the owner's Google Cloud project and billing account
 *   covered by the $40/mo Google AI Ultra credit), so they cost $0 cash
 *   (`input/output = 0` in the usage ledger).
 * - `claude-haiku-5.5` executes ONLY as fallback on Vertex failure/timeout via
 *   the GitHub Copilot SDK on the Cloud VM bridge (covered by GitHub Copilot
 *   subscription, $0 pay-per-use cash spend).
 * There is no pay-per-use lane: the legacy Groq, OpenAI and AI Gateway chat
 * paths were removed in Phase 3.
 */
/**
 * Output ceilings for the Vertex Gemini 4 models (verified 30 Nov 2026):
 * - Google Cloud model cards (docs.cloud.google.com/gemini-enterprise-agent-platform/
 *   models/gemini/4-neon and .../4-hydrogen): one foreground generation segment
 *   (streaming or not) produces at most 65,536 output tokens, thinking included.
 *   The 1,048,576 figure on the card is the unified input+output ceiling reached
 *   only through long-decode continuation, which this adapter does not use.
 * - Live probe (`scripts/acceptance/probe-output-limits.ts`): Vertex rejects
 *   maxOutputTokens above 1,048,576 with HTTP 400 and accepts 65,537+.
 */
export const GEMINI_4_SEGMENT_OUTPUT_LIMIT = 65_536;

export const premiumModels = {
  "gemini-4-hydrogen": {
    input: 0,
    cached: 0,
    cacheWrite: 0,
    output: 0,
    contextWindow: 1_000_000,
    inferenceBudget: 65_536,
    outputLimit: GEMINI_4_SEGMENT_OUTPUT_LIMIT,
  },
  "gemini-4-neon": {
    input: 0,
    cached: 0,
    cacheWrite: 0,
    output: 0,
    contextWindow: 1_000_000,
    inferenceBudget: 65_536,
    outputLimit: GEMINI_4_SEGMENT_OUTPUT_LIMIT,
  },
  "claude-haiku-5.5": {
    input: 0,
    cached: 0,
    cacheWrite: 0,
    output: 0,
    contextWindow: 200_000,
    inferenceBudget: 65_536,
    outputLimit: 8192,
  },
  // Phase 5: the owner's Mac mini CLIs (claude / codex / agy) through the
  // signed HTTPS bridge, on the owner's own subscriptions ($0 cash). Plain
  // model, no tools. The bridge trims the prompt to its 20k-char limit.
  "mac-bridge": {
    input: 0,
    cached: 0,
    cacheWrite: 0,
    output: 0,
    contextWindow: 200_000,
    inferenceBudget: 65_536,
    outputLimit: 16_384,
  },
} as const;

export type PremiumModelId = keyof typeof premiumModels;
export type VertexModelId = "gemini-4-hydrogen" | "gemini-4-neon";

/**
 * Web search runs as Vertex Google Search grounding (Ultra credit) or, on the
 * Copilot fallback, through the public search fallback. The provider-executed
 * `webSearch` tool carries this id so the adapters can recognise it.
 */
export const WEB_SEARCH_MAX_CALLS = 8;
export const WEB_SEARCH_TOOL_ID = "google.vertex_search";

export const HYDROGEN = "gemini-4-hydrogen" as const;
export const NEON = "gemini-4-neon" as const;
export const COPILOT_HAIKU = "claude-haiku-5.5" as const;
export const MAC_BRIDGE = "mac-bridge" as const;

export function isPremiumModel(id: string): id is PremiumModelId {
  return Object.hasOwn(premiumModels, id);
}
export function isVertexModel(id: string): id is VertexModelId {
  return id === HYDROGEN || id === NEON;
}
export function isCopilotFallbackModel(id: string): id is typeof COPILOT_HAIKU {
  return id === COPILOT_HAIKU;
}
export function isMacBridgeModel(id: string): id is typeof MAC_BRIDGE {
  return id === MAC_BRIDGE;
}
/** A lane on a different provider/quota than Vertex (Copilot, Mac mini). */
export function isCrossProviderLane(id: string): boolean {
  return id === COPILOT_HAIKU || id === MAC_BRIDGE;
}
export function vertexEnabled() {
  return isVertexWifConfigured();
}
export function copilotFallbackEnabled() {
  return isCopilotFallbackConfigured();
}
/** MAC_BRIDGE_URL + MAC_BRIDGE_SECRET (+ APP_OWNER_EMAIL) are configured. */
export function macBridgeFallbackEnabled() {
  return isHttpBridgeConfigured();
}

/**
 * Backup lanes added to every inference session (chat, background executor,
 * Telegram, voice hand-off), in chain order: Copilot Claude Haiku, then the
 * Mac mini bridge. One list so every surface falls back the same way.
 */
export function crossProviderFallbackLanes(): PremiumModelId[] {
  return [
    ...(copilotFallbackEnabled() ? [COPILOT_HAIKU] : []),
    ...(macBridgeFallbackEnabled() ? [MAC_BRIDGE] : []),
  ];
}

/**
 * Web search is available on the Vertex AI Gemini 4 models (Vertex Google
 * Search grounding on Ultra credit).
 */
export function webSearchLane(modelId: string) {
  return isVertexModel(modelId) && vertexEnabled();
}

/** The primary chat lane (Vertex WIF) is configured. */
export function premiumLaneEnabled() {
  return vertexEnabled();
}
