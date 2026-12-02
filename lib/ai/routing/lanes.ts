import type { LanguageModelV4 } from "@ai-sdk/provider";
import { createCopilotHaikuVmAdapter } from "../copilot-vm-model";
import { createMacBridgeAdapter } from "../mac-bridge-model";
import { createVertexGeminiAdapter } from "../vertex-model";
import {
  isCopilotFallbackModel,
  isMacBridgeModel,
  isVertexModel,
  type PremiumModelId,
} from "./catalog";
import { createRoutedModel } from "./model";
import { ModelFailure } from "./policy";
import type { InferenceSession } from "./session";
import { forcedPrimaryStatus, withForcedPrimaryFailure } from "./test-hooks";

/**
 * The subscription lane chain (Phase 5) for one inference session:
 * Gemini 4 on Vertex → Copilot Claude Haiku 5.5 (Cloud VM relay) → the
 * owner's Mac mini bridge. No pay-per-use lane exists.
 *
 * Kept free of `server-only` so the route, the background executor and the
 * local acceptance harness build the exact same routed model.
 */
export function createSubscriptionRoutedModel(
  modelId: PremiumModelId,
  session: InferenceSession
): LanguageModelV4 {
  // Non-production only (never in production): force Vertex to fail so the
  // cross-provider chain can be exercised for real.
  const forced = forcedPrimaryStatus(session.forcePrimaryStatus);
  return createRoutedModel(
    modelId,
    session,
    (id) => {
      if (isVertexModel(id)) {
        const adapter = createVertexGeminiAdapter(id);
        return forced ? withForcedPrimaryFailure(adapter, forced) : adapter;
      }
      if (isCopilotFallbackModel(id)) {
        return createCopilotHaikuVmAdapter();
      }
      if (isMacBridgeModel(id)) {
        return createMacBridgeAdapter(
          session.macBridgeTarget ?? { engine: "claude" }
        );
      }
      throw new ModelFailure("unavailable");
    },
    { vertexSearch: true }
  );
}
