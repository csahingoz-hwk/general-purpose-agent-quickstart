import type { ModelMessage } from "ai";
import { budgetModelMessages } from "@/lib/ai/context/budget";

/** Appended to every tool result shortened to fit the request budget. */
export const TRIMMED_MARKER = "[…trimmed to fit context]";

/** First pass: keep a useful excerpt of each tool result. */
export const TRIM_EXCERPT_CHARS = 600;
/** Last pass: keep only a stub (status fields stay so failures still count). */
export const TRIM_STUB_CHARS = 160;

type ToolMessage = Extract<ModelMessage, { role: "tool" }>;
type ToolPart = ToolMessage["content"][number];
type ToolOutput = Extract<ToolPart, { type: "tool-result" }>["output"];

/** Scalar fields kept on trimmed JSON results so failure detection still works. */
const KEPT_JSON_FIELDS = [
  "status",
  "code",
  "error",
  "message",
  "searchUnavailable",
  "url",
  "title",
] as const;

const OPEN_FENCE = /<untrusted_content\b/gi;
const CLOSE_FENCE = /<\/untrusted_content>/gi;

/** Cut text to `maxChars`, keep untrusted-content fences closed, add the marker. */
export function trimText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  let excerpt = text.slice(0, maxChars);
  const opens = excerpt.match(OPEN_FENCE)?.length ?? 0;
  const closes = excerpt.match(CLOSE_FENCE)?.length ?? 0;
  if (opens > closes) {
    excerpt += "\n</untrusted_content>";
  }
  return `${excerpt}\n${TRIMMED_MARKER}`;
}

function stringify(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

/** Returns a shorter copy of one tool output, or the same object if already small. */
export function trimToolOutput(
  output: ToolOutput,
  maxChars: number
): ToolOutput {
  switch (output.type) {
    case "text":
    case "error-text": {
      const value = trimText(output.value, maxChars);
      return value === output.value ? output : { ...output, value };
    }
    case "error-json": {
      const raw = stringify(output.value);
      if (raw.length <= maxChars) {
        return output;
      }
      return { type: "error-text", value: trimText(raw, maxChars) };
    }
    case "json": {
      const raw = stringify(output.value);
      if (raw.length <= maxChars) {
        return output;
      }
      const value = output.value;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const kept: Record<string, string | number | boolean> = {};
        for (const key of KEPT_JSON_FIELDS) {
          const field = (value as Record<string, unknown>)[key];
          if (typeof field === "string") {
            kept[key] = field.slice(0, 200);
          } else if (typeof field === "number" || typeof field === "boolean") {
            kept[key] = field;
          }
        }
        return {
          type: "json",
          value: { ...kept, excerpt: trimText(raw, maxChars) },
        };
      }
      return { type: "text", value: trimText(raw, maxChars) };
    }
    case "content": {
      const text = output.value
        .map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
        .join("\n");
      return { type: "text", value: trimText(text, maxChars) };
    }
    default:
      return output;
  }
}

function trimToolMessage(message: ToolMessage, maxChars: number): ToolMessage {
  let changed = false;
  const content = message.content.map((part) => {
    if (part.type !== "tool-result") {
      return part;
    }
    const output = trimToolOutput(part.output, maxChars);
    if (output === part.output) {
      return part;
    }
    changed = true;
    return { ...part, output };
  });
  return changed ? { ...message, content } : message;
}

/** Indices of tool messages, oldest first, and where the latest step starts. */
function toolMessageLayout(messages: readonly ModelMessage[]) {
  let latestStepStart = messages.length;
  while (
    latestStepStart > 0 &&
    messages[latestStepStart - 1]?.role === "tool"
  ) {
    latestStepStart -= 1;
  }
  const toolIndices: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === "tool") {
      toolIndices.push(index);
    }
  });
  return {
    older: toolIndices.filter((i) => i < latestStepStart),
    latest: toolIndices.filter((i) => i >= latestStepStart),
  };
}

/**
 * Shrinks tool results until `fits` says the messages fit: older tool
 * results first (oldest first, one message at a time), then the latest
 * step's results, then every result down to a short stub. Pure: the input
 * array and its messages are never mutated.
 */
export function trimToolResultsToFit(
  messages: readonly ModelMessage[],
  fits: (candidate: ModelMessage[]) => boolean
): { messages: ModelMessage[]; trimmedCount: number; fits: boolean } {
  const working = [...messages];
  let trimmedCount = 0;
  if (fits(working)) {
    return { messages: working, trimmedCount, fits: true };
  }
  const { older, latest } = toolMessageLayout(working);
  const passes: Array<{ indices: number[]; maxChars: number }> = [
    { indices: older, maxChars: TRIM_EXCERPT_CHARS },
    { indices: latest, maxChars: TRIM_EXCERPT_CHARS },
    { indices: [...older, ...latest], maxChars: TRIM_STUB_CHARS },
  ];
  for (const pass of passes) {
    for (const index of pass.indices) {
      const message = working[index] as ToolMessage;
      const next = trimToolMessage(message, pass.maxChars);
      if (next === message) {
        continue;
      }
      working[index] = next;
      trimmedCount += 1;
      if (fits(working)) {
        return { messages: working, trimmedCount, fits: true };
      }
    }
  }
  return { messages: working, trimmedCount, fits: false };
}

/** Thrown only when even fully trimmed tool results cannot fit the request. */
export class ContextBudgetError extends Error {
  readonly code = "context" as const;
  constructor() {
    // `chat_context_budget` keeps the existing "context" reply-error mapping.
    super(
      "chat_context_budget: this conversation is too long to answer, even after shortening earlier tool results. Start a new chat or ask a smaller question."
    );
    this.name = "ContextBudgetError";
  }
}

/**
 * `budgetModelMessages`, but when the request is still too large, shrink
 * tool results (see `trimToolResultsToFit`) and budget again instead of
 * failing. Throws `ContextBudgetError` only if nothing more can be trimmed.
 */
export function budgetWithToolTrimming(
  args: Parameters<typeof budgetModelMessages>[0]
): ReturnType<typeof budgetModelMessages> & { trimmedToolResults: number } {
  const first = budgetModelMessages(args);
  if (!first.tooLarge) {
    return { ...first, trimmedToolResults: 0 };
  }
  let last = first;
  const trimmed = trimToolResultsToFit(args.messages, (candidate) => {
    last = budgetModelMessages({ ...args, messages: candidate });
    return !last.tooLarge;
  });
  if (!trimmed.fits) {
    throw new ContextBudgetError();
  }
  return { ...last, trimmedToolResults: trimmed.trimmedCount };
}
