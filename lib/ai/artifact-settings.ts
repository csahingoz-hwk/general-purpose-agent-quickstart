import { estimateModelTokens } from "./context/budget";
import { premiumLaneEnabled } from "./routing/catalog";
import { resolveIdleTimeoutMs } from "./stream-timers";

export type ArtifactOutputKind =
  | "text"
  | "code"
  | "sheet"
  | "html"
  | "suggestions";

/**
 * Visible-output allowance per artifact kind on the premium (Vertex Gemini)
 * lane. The Vertex adapter adds thinking headroom on top and clamps the sum to
 * the model's real single-segment ceiling (65,536), so these are allowances for
 * the content itself, not budgets. A full landing page or long script needs
 * tens of thousands of tokens; a suggestion list needs few.
 */
export const ARTIFACT_OUTPUT_ALLOWANCE: Record<ArtifactOutputKind, number> = {
  html: 49_152,
  code: 32_768,
  text: 16_384,
  sheet: 16_384,
  suggestions: 4096,
};

/** Wait for the first chunk (Neon may think for a while before writing). */
export const ARTIFACT_FIRST_CHUNK_MS = 90_000;

/** Nested artifact calls must obey the same provider/privacy policy as chat. */
export function artifactSettings(
  instructions: string,
  prompt: string,
  signal?: AbortSignal,
  kind: ArtifactOutputKind = "text"
) {
  const premium = premiumLaneEnabled();
  const maxOutputTokens = premium ? ARTIFACT_OUTPUT_ALLOWANCE[kind] : 768;
  // Legacy free lane only: its whole request must fit a small per-minute
  // window. The premium lane is bounded by the model's own context window
  // (checked in the routed model), not by an app-side number (D8).
  if (
    !premium &&
    estimateModelTokens({ instructions, prompt }) + maxOutputTokens + 350 > 3400
  ) {
    throw new Error("chat_context_budget");
  }
  return {
    instructions,
    prompt,
    maxOutputTokens,
    onError: () => {
      /* Ledger and UI handle safe errors; never log upstream request bodies. */
    },
    maxRetries: 0,
    // Idle-based, like chat: a long page that keeps streaming is never cut;
    // a stalled stream fails after the idle gap.
    timeout: {
      firstChunkMs: ARTIFACT_FIRST_CHUNK_MS,
      chunkMs: resolveIdleTimeoutMs(),
    },
    ...(signal ? { abortSignal: signal } : {}),
    providerOptions: { openai: { reasoningEffort: "low" } },
    telemetry: { recordInputs: false, recordOutputs: false },
  };
}
