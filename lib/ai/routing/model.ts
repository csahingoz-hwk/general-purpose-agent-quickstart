import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { z } from "zod";
import {
  COPILOT_HAIKU,
  HYDROGEN,
  isCopilotFallbackModel,
  isCrossProviderLane,
  isMacBridgeModel,
  isVertexModel,
  MAC_BRIDGE,
  NEON,
  type PremiumModelId,
  premiumModels,
  WEB_SEARCH_MAX_CALLS,
  WEB_SEARCH_TOOL_ID,
} from "./catalog";
import { inputTokenBound } from "./cost";
import {
  type Failure,
  failureKind,
  ModelFailure,
  mayFallbackBetweenVertexModels,
  mayFallbackCrossProvider,
  mayFallbackToSiblingVertex,
  mayRetryVertexSameModel,
  type SafeErrorDiagnostic,
  safeErrorDiagnostic,
} from "./policy";
import type { InferenceSession } from "./session";
import {
  detectCallToolNeed,
  latestUserText,
  localeForText,
  macBridgeLimitationNote,
} from "./tool-need";

/**
 * Tools whose results may be carried to another provider when the model call
 * after them fails (e.g. Vertex 429 after four `cloudBrowseUrl` pages): they
 * only read, so a backup continuing from their results cannot repeat a
 * consequential action. Sends, deletes, schedules, purchases, file writes and
 * remote execution are NOT listed: after those, a cross-provider replay stays
 * blocked (fail closed for anything unknown).
 */
export const READ_ONLY_FALLBACK_SAFE_TOOLS: ReadonlySet<string> =
  new Set<string>([
    "gmailReadMessages",
    "calendarReadEvents",
    "driveReadFiles",
    "githubReadPullRequests",
    "recallMemories",
    "saveProfileFact",
    "addJournalEntry",
    "listMySchedules",
    "getWeather",
    "getCurrentTime",
    "getFixtures",
    "webSearch",
    "firecrawlSearch",
    "firecrawlScrape",
    "firecrawlCrawlMap",
    "cloudBrowseUrl",
    "cloudReadFile",
  ]);

