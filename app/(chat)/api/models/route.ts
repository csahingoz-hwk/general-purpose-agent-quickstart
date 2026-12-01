import { auth } from "@/app/(auth)/auth";
import {
  computeModelAvailability,
  isMacModelBridgeOnline,
} from "@/lib/ai/catalog/availability";
import { getModelAvailability } from "@/lib/ai/model-runtime";
import { getCapabilities } from "@/lib/ai/models";
import { copilotFallbackEnabled } from "@/lib/ai/routing/catalog";
import { isOwnerSession } from "@/lib/auth/require-owner";

/**
 * Every catalogue entry with `available`, `reason` and `connectHref`
 * (Phase 3, A3.3). `models` / `defaultModelId` keep the older shape (the
 * runnable cloud models) for callers that only need what can answer now.
 */
export async function GET() {
  if (!isOwnerSession(await auth())) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const availability = await getModelAvailability();
  const allCapabilities = await getCapabilities();
  const capabilities = Object.fromEntries(
    availability.models.map((model) => [model.id, allCapabilities[model.id]])
  );
  const entries = computeModelAvailability({
    vertexReady: availability.status === "ready",
    copilotReady: copilotFallbackEnabled(),
    macBridgeOnline: isMacModelBridgeOnline(),
  });
  return Response.json(
    {
      ...availability,
      capabilities,
      entries,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
