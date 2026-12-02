import type { InferUIMessageChunk } from "ai";
import type { ChatMessage } from "../types";
import type { UiLocale } from "../ui-copy";
import {
  classifyReplyError,
  describeReplyError,
  formatReplyError,
  newReplyErrorRef,
  parseReplyErrorRef,
  type ReplyErrorInfo,
  resolveErrorLocale,
} from "./context/errors";
import { approvalOnlyLine, partialToolSummary } from "./turn-notes";

export function interruptedReply(message: ChatMessage | undefined) {
  return message?.parts.find((part) => part.type === "data-reply-status")?.data;
}

export function isEmptyAssistantTurnStub(
  message: ChatMessage | undefined
): boolean {
  if (message?.role !== "assistant") {
    return false;
  }
  const hasMeaningfulPart = message.parts.some(
    (part) =>
      (part.type === "text" && part.text.trim().length > 0) ||
      part.type.startsWith("tool-") ||
      part.type === "data-reply-status"
  );
  return !hasMeaningfulPart;
}

export function canRetryReply(messages: ChatMessage[]) {
  const last = messages.at(-1);
  return (
    last?.role === "user" ||
    isEmptyAssistantTurnStub(last) ||
    (last?.role === "assistant" && interruptedReply(last)?.retryable === true)
  );
}

/** Reuse canonical saved input; a client cannot rewrite a persisted retry. */
export function prepareRetry(messages: ChatMessage[], targetId: string) {
  const last = messages.at(-1);
  const removable =
    (last?.role === "assistant" &&
      interruptedReply(last)?.retryable === true) ||
    isEmptyAssistantTurnStub(last)
      ? last
      : undefined;
  const history = removable ? messages.slice(0, -1) : messages;
  if (history.at(-1)?.role !== "user" || history.at(-1)?.id !== targetId) {
    throw new Error("invalid_retry_target");
  }
  return { messages: history, replaceId: removable?.id };
}

export type EditedDraftApproval = {
  approvalId: string;
  recipient: string;
  subject?: string;
  body: string;
};

/**
 * Only a persisted pending approval may be changed; submitted message inputs
 * are never trusted directly. Explicit owner inline draft edits (validated via
 * editedDraftApprovalSchema) may update only the matching email/message draft tool.
 */
export function applyApprovalResponses(
  saved: ChatMessage[],
  submitted: ChatMessage[],
  editedDraft?: EditedDraftApproval
) {
  let count = 0;
  let sawExpiredTarget = false;
  const messages = saved.map((message) => ({
    ...message,
    parts: message.parts.map((part) => {
      if ("state" in part && part.state === "output-denied") {
        const attemptedOnDenied = submitted
          .find((m) => m.id === message.id)
          ?.parts.find(
            (p) =>
              "toolCallId" in p &&
              "toolCallId" in part &&
              p.toolCallId === part.toolCallId &&
              "state" in p &&
              p.state === "approval-responded"
          );
        if (attemptedOnDenied) {
          sawExpiredTarget = true;
        }
        return part;
      }
      if (!("state" in part) || part.state !== "approval-requested") {
        return part;
      }
      const update = submitted
        .find((m) => m.id === message.id)
        ?.parts.find(
          (p) =>
            "toolCallId" in p &&
            p.toolCallId === part.toolCallId &&
            "state" in p &&
            p.state === "approval-responded"
        );
      if (
        !update ||
        !("approval" in update) ||
        update.approval?.id !== part.approval.id ||
        typeof update.approval.approved !== "boolean"
      ) {
        return part;
      }
      count++;
      const partType = String(part.type);
      const dynamicToolName = "toolName" in part ? String(part.toolName) : "";
      const canApplyDraftEdit =
        Boolean(editedDraft) &&
        update.approval.approved === true &&
        editedDraft?.approvalId === part.approval.id &&
        (partType === "tool-gmailCreateDraft" ||
          partType === "tool-draftOutboundMessage" ||
          dynamicToolName === "gmailCreateDraft" ||
          dynamicToolName === "draftOutboundMessage");
      const baseInput =
        "input" in part && typeof part.input === "object" && part.input !== null
          ? (part.input as Record<string, unknown>)
          : {};
      const nextInput =
        canApplyDraftEdit && editedDraft
          ? {
              ...baseInput,
              recipient: editedDraft.recipient.trim(),
              ...(editedDraft.subject !== undefined
                ? { subject: editedDraft.subject.trim() }
                : {}),
              body: editedDraft.body,
            }
          : "input" in part
            ? part.input
            : undefined;
      return {
        ...part,
        ...(nextInput !== undefined ? { input: nextInput } : {}),
        state: "approval-responded" as const,
        approval: { id: part.approval.id, approved: update.approval.approved },
      };
    }),
  }));
  if (!count) {
    if (sawExpiredTarget) {
      throw new Error("approval_expired");
    }
    throw new Error("invalid_approval_response");
  }
  return messages as ChatMessage[];
}

