import { AsyncLocalStorage } from "node:async_hooks";
import type { JournalEntry, ProfileFact } from "@/lib/memory/store";
import type { PremiumModelId } from "./catalog";
import type { UsageLedger } from "./ledger";
import type { Failure } from "./policy";

export type MemoryTurnDedupeState = {
  savedFact: ProfileFact | null;
  savedJournal: JournalEntry | null;
  inFlightSavePromise: Promise<ProfileFact> | null;
};

export type InferenceSession = {
  ledger: UsageLedger;
  available: PremiumModelId[];
  exposed: boolean;
  toolBoundary: boolean;
  fallbackUsed: boolean;
  activeModelId?: PremiumModelId;
  /**
   * Mac mini lane target (engine + allowlisted model) when the owner picked a
   * Mac model, or the default used when the bridge answers as a backup.
   */
  macBridgeTarget?: {
    engine: "claude" | "codex" | "agy";
    model?: string;
  };
  /**
   * Non-production test hook (preview self-test endpoint): force every Vertex
   * attempt to fail with this status. Ignored in production
   * (`lib/ai/routing/test-hooks.ts`).
   */
  forcePrimaryStatus?: number | null;
  memoryTurnState?: MemoryTurnDedupeState;
  onFallback?: (info: {
    fromModel: PremiumModelId;
    toModel: PremiumModelId;
    reason: Failure;
  }) => void;
};
export const inferenceSession = new AsyncLocalStorage<InferenceSession>();
