import type { BridgeHealth } from "@/lib/mac-bridge/http-bridge";

/**
 * Setup status for the Phase 5 backup chain (names and booleans only, never
 * values). Pure so it can be unit-tested without env or network.
 */
export type RoutingFallbackStatus = {
  chain: readonly string[];
  copilot: {
    ready: boolean;
    /** Env var NAMES that are missing (never their values). */
    missing: string[];
  };
  macBridge: {
    configured: boolean;
    online: boolean;
    state: "not_configured" | "online" | "offline";
    missing: string[];
    engines: Partial<
      Record<
        "claude" | "codex" | "agy",
        { installed: boolean; version: string | null }
      >
    >;
    freeMemMb: number | null;
  };
};

export function buildRoutingFallbackStatus(input: {
  hasEnv: (name: string) => boolean;
  cloudComputerReady: boolean;
  macBridgeConfigured: boolean;
  macHealth: BridgeHealth | null;
}): RoutingFallbackStatus {
  const copilotMissing = [
    ...(input.hasEnv("COPILOT_GITHUB_TOKEN") || input.hasEnv("GH_TOKEN")
      ? []
      : ["COPILOT_GITHUB_TOKEN"]),
    // Copilot runs on the Cloud VM relay, so it also needs the relay settings.
    ...(input.cloudComputerReady
      ? []
      : ["CLOUD_COMPUTER_RELAY_URL", "CLOUD_COMPUTER_HMAC_SECRET"].filter(
          (name) => !input.hasEnv(name)
        )),
  ];
  const macMissing = input.macBridgeConfigured
    ? []
    : ["MAC_BRIDGE_URL", "MAC_BRIDGE_SECRET", "APP_OWNER_EMAIL"].filter(
        (name) => !input.hasEnv(name)
      );
  const online = Boolean(input.macBridgeConfigured && input.macHealth?.online);
  return {
    chain: [
      "gemini-4 (Vertex, global)",
      "claude-haiku-5.5 (Copilot, Cloud VM)",
      "mac-bridge (Mac mini CLIs)",
      "named error",
    ],
    copilot: {
      ready: copilotMissing.length === 0 && input.cloudComputerReady,
      missing: copilotMissing,
    },
    macBridge: {
      configured: input.macBridgeConfigured,
      online,
      state: input.macBridgeConfigured
        ? online
          ? "online"
          : "offline"
        : "not_configured",
      missing: macMissing,
      engines: online ? (input.macHealth?.engines ?? {}) : {},
      freeMemMb: online ? (input.macHealth?.freeMemMb ?? null) : null,
    },
  };
}