/**
 * Item 7: When the user sends a new message while one or more tool approvals
 * are still waiting (`state === "approval-requested"`), expire those pending
 * approvals immediately (`state: "output-denied"`, `reason: "expired_by_new_message"`).
 */
export function expirePendingApprovalsOnNewUserTurn(
  savedMessages: ChatMessage[]
): {
  messages: ChatMessage[];
  expiredMessages: ChatMessage[];
} {
  const expiredMessages: ChatMessage[] = [];
  const messages = savedMessages.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }
    let changed = false;
    const nextParts = message.parts.map((part) => {
      if (
        part.type.startsWith("tool-") &&
        "state" in part &&
        part.state === "approval-requested"
      ) {
        changed = true;
        const existingApprovalId =
          "approval" in part &&
          part.approval &&
          typeof part.approval === "object" &&
          "id" in part.approval
            ? String((part.approval as { id: unknown }).id)
            : "expired";
        return {
          ...part,
          state: "output-denied" as const,
          approval: {
            id: existingApprovalId,
            approved: false,
            reason: "expired_by_new_message",
          },
        } as unknown as ChatMessage["parts"][number];
      }
      return part;
    });
    if (!changed) {
      return message;
    }
    const updatedMessage: ChatMessage = { ...message, parts: nextParts };
    expiredMessages.push(updatedMessage);
    return updatedMessage;
  });

  return { messages, expiredMessages };
}

/**
 * Item 6: After a server restart/redeploy (when no live turn holds the chat lock),
 * mark any mid-flight tool call (`input-streaming`, `input-available`, or
 * `approval-responded` without an output) as interrupted so side-effecting
 * actions (emails, drafts, commands) are NEVER replayed twice.
 */
export function markMidFlightToolsInterrupted(savedMessages: ChatMessage[]): {
  messages: ChatMessage[];
  interruptedMessages: ChatMessage[];
} {
  const interruptedMessages: ChatMessage[] = [];
  const messages = savedMessages.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }
    let hadMidFlight = false;
    let hadSideEffectMidFlight = false;
    const nextParts = message.parts.map((part) => {
      if (!part.type.startsWith("tool-") || !("state" in part)) {
        return part;
      }
      const isMidFlight =
        part.state === "input-streaming" ||
        part.state === "input-available" ||
        part.state === "approval-responded";
      if (!isMidFlight) {
        return part;
      }
      hadMidFlight = true;
      if (!SAFE_RETRY_READ_ONLY_TOOL_TYPES.has(String(part.type))) {
        hadSideEffectMidFlight = true;
      }
      return {
        ...part,
        state: "output-error" as const,
        errorText:
          "Interrupted during server restart — mid-flight action was NOT replayed so nothing is sent twice.",
      } as unknown as ChatMessage["parts"][number];
    });

    if (!hadMidFlight) {
      return message;
    }

    const filteredParts = nextParts.filter(
      (p) => p.type !== "data-reply-status" && p.type !== "data-turn-status"
    );
    const updatedMessage: ChatMessage = {
      ...message,
      parts: [
        ...filteredParts,
        {
          type: "data-reply-status",
          data: {
            status: "interrupted",
            retryable:
              !hadSideEffectMidFlight &&
              !hasNonRetryableToolExecution({
                ...message,
                parts: filteredParts,
              }),
          },
        },
      ],
    };
    interruptedMessages.push(updatedMessage);
    return updatedMessage;
  });

  return { messages, interruptedMessages };
}

