import "server-only";
import { isForbiddenChatModel } from "@/lib/ai/google-models";
import { ChatbotError } from "../errors";
import { createCopilotHaikuVmAdapter } from "./copilot-vm-model";
import { createMacBridgeAdapter } from "./mac-bridge-model";
import {
  COPILOT_HAIKU,
  copilotFallbackEnabled,
  isCopilotFallbackModel,
  isMacBridgeModel,
  isVertexModel,
  MAC_BRIDGE,
  macBridgeFallbackEnabled,
  vertexEnabled,
} from "./routing/catalog";
import { createRoutedModel } from "./routing/model";
import { inferenceSession } from "./routing/session";
import {
  forcedPrimaryStatus,
  withForcedPrimaryFailure,
} from "./routing/test-hooks";
import { createVertexGeminiAdapter } from "./vertex-model";

export function getLanguageModel(modelId: string) {
  // Owner rule: gemini-3.8-flash is never a text/chat model (voice lanes only).
  if (isForbiddenChatModel(modelId)) {
    throw new ChatbotError("offline:model_setup");
  }

  // Standing owner rule: NO pay-per-use models (no paid Vercel AI Gateway
  // credits, no OpenAI/Anthropic API keys, no Groq).
  // Phase 5 chain: Gemini 4 (Vertex, `global`) -> Copilot Claude Haiku 5.5
  // (Cloud VM) -> the owner's Mac mini CLIs (signed bridge) -> named error.
  // The Mac mini lane can also be picked directly (owner only).
  const macChoice = isMacBridgeModel(modelId);
  if (
    !(isVertexModel(modelId) || macChoice) ||
    (!(vertexEnabled() || copilotFallbackEnabled()) && !macChoice) ||
    (macChoice && !macBridgeFallbackEnabled())
  ) {
    throw new ChatbotError("offline:model_setup");
  }
  const session = inferenceSession.getStore();
  if (
    !session?.available.includes(modelId) &&
    !session?.available.includes(COPILOT_HAIKU) &&
    !session?.available.includes(MAC_BRIDGE)
  ) {
    throw new ChatbotError("offline:model_setup");
  }
  // Non-production only (never in production): force Vertex to fail so the
  // cross-provider chain can be exercised for real.
  const forced = forcedPrimaryStatus(session.forcePrimaryStatus);
  return createRoutedModel(
    modelId as Parameters<typeof createRoutedModel>[0],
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
      throw new ChatbotError("offline:model_setup");
    },
    { vertexSearch: true }
  );
}
