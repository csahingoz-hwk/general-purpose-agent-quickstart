import {
  extractFailedToolsFromModelMessages,
  type TurnToolFailure,
} from "@/lib/ai/capability-manifest";

/**
 * Agent-loop guards shared by chat (`prepareStep`) and background tasks:
 * a hard step cap whose last step is text-only, and a tool-failure circuit
 * breaker. Pure functions; no I/O.
 */

/** Hard cap on model steps per chat turn / background task run. */
export const MAX_AGENT_STEPS = 8;
/** A tool that failed this many times is switched off for the rest of the turn. */
export const MAX_FAILURES_PER_TOOL = 2;
/** At this many failed tool calls the next step is text-only. */
export const MAX_FAILED_TOOL_CALLS = 3;

/**
 * Failure codes no retry can fix (the owner must act first, e.g. reconnect
 * Google): the tool is switched off after its first failure.
 */
export const NON_RETRYABLE_FAILURE_CODES: ReadonlySet<string> = new Set([
  "reconnect_required",
  "google_reconnect_required",
  "oauth_refresh_failed",
  "setup_required",
  "connector_secret_missing",
  "vault_not_configured",
  "blocked_data_boundary",
]);

export type ToolFailureTally = {
  /** Failed calls per tool name (each failed call counts, no de-duplication). */
  perTool: Map<string, number>;
  total: number;
  /** Tools whose failure cannot be fixed by retrying on this turn. */
  nonRetryable: Set<string>;
  /** One entry per failing tool (latest reason), for the honesty block. */
  failures: TurnToolFailure[];
};

/**
 * Counts every failed tool call since the latest user message. Uses
 * `extractFailedToolsFromModelMessages` per tool-result part so two
 * identical failures count twice.
 */
export function tallyToolFailures(
  messages: readonly unknown[]
): ToolFailureTally {
  let start = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if ((messages[i] as { role?: string } | undefined)?.role === "user") {
      start = i + 1;
      break;
    }
  }
  const perTool = new Map<string, number>();
  const nonRetryable = new Set<string>();
  const latestByTool = new Map<string, TurnToolFailure>();
  let total = 0;
  for (let i = start; i < messages.length; i += 1) {
    const message = messages[i] as
      | { role?: string; content?: readonly unknown[] }
      | undefined;
    if (message?.role !== "tool" || !Array.isArray(message.content)) {
      continue;
    }
    for (const part of message.content) {
      const [hit] = extractFailedToolsFromModelMessages([
        { role: "tool", content: [part] },
      ]);
      if (!hit) {
        continue;
      }
      total += 1;
      perTool.set(hit.toolName, (perTool.get(hit.toolName) ?? 0) + 1);
      latestByTool.set(hit.toolName, hit);
      const output = (part as { output?: { value?: unknown } }).output;
      const flaggedNonRetryable =
        output?.value &&
        typeof output.value === "object" &&
        (output.value as { retryable?: unknown }).retryable === false;
      if (
        flaggedNonRetryable ||
        (hit.code && NON_RETRYABLE_FAILURE_CODES.has(hit.code))
      ) {
        nonRetryable.add(hit.toolName);
      }
    }
  }
  return {
    perTool,
    total,
    nonRetryable,
    failures: [...latestByTool.values()],
  };
}

export type StepPlan<T extends string> = {
  /** Tools available on this step (subset of the base list). */
  activeTools: T[];
  /** True: no tools at all on this step (toolChoice "none"). */
  textOnly: boolean;
  reason: "step_cap" | "failures" | null;
  /** Tools switched off by the circuit breaker. */
  disabledTools: T[];
  failures: TurnToolFailure[];
  /** Extra system note for this step ("" when nothing to add). */
  note: string;
};

/**
 * Decides tools for the next step: drops tools that failed
 * `MAX_FAILURES_PER_TOOL` times (or once, when not retryable), and makes the
 * step text-only once `MAX_FAILED_TOOL_CALLS` failed or this is the last
 * allowed step, so the user always gets an answer instead of a silent stop.
 */
export function planAgentStep<T extends string>(opts: {
  messages: readonly unknown[];
  stepNumber: number;
  maxSteps: number;
  activeTools: readonly T[];
}): StepPlan<T> {
  const tally =
    opts.stepNumber > 0
      ? tallyToolFailures(opts.messages)
      : {
          perTool: new Map<string, number>(),
          total: 0,
          nonRetryable: new Set<string>(),
          failures: [],
        };
  const disabledTools = opts.activeTools.filter(
    (name) =>
      (tally.perTool.get(name) ?? 0) >= MAX_FAILURES_PER_TOOL ||
      tally.nonRetryable.has(name)
  );
  const failedNames = tally.failures.map(
    (f) => `${f.toolName} (${f.reason.replace(/\s+/g, " ").slice(0, 160)})`
  );
  const tooManyFailures = tally.total >= MAX_FAILED_TOOL_CALLS;
  const lastStep = opts.maxSteps > 1 && opts.stepNumber >= opts.maxSteps - 1;
  if (opts.activeTools.length > 0 && (tooManyFailures || lastStep)) {
    const note = tooManyFailures
      ? [
          "### Tools Stopped For This Turn",
          `${tally.total} tool calls failed on this turn, so tools are switched off now.`,
          "Answer the user plainly, in their language, with what you already have.",
          `Name what failed and why: ${failedNames.join("; ")}.`,
          "Do not promise to retry and do not invent results for the failed tools.",
        ].join("\n")
      : [
          "### Final Step",
          "This is the last step of this turn and tools are switched off.",
          "Give your final answer now from what you already have. If something is unfinished, say briefly what and why.",
          ...(failedNames.length > 0
            ? [`Name what failed and why: ${failedNames.join("; ")}.`]
            : []),
        ].join("\n");
    return {
      activeTools: [],
      textOnly: true,
      reason: tooManyFailures ? "failures" : "step_cap",
      disabledTools: [...opts.activeTools],
      failures: tally.failures,
      note,
    };
  }
  const note =
    disabledTools.length > 0
      ? [
          "### Tools Switched Off For This Turn",
          `These tools failed and are no longer available on this turn: ${disabledTools.join(", ")}. Do not try to call them again; use what you have or another available tool, and tell the user plainly what failed.`,
        ].join("\n")
      : "";
  return {
    activeTools: opts.activeTools.filter((n) => !disabledTools.includes(n)),
    textOnly: false,
    reason: null,
    disabledTools,
    failures: tally.failures,
    note,
  };
}