export type SafeUIStreamOptions = {
  /** UI locale sent by the client; wins over the message language (D15). */
  locale?: UiLocale | null;
  /** Original error object for a stream error text (keeps codes like `vertex_timeout_idle`). */
  errorFor?: (errorText: string) => unknown;
  /** True when the turn deadline (not the user) aborted the stream. */
  deadlineReached?: () => boolean;
  /** Called once per named error so the server can log `{ code, ref }`. */
  onNamedError?: (info: ReplyErrorInfo) => void;
};

/**
 * Sanitize tool failures too, emit at most one fatal `error` chunk per turn, and
 * emit a terminal `data-turn-status` (`done`) so the client clears `"Replying…"`
 * immediately on finish or error.
 *
 * Phase 1: every fatal error becomes a named error. A `data-reply-error` part
 * (code, reference id, whether partial text was kept) is written before the
 * `error` chunk, so it is persisted with the message and drives Retry/Continue.
 * A deadline abort and an empty or length-truncated finish also become named
 * errors instead of a silent stop.
 */
export function safeUIStream(userText: string, opts: SafeUIStreamOptions = {}) {
  let fatalErrorEmitted = false;
  let sawTurnStatus = false;
  let latestModel = "";
  let doneEmitted = false;
  let sawText = false;
  let sawOtherContent = false;
  const toolNames = new Map<string, string>();
  const toolInputs = new Map<string, unknown>();
  const approvalCalls: { toolName: string; input: unknown }[] = [];
  const toolOutputs: { toolName: string; output: unknown }[] = [];
  const locale = resolveErrorLocale(opts.locale, userText);
  let noteSeq = 0;

  /** A deterministic server-written text part (localized, never model text). */
  const emitServerText = (
    controller: TransformStreamDefaultController<
      InferUIMessageChunk<ChatMessage>
    >,
    text: string
  ) => {
    noteSeq += 1;
    const id = `server-note-${noteSeq}`;
    controller.enqueue({ type: "text-start", id });
    controller.enqueue({ type: "text-delta", id, delta: text });
    controller.enqueue({ type: "text-end", id });
    sawText = true;
  };

  const emitNamed = (
    controller: TransformStreamDefaultController<
      InferUIMessageChunk<ChatMessage>
    >,
    source: unknown,
    existingRef?: string | null
  ) => {
    fatalErrorEmitted = true;
    // Tools finished but no text came before the failure: keep a summary of
    // the finished steps instead of an empty reply.
    if (!sawText) {
      const summary = partialToolSummary(toolOutputs, locale);
      if (summary) {
        emitServerText(controller, summary);
      }
    }
    const info = describeReplyError(source, {
      partialKept: sawText,
      ref: existingRef ?? undefined,
    });
    opts.onNamedError?.(info);
    controller.enqueue({ type: "data-reply-error", data: info });
    controller.enqueue({
      type: "error",
      errorText: formatReplyError(info, locale),
    });
    if (sawTurnStatus && !doneEmitted) {
      doneEmitted = true;
      controller.enqueue({
        type: "data-turn-status",
        data: { phase: "done", model: latestModel },
      });
    }
  };

  return new TransformStream<
    InferUIMessageChunk<ChatMessage>,
    InferUIMessageChunk<ChatMessage>
  >({
    transform(chunk, controller) {
      if (chunk.type === "data-turn-status") {
        sawTurnStatus = true;
        if (
          chunk.data &&
          typeof chunk.data === "object" &&
          "model" in chunk.data &&
          typeof chunk.data.model === "string"
        ) {
          latestModel = chunk.data.model;
        }
        if (
          chunk.data &&
          typeof chunk.data === "object" &&
          "phase" in chunk.data &&
          chunk.data.phase === "done"
        ) {
          doneEmitted = true;
        }
      }
      if (chunk.type === "text-delta" && chunk.delta.trim()) {
        sawText = true;
      } else if (
        chunk.type.startsWith("tool-") ||
        chunk.type === "source-url" ||
        chunk.type === "source-document" ||
        chunk.type === "file" ||
        (chunk.type.startsWith("data-") &&
          chunk.type !== "data-turn-status" &&
          chunk.type !== "data-model-used")
      ) {
        sawOtherContent = true;
      }
      if (
        (chunk.type === "tool-input-start" ||
          chunk.type === "tool-input-available") &&
        typeof chunk.toolName === "string"
      ) {
        toolNames.set(chunk.toolCallId, chunk.toolName);
        if (chunk.type === "tool-input-available") {
          toolInputs.set(chunk.toolCallId, chunk.input);
        }
      }
      if (chunk.type === "tool-approval-request") {
        const name = toolNames.get(chunk.toolCallId);
        if (name) {
          approvalCalls.push({
            toolName: name,
            input: toolInputs.get(chunk.toolCallId),
          });
        }
      }
      if (chunk.type === "tool-output-available") {
        const name = toolNames.get(chunk.toolCallId);
        if (name && !chunk.preliminary) {
          toolOutputs.push({ toolName: name, output: chunk.output });
        }
      }
      if (chunk.type === "error") {
        if (fatalErrorEmitted) {
          return;
        }
        const source = opts.deadlineReached?.()
          ? turnDeadlineError()
          : (opts.errorFor?.(chunk.errorText) ?? chunk.errorText);
        emitNamed(controller, source, parseReplyErrorRef(chunk.errorText));
        return;
      }
      if (chunk.type === "abort" && opts.deadlineReached?.()) {
        if (!fatalErrorEmitted) {
          emitNamed(controller, turnDeadlineError());
        }
        return;
      }
      if (chunk.type === "finish" && !fatalErrorEmitted) {
        // The turn ends on an approval card with no text: say in the user's
        // language what will happen and where to approve it.
        if (!sawText && approvalCalls.length > 0) {
          emitServerText(controller, approvalOnlyLine(approvalCalls, locale));
        }
        if (chunk.finishReason === "length") {
          emitNamed(controller, new Error("reply_truncated"));
        } else if (
          chunk.finishReason === "stop" &&
          !sawText &&
          !sawOtherContent
        ) {
          emitNamed(controller, new Error("empty_reply"));
        }
        controller.enqueue(chunk);
        return;
      }
      if (chunk.type === "tool-output-error") {
        const classified = classifyReplyError(chunk.errorText);
        const toolName = toolNames.get(chunk.toolCallId);
        const info: ReplyErrorInfo = {
          code:
            classified.code === "unknown" ||
            classified.code === "provider_unavailable"
              ? "tool_failed"
              : classified.code,
          ref: parseReplyErrorRef(chunk.errorText) ?? newReplyErrorRef(),
          partialKept: sawText,
          ...(toolName ? { toolName } : {}),
        };
        opts.onNamedError?.(info);
        controller.enqueue({
          ...chunk,
          errorText: formatReplyError(info, locale),
        });
        return;
      }
      controller.enqueue(chunk);
    },
    flush(controller) {
      if (sawTurnStatus && !doneEmitted) {
        doneEmitted = true;
        controller.enqueue({
          type: "data-turn-status",
          data: { phase: "done", model: latestModel },
        });
      }
    },
  });
}