export function hasConsequentialToolInPrompt(
  prompt: LanguageModelV4CallOptions["prompt"]
): boolean {
  for (const msg of prompt) {
    if (msg.role !== "tool") {
      continue;
    }
    for (const part of msg.content) {
      if (
        part.type === "tool-result" &&
        !READ_ONLY_FALLBACK_SAFE_TOOLS.has(part.toolName)
      ) {
        return true;
      }
    }
  }
  return false;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** One request shares its exposure/tool/fallback boundary across all SDK steps and artifacts. */
export function createRoutedModel(
  initial: PremiumModelId,
  session: InferenceSession,
  factory: (id: PremiumModelId) => LanguageModelV4,
  {
    vertexSearch = false,
    retryDelayMs = 120,
  }: { vertexSearch?: boolean; retryDelayMs?: number } = {}
): LanguageModelV4 {
  function fallbackTargetFor(
    model: PremiumModelId,
    failure: Failure = "transient",
    visited?: Set<PremiumModelId>
  ): PremiumModelId | null {
    // Phase 5 chain: chosen Vertex model -> Copilot Claude Haiku (Cloud VM)
    // -> Mac mini bridge -> (last resort) the other Gemini model on Vertex.
    // Hydrogen and Neon share one Google quota (1 Dec: both 429
    // RESOURCE_EXHAUSTED), so a 429 never tries the sibling Gemini first.
    const usable = (id: PremiumModelId) =>
      id !== model && session.available.includes(id) && !visited?.has(id);
    // An explicit Mac mini choice reports its own named error (no silent swap).
    if (isMacBridgeModel(model) && model === initial) {
      return null;
    }
    for (const lane of [COPILOT_HAIKU, MAC_BRIDGE] as const) {
      if (usable(lane)) {
        return lane;
      }
    }
    if (failure === "rate" || failure === "transient") {
      for (const sibling of [HYDROGEN, NEON] as const) {
        if (usable(sibling)) {
          return sibling;
        }
      }
    }
    return null;
  }
  function options(
    model: PremiumModelId,
    params: LanguageModelV4CallOptions
  ): LanguageModelV4CallOptions {
    const maxOutputTokens = Math.min(
      params.maxOutputTokens ?? premiumModels[model].outputLimit,
      premiumModels[model].outputLimit
    );
    const requestedEffort = (
      params.providerOptions?.openai as { reasoningEffort?: string } | undefined
    )?.reasoningEffort;
    const safeEffort: "low" | "medium" | "high" | "xhigh" =
      requestedEffort === "xhigh"
        ? "xhigh"
        : requestedEffort === "high"
          ? "high"
          : requestedEffort === "medium"
            ? "medium"
            : requestedEffort === "low" ||
                requestedEffort === "minimal" ||
                requestedEffort === "none"
              ? "low"
              : model === NEON
                ? "high"
                : "low";
    // Every lane is subscription-backed (Vertex or Copilot). Arbitrary
    // provider options are replaced; only the effort travels to the adapter
    // (the adapters read it from the `openai` options key).
    return {
      ...params,
      maxOutputTokens,
      // The Mac mini lane is a plain model: no tools are offered at all.
      ...(isMacBridgeModel(model)
        ? { tools: undefined, toolChoice: undefined }
        : {}),
      providerOptions: {
        openai: { reasoningEffort: safeEffort },
      },
    };
  }
  function recordedOutcome(model: PremiumModelId, error: unknown) {
    const failure = failureKind(error);
    if (failure !== "transient" && failure !== "structured") {
      return failure;
    }
    if (session.toolBoundary) {
      return `${failure}_after_tool`;
    }
    if (session.exposed) {
      return `${failure}_after_output`;
    }
    const target = fallbackTargetFor(model, failure);
    if (!target) {
      return `${failure}_terra_unavailable`;
    }
    if (session.fallbackUsed) {
      return `${failure}_fallback_used`;
    }
    return failure;
  }
  /**
   * Layer 3 honesty: when the text-only Mac mini lane answers AS A BACKUP on
   * a turn that needs app tools, its reply starts with a deterministic,
   * localized note naming what could not run (never implies a tool ran).
   */
  function macLimitationNoteFor(
    model: PremiumModelId,
    params: LanguageModelV4CallOptions
  ): string | null {
    if (
      !isMacBridgeModel(model) ||
      model === initial ||
      params.responseFormat?.type === "json"
    ) {
      return null;
    }
    const need = detectCallToolNeed(params);
    if (!need.requiresTools) {
      return null;
    }
    return macBridgeLimitationNote(
      need.categories,
      localeForText(latestUserText(params.prompt))
    );
  }
  let primaryFailure: (SafeErrorDiagnostic & { model?: string }) | undefined;
  function next(
    model: PremiumModelId,
    error: unknown,
    params: LanguageModelV4CallOptions,
    visited: Set<PremiumModelId>,
    retriedModels: Set<PremiumModelId>,
    stepState?: { stepExposed: boolean; stepToolBoundary: boolean }
  ): { kind: "retry" | "fallback"; reason: string; target: PremiumModelId } {
    const failure = failureKind(error);
    const diag = safeErrorDiagnostic(error);
    const role = visited.size <= 1 ? "primary" : "fallback";
    if (!primaryFailure) {
      primaryFailure = { model, ...diag };
    }
    const target = fallbackTargetFor(model, failure, visited);
    const cancelled = params.abortSignal?.aborted ?? false;
    if (!cancelled) {
      console.error("[routing] model attempt failed", {
        model,
        role,
        ...diag,
      });
    }
    const vertexStepExposed = stepState
      ? stepState.stepExposed
      : session.exposed;
    const vertexToolBoundary = stepState
      ? stepState.stepToolBoundary ||
        hasConsequentialToolInPrompt(params.prompt)
      : session.toolBoundary;

    const crossTarget = target !== null && isCrossProviderLane(target);

    // On Vertex models, retry the SAME model once only when no cross-provider
    // lane can take over (brief transient errors, or a 429 with nowhere else
    // to go). With Copilot / the Mac mini available, a 429, 5xx or timeout
    // goes straight there instead. Permanent errors (400 INVALID_ARGUMENT,
    // auth, billing, safety, work_boundary) and timeouts are never retried.
    if (
      isVertexModel(model) &&
      !crossTarget &&
      // Once a backup lane was tried, the chain is exhausted: no extra retry.
      ![...visited].some(isCrossProviderLane) &&
      mayRetryVertexSameModel({
        error,
        failure,
        exposed: vertexStepExposed,
        toolBoundary: vertexToolBoundary,
        retried: retriedModels.has(model),
        cancelled,
      }) &&
      (failure === "transient" || target === null)
    ) {
      retriedModels.add(model);
      return { kind: "retry", reason: failure, target: model };
    }

    const allowed =
      target !== null &&
      !visited.has(target) &&
      (crossTarget
        ? mayFallbackCrossProvider({
            failure,
            exposed: vertexStepExposed,
            toolBoundary: vertexToolBoundary,
            used: false,
            available: true,
            cancelled,
          })
        : isVertexModel(model) && isVertexModel(target)
          ? mayFallbackBetweenVertexModels({
              failure,
              exposed: vertexStepExposed,
              toolBoundary: vertexToolBoundary,
              available: true,
              cancelled,
            })
          : mayFallbackToSiblingVertex({
              failure,
              exposed: vertexStepExposed,
              toolBoundary: vertexToolBoundary,
              cancelled,
            }));
    if (!allowed || !target) {
      // After backups also failed, report the PRIMARY failure (e.g. the
      // Vertex 429), not the last backup's (e.g. "Mac mini offline").
      const reportPrimary =
        visited.size > 1 &&
        primaryFailure !== undefined &&
        (failure === "transient" ||
          failure === "unavailable" ||
          failure === "rate" ||
          failure === "auth" ||
          failure === "billing");
      const reported = reportPrimary && primaryFailure ? primaryFailure : diag;
      throw new ModelFailure(reportPrimary ? reported.kind : failure, {
        statusCode: reported.statusCode,
        upstreamCode: reported.code,
        upstreamName: reported.name,
        primaryDiagnostic: primaryFailure,
      });
    }
    session.fallbackUsed = true;
    session.activeModelId = target;
    visited.add(target);
    session.onFallback?.({
      fromModel: model,
      toModel: target,
      reason: failure,
    });
    return { kind: "fallback", reason: failure, target };
  }
  function beginCall(
    model: PremiumModelId,
    params: LanguageModelV4CallOptions,
    fallbackReason?: string
  ) {
    params.abortSignal?.throwIfAborted();
    if (
      inputTokenBound({
        prompt: params.prompt,
        tools: params.tools,
        responseFormat: params.responseFormat,
      }) > premiumModels[model].contextWindow
    ) {
      // Only the model's declared context window applies (D8: no hidden caps).
      throw new ModelFailure("context");
    }
    const allowWebSearchOnModel =
      (isVertexModel(model) || isCopilotFallbackModel(model)) && vertexSearch;
    const searchTools =
      params.tools?.filter(
        (tool) => tool.type === "provider" && tool.id === WEB_SEARCH_TOOL_ID
      ).length ?? 0;
    if (
      params.tools?.some(
        (tool) =>
          tool.type !== "function" &&
          !(
            allowWebSearchOnModel &&
            tool.type === "provider" &&
            tool.id === WEB_SEARCH_TOOL_ID
          )
      ) ||
      searchTools > 1
    ) {
      throw new ModelFailure("tool");
    }
    // D8: record the call only; nothing is reserved or capped.
    return session.ledger.begin({ model, fallbackReason });
  }
  /**
   * Vertex runs Google Search grounding inside the model call, so searches
   * appear as provider-executed tool calls inside one stream. Count every
   * attempt so the per-call cap holds.
   */
  function searchCalls(
    parts: readonly { type: string; providerExecuted?: boolean }[]
  ) {
    return parts.filter(
      (part) => part.type === "tool-call" && part.providerExecuted === true
    ).length;
  }
  function exposed(part: LanguageModelV4StreamPart) {
    if (
      part.type.startsWith("tool-") ||
      part.type === "tool-call" ||
      part.type === "tool-result"
    ) {
      session.toolBoundary = true;
    }
    if (
      (part.type === "text-delta" || part.type === "reasoning-delta") &&
      part.delta
    ) {
      session.exposed = true;
    }
  }
  return {
    specificationVersion: "v4",
    provider: "routed.subscription",
    modelId: initial,
    supportedUrls: {},
    async doGenerate(params) {
      let model = initial;
      let reason: string | undefined;
      const visited = new Set<PremiumModelId>([initial]);
      const retriedModels = new Set<PremiumModelId>();
      const adapters = new Map<PremiumModelId, LanguageModelV4>();
      const getAdapter = (id: PremiumModelId) => {
        let existing = adapters.get(id);
        if (!existing) {
          existing = factory(id);
          adapters.set(id, existing);
        }
        return existing;
      };
      for (;;) {
        session.activeModelId = model;
        const opts = options(model, params);
        const id = await beginCall(model, opts, reason);
        let usage: LanguageModelV4Usage | undefined;
        let searches = 0;
        try {
          const result = await getAdapter(model).doGenerate(opts);
          usage = result.usage;
          searches = searchCalls(result.content);
          if (searches > WEB_SEARCH_MAX_CALLS) {
            throw new ModelFailure("tool");
          }
          const isStructuredJson =
            params.responseFormat?.type === "json" &&
            Boolean(params.responseFormat.schema);
          if (result.finishReason.unified === "error") {
            throw new ModelFailure(
              isStructuredJson ? "structured" : "transient",
              { upstreamCode: "finish_error" }
            );
          }
          if (isStructuredJson && result.finishReason.unified === "length") {
            throw new ModelFailure("structured", {
              upstreamCode: "finish_length",
            });
          }
          if (
            params.responseFormat?.type === "json" &&
            params.responseFormat.schema
          ) {
            try {
              z.fromJSONSchema(params.responseFormat.schema).parse(
                JSON.parse(
                  result.structuredOutputText ??
                    result.content
                      .filter((p) => p.type === "text")
                      .map((p) => p.text)
                      .join("")
                )
              );
            } catch {
              throw new ModelFailure("structured");
            }
          }
          await session.ledger.settle(id, model, "completed", usage);
          session.exposed = true;
          if (result.content.some((p) => p.type === "tool-call")) {
            session.toolBoundary = true;
          }
          const macNote = macLimitationNoteFor(model, params);
          if (macNote) {
            const firstText = result.content.findIndex(
              (p) => p.type === "text"
            );
            const content = [...result.content];
            if (firstText >= 0) {
              const p = content[firstText] as { type: "text"; text: string };
              content[firstText] = { ...p, text: `${macNote}${p.text}` };
            } else {
              content.unshift({ type: "text", text: macNote.trim() });
            }
            return { ...result, content };
          }
          return result;
        } catch (error) {
          await session.ledger.settle(
            id,
            model,
            recordedOutcome(model, error),
            usage
          );
          // A failed doGenerate call exposed nothing of its own; earlier steps
          // matter only through consequential tool results in the prompt.
          const decision = next(model, error, params, visited, retriedModels, {
            stepExposed: false,
            stepToolBoundary: false,
          });
          if (decision.kind === "retry") {
            await sleepAbortable(retryDelayMs, params.abortSignal);
          }
          reason = decision.reason;
          model = decision.target;
        }
      }
    },
    doStream(params) {
      let currentReader:
        | ReadableStreamDefaultReader<LanguageModelV4StreamPart>
        | undefined;
      let cancelled = false;
      return Promise.resolve({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          async start(controller) {
            let model = initial;
            let reason: string | undefined;
            const visited = new Set<PremiumModelId>([initial]);
            const retriedModels = new Set<PremiumModelId>();
            const adapters = new Map<PremiumModelId, LanguageModelV4>();
            const getAdapter = (id: PremiumModelId) => {
              let existing = adapters.get(id);
              if (!existing) {
                existing = factory(id);
                adapters.set(id, existing);
              }
              return existing;
            };
            for (;;) {
              session.activeModelId = model;
              const opts = options(model, params);
              let id: string | undefined;
              let usage: LanguageModelV4Usage | undefined;
              let searches = 0;
              let stepExposed = false;
              let stepToolBoundary = false;
              let macNote = macLimitationNoteFor(model, params);
              try {
                id = await beginCall(model, opts, reason);
                const result = await getAdapter(model).doStream(opts);
                currentReader = result.stream.getReader();
                const structured =
                  params.responseFormat?.type === "json" &&
                  params.responseFormat.schema;
                const held: LanguageModelV4StreamPart[] = [];
                let text = "";
                let finished = false;
                while (!cancelled) {
                  params.abortSignal?.throwIfAborted();
                  const item = await currentReader.read();
                  if (item.done) {
                    break;
                  }
                  let part = item.value;
                  if (macNote && part.type === "text-delta" && part.delta) {
                    part = { ...part, delta: `${macNote}${part.delta}` };
                    macNote = null;
                  }
                  if (part.type === "error") {
                    throw part.error;
                  }
                  if (searchCalls([part]) > 0) {
                    searches++;
                    // Cancelling the read ends the provider-side loop; no new search starts.
                    if (searches > WEB_SEARCH_MAX_CALLS) {
                      throw new ModelFailure("tool");
                    }
                  }
                  if (part.type === "finish") {
                    usage = part.usage;
                    if (part.finishReason.unified === "error") {
                      throw new ModelFailure(
                        structured
                          ? "structured"
                          : !stepExposed && !stepToolBoundary
                            ? "transient"
                            : "unavailable",
                        { upstreamCode: "finish_error" }
                      );
                    }
                    if (part.finishReason.unified === "length") {
                      throw new ModelFailure(
                        structured ? "structured" : "unavailable",
                        { upstreamCode: "finish_length" }
                      );
                    }
                    finished = true;
                  }
                  if (structured) {
                    held.push(part);
                    if (part.type === "text-delta") {
                      text += part.delta;
                    }
                    if (text.length > 100_000 || held.length > 20_000) {
                      throw new ModelFailure("structured");
                    }
                    // Never buffer or replay a tool call in structured mode.
                    if (part.type.startsWith("tool-")) {
                      session.toolBoundary = true;
                      throw new ModelFailure("tool");
                    }
                  } else if (
                    !session.exposed &&
                    !session.toolBoundary &&
                    [
                      "stream-start",
                      "response-metadata",
                      "text-start",
                      "reasoning-start",
                    ].includes(part.type)
                  ) {
                    held.push(part);
                  } else {
                    exposed(part);
                    if (
                      part.type.startsWith("tool-") ||
                      part.type === "tool-call" ||
                      part.type === "tool-result"
                    ) {
                      stepToolBoundary = true;
                    }
                    if (
                      (part.type === "text-delta" ||
                        part.type === "reasoning-delta") &&
                      part.delta
                    ) {
                      stepExposed = true;
                    }
                    for (const h of held.splice(0)) {
                      controller.enqueue(h);
                    }
                    controller.enqueue(part);
                  }
                }
                if (cancelled) {
                  throw new ModelFailure("cancelled");
                }
                if (!finished) {
                  throw new ModelFailure(
                    !stepExposed && !stepToolBoundary
                      ? "transient"
                      : "unavailable",
                    {
                      upstreamCode:
                        !stepExposed && !stepToolBoundary
                          ? "empty_stream"
                          : "stream_incomplete",
                    }
                  );
                }
                if (structured) {
                  try {
                    z.fromJSONSchema(structured).parse(JSON.parse(text));
                  } catch {
                    throw new ModelFailure("structured");
                  }
                  session.exposed = true;
                }
                await session.ledger.settle(id, model, "completed", usage);
                for (const h of held) {
                  controller.enqueue(h);
                }
                controller.close();
                return;
              } catch (error) {
                await currentReader?.cancel().catch(() => {
                  /* Preserve the original failure. */
                });
                if (id) {
                  await session.ledger.settle(
                    id,
                    model,
                    recordedOutcome(model, error),
                    usage
                  );
                }
                if (cancelled) {
                  return;
                }
                try {
                  const decision = next(
                    model,
                    error,
                    params,
                    visited,
                    retriedModels,
                    {
                      stepExposed,
                      stepToolBoundary,
                    }
                  );
                  if (decision.kind === "retry") {
                    await sleepAbortable(retryDelayMs, params.abortSignal);
                  }
                  reason = decision.reason;
                  model = decision.target;
                } catch (safeError) {
                  controller.error(safeError);
                  return;
                }
              } finally {
                currentReader?.releaseLock();
                currentReader = undefined;
              }
            }
          },
          async cancel() {
            cancelled = true;
            await currentReader?.cancel();
          },
        }),
      });
    },
  };
}
