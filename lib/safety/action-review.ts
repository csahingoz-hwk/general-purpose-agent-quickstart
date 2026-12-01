import { classifyAction, isHardFloorClass } from "./action-classes";
import { AUTO_ALLOW_MAX_SCORE, deterministicScore } from "./auto-review";
import { computeActionDigest } from "./digest";
import { detectPromptInjection } from "./untrusted-content";

export { computeActionDigest } from "./digest";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export type ActionReviewResult = {
  toolName: string;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  digest: string;
  reasons: string[];
};

/**
 * Synchronous risk view for tool cards and task creation. It is NOT a second
 * decision path: it uses the pipeline's own classification
 * (lib/safety/action-classes.ts) and deterministic score
 * (lib/safety/auto-review.ts), so it can never say "no approval needed" for
 * an action the pipeline (lib/safety/pipeline.ts) would ask about. The final
 * ALLOW / ASK / BLOCK for a tool call is always `decideAction`.
 */
export function reviewActionRisk({
  toolName,
  input,
  hasUntrustedContext = false,
}: {
  toolName: string;
  input: unknown;
  hasUntrustedContext?: boolean;
}): ActionReviewResult {
  const digest = computeActionDigest(toolName, input);
  const action = classifyAction({ toolName, input });
  let serialized = "";
  try {
    serialized = JSON.stringify(input ?? {});
  } catch {
    serialized = "";
  }
  const injection = detectPromptInjection(serialized);
  const tainted = hasUntrustedContext || injection.suspicious;
  const taintReasons = [
    ...(hasUntrustedContext
      ? ["Untrusted external content is present in this turn."]
      : []),
    ...(injection.suspicious
      ? [
          `Suspicious payload pattern detected (${injection.signals.join(", ")}).`,
        ]
      : []),
  ];

  if (action.blockedReason) {
    return {
      toolName,
      riskLevel: "critical",
      requiresApproval: true,
      digest,
      reasons: [action.blockedReason],
    };
  }

  if (action.actionClass === "read") {
    return {
      toolName,
      riskLevel: "low",
      requiresApproval: false,
      digest,
      reasons: ["Read-only lookup without external side effects."],
    };
  }

  if (isHardFloorClass(action.actionClass)) {
    return {
      toolName,
      // Tainted drafts/schedules (outbound-shaped) are critical; a tainted
      // private change is high. Both need approval.
      riskLevel: tainted && action.defaultAsk ? "critical" : "high",
      requiresApproval: true,
      digest,
      reasons: [
        "External or outbound action requires explicit owner review before execution.",
        ...action.reasons,
        ...taintReasons,
      ],
    };
  }

  const { score, reasons } = deterministicScore({
    action,
    input,
    ownerMessages: [],
    toolDefaultAsk: action.defaultAsk ?? true,
  });
  const quiet = score <= AUTO_ALLOW_MAX_SCORE && !tainted;
  if (quiet) {
    return {
      toolName,
      riskLevel: "medium",
      requiresApproval: false,
      digest,
      reasons: ["Updates owner-private workspace state.", ...reasons],
    };
  }
  return {
    toolName,
    // Tainted drafts/schedules (outbound-shaped) are critical; a tainted
    // private change is high. Both need approval.
    riskLevel: tainted && action.defaultAsk ? "critical" : "high",
    requiresApproval: true,
    digest,
    reasons: [
      action.actionClass === "write" && action.defaultAsk
        ? "Changes recurring schedule, drafts or background task configuration."
        : "External or outbound action requires explicit owner review before execution.",
      ...reasons,
      ...taintReasons,
    ],
  };
}