/** Marker error for an abort caused by the route's turn deadline. */
export function turnDeadlineError(): Error {
  return Object.assign(new Error("turn_deadline"), {
    name: "TurnDeadlineError",
    code: "turn_deadline",
  });
}

const SAFE_RETRY_READ_ONLY_TOOL_TYPES = new Set<string>([
  "tool-webSearch",
  "tool-gmailReadMessages",
  "tool-calendarReadEvents",
  "tool-driveReadFiles",
  "tool-githubReadPullRequests",
  "tool-recallMemories",
  "tool-listMySchedules",
  "tool-getWeather",
  "tool-getCurrentTime",
  "tool-getFixtures",
]);

/**
 * True only when an assistant message executed a tool that could repeat a write
 * or stateful action on retry. Read-only lookups and unexecuted/pending-approval
 * tool calls remain safely retryable if the stream breaks mid-way.
 */
export function hasNonRetryableToolExecution(
  message: ChatMessage | undefined
): boolean {
  if (!message) {
    return false;
  }
  return message.parts.some((part) => {
    if (!part.type.startsWith("tool-")) {
      return false;
    }
    if (SAFE_RETRY_READ_ONLY_TOOL_TYPES.has(part.type as string)) {
      return false;
    }
    if (
      "state" in part &&
      (part.state === "input-streaming" ||
        part.state === "input-available" ||
        part.state === "approval-requested")
    ) {
      return false;
    }
    return true;
  });
}

export function replyForStorage(
  message: ChatMessage,
  completed: boolean
): ChatMessage | null {
  const meaningful = message.parts.some(
    (part) =>
      (part.type === "text" && part.text.trim()) ||
      part.type.startsWith("tool-")
  );
  if (!meaningful) {
    return null;
  }
  // Retrying a side-effecting tool could repeat a write. Preserve and explain it.
  const hadSideEffectTool = hasNonRetryableToolExecution(message);
  return {
    ...message,
    parts: [
      ...message.parts.filter(
        (p) => p.type !== "data-reply-status" && p.type !== "data-turn-status"
      ),
      {
        type: "data-reply-status",
        data: {
          status: completed ? "complete" : "interrupted",
          retryable: !completed && !hadSideEffectTool,
        },
      },
    ],
  };
}

const VISUAL_STUDIO_TOOL_TYPES = new Set<string>([
  "tool-buildHtmlPageOrDashboard",
  "tool-createExcalidrawDiagram",
  "tool-generateInfographic",
]);

const CLOUD_FILE_FETCH_TOOL_TYPES = new Set<string>([
  "tool-cloudExportFileToChat",
  "tool-cloudReadFile",
]);

function extractToolPartName(part: Record<string, unknown>): string {
  if (typeof part.toolName === "string" && part.toolName.trim()) {
    return `tool-${part.toolName.trim()}`;
  }
  return typeof part.type === "string" ? part.type : "";
}

function extractBasenameLower(rawPath: unknown): string {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return "";
  }
  return rawPath.trim().split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";
}

/**
 * Defense-in-depth UI filter: when an in-app Visual Studio tool
 * (`buildHtmlPageOrDashboard`, `createExcalidrawDiagram`, `generateInfographic`)
 * already succeeded on the same assistant turn, suppress any redundant
 * `cloudExportFileToChat` / `cloudReadFile` ENOENT error sub-card caused by the
 * model trying to stat/export a `/workspace/*.html` path that lives in-app.
 * Standalone Cloud Computer errors on non-visual turns are never suppressed.
 */
export function isRedundantVisualCloudErrorPart(
  parts: readonly unknown[],
  candidatePart: unknown
): boolean {
  if (!candidatePart || typeof candidatePart !== "object") {
    return false;
  }
  const cand = candidatePart as Record<string, unknown>;
  const candToolType = extractToolPartName(cand);
  if (!CLOUD_FILE_FETCH_TOOL_TYPES.has(candToolType)) {
    return false;
  }

  const candState = typeof cand.state === "string" ? cand.state : "";
  const candOutput =
    cand.output && typeof cand.output === "object"
      ? (cand.output as Record<string, unknown>)
      : null;
  const candErrorText =
    typeof cand.errorText === "string" ? cand.errorText : "";
  const candMessage =
    candOutput && typeof candOutput.message === "string"
      ? candOutput.message
      : candOutput && typeof candOutput.error === "string"
        ? candOutput.error
        : "";
  const combinedError = `${candErrorText} ${candMessage}`.trim();

  const isErrorPart =
    candState === "output-error" ||
    candErrorText.length > 0 ||
    candOutput?.status === "error" ||
    Boolean(candOutput && "error" in candOutput);
  if (!isErrorPart) {
    return false;
  }

  const succeededVisualFilenames = new Set<string>();
  let hasSucceededVisualTool = false;
  for (const raw of parts) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const p = raw as Record<string, unknown>;
    if (!VISUAL_STUDIO_TOOL_TYPES.has(extractToolPartName(p))) {
      continue;
    }
    const out =
      p.output && typeof p.output === "object"
        ? (p.output as Record<string, unknown>)
        : null;
    if (p.state === "output-available" && out?.status === "ok") {
      hasSucceededVisualTool = true;
      const fn = extractBasenameLower(out.filename);
      if (fn) {
        succeededVisualFilenames.add(fn);
      }
    }
  }

  if (!hasSucceededVisualTool) {
    return false;
  }

  if (/ENOENT|no such file or directory/i.test(combinedError)) {
    return true;
  }

  const candInput =
    cand.input && typeof cand.input === "object"
      ? (cand.input as Record<string, unknown>)
      : null;
  const candFile =
    extractBasenameLower(candOutput?.path) ||
    extractBasenameLower(candInput?.path);

  return Boolean(candFile && succeededVisualFilenames.has(candFile));
}
