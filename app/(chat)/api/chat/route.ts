import { ipAddress } from "@vercel/functions";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateId,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessageStreamOutcome,
} from "ai";
import { checkBotId } from "botid/server";
import { after } from "next/server";
import {
  createResumableStreamContext,
  type ResumableStreamContext,
} from "resumable-stream";
import { auth } from "@/app/(auth)/auth";
import { isOwnerIdentity } from "@/lib/access-policy";
import { MAX_AGENT_STEPS, planAgentStep } from "@/lib/ai/agent-loop-guard";
import {
  extractFailedToolsFromMessages,
  extractFailedToolsFromModelMessages,
  formatTurnToolFailuresBlock,
  resolveLiveCapabilityManifest,
} from "@/lib/ai/capability-manifest";
import {
  isPickable,
  macBridgeTargetFor,
  normalizeEffort,
} from "@/lib/ai/catalog";
import { detectAskedUnavailableModel } from "@/lib/ai/catalog/ask";
import {
  computeModelAvailability,
  resolveUnavailableChoice,
} from "@/lib/ai/catalog/availability";
import {
  DEFAULT_REPLY_TOKENS,
  estimateToolSchemaTokens,
  FALLBACK_REQUEST_BUDGET,
} from "@/lib/ai/context/budget";
import {
  parseReplyErrorRef,
  type ReplyErrorInfo,
  safeModelError,
} from "@/lib/ai/context/errors";
import {
  isConnectorSendsEnabled,
  needsArtifactInstructions,
  selectToolsWithRanking,
} from "@/lib/ai/context/select-tools";
import {
  resolveThreadSummaryStore,
  syncThreadSummary,
} from "@/lib/ai/context/thread-summary";
import { budgetWithToolTrimming } from "@/lib/ai/context/trim-tool-results";
import {
  applyApprovalResponses,
  expirePendingApprovalsOnNewUserTurn,
  markMidFlightToolsInterrupted,
  prepareRetry,
  replyForStorage,
  safeUIStream,
  turnDeadlineError,
} from "@/lib/ai/conversation-state";
import { resolveTurnModelAndEffort } from "@/lib/ai/escalation";
import { isNewsPageOrBriefingTarget } from "@/lib/ai/grounded-news";
import { AUTO_ROUTING_MODEL_ID } from "@/lib/ai/model-picker";
import { getRequestModelAvailability } from "@/lib/ai/model-runtime";
import {
  chatModels,
  getCapabilities,
  getModelDisplayName,
} from "@/lib/ai/models";
import { createMultiSearchRecoveryStream } from "@/lib/ai/multi-search-fallback";
import { systemPrompt } from "@/lib/ai/prompts";
import { getLanguageModel } from "@/lib/ai/providers";
import {
  copilotFallbackEnabled,
  crossProviderFallbackLanes,
  isPremiumModel,
  MAC_BRIDGE,
  macBridgeFallbackEnabled,
  premiumModels,
  webSearchLane,
} from "@/lib/ai/routing/catalog";
import { createUsageLedger } from "@/lib/ai/routing/ledger";
import {
  failureKind,
  ModelFailure,
  safeErrorDiagnostic,
} from "@/lib/ai/routing/policy";
import {
  type InferenceSession,
  inferenceSession,
} from "@/lib/ai/routing/session";
import { turnDeadlineMs } from "@/lib/ai/stream-timers";
import { askUserQuestion } from "@/lib/ai/tools/ask-question";
import { createCalendarAndGithubTools } from "@/lib/ai/tools/calendar-github-connectors";
import { cancelSchedule } from "@/lib/ai/tools/cancel-schedule";
import { createCloudComputerTools } from "@/lib/ai/tools/cloud-computer";
import { createDocument } from "@/lib/ai/tools/create-document";
import { createDelegateTaskTool } from "@/lib/ai/tools/delegate-task";
import { demoInbox } from "@/lib/ai/tools/demo-inbox";
import { draftOutboundMessage } from "@/lib/ai/tools/draft-outbound";
import { editDocument } from "@/lib/ai/tools/edit-document";
import { createExcalidrawDiagramTool } from "@/lib/ai/tools/excalidraw-diagram";
import { createFirecrawlTools } from "@/lib/ai/tools/firecrawl";
import { createMediaTools } from "@/lib/ai/tools/generate-media";
import { getCurrentTime } from "@/lib/ai/tools/get-current-time";
import { getFixtures } from "@/lib/ai/tools/get-fixtures";
import { getWeather } from "@/lib/ai/tools/get-weather";
import { createGoogleConnectorTools } from "@/lib/ai/tools/google-connectors";
import { listMySchedules } from "@/lib/ai/tools/list-my-schedules";
import { createMacBridgeTools } from "@/lib/ai/tools/mac-bridge";
import {
  createMemoryTools,
  createMemoryTurnState,
  dedupeAssistantMemoryParts,
} from "@/lib/ai/tools/memory-tools";
import { requestSuggestions } from "@/lib/ai/tools/request-suggestions";
import { scheduleTask } from "@/lib/ai/tools/schedule-task";
import { createSendTools } from "@/lib/ai/tools/send-actions";
import { setHomeLocation } from "@/lib/ai/tools/set-home-location";
import { setSoul } from "@/lib/ai/tools/set-soul";
import { updateDocument } from "@/lib/ai/tools/update-document";
import { createVisualStudioTools } from "@/lib/ai/tools/visual-studio";
import { webSearch } from "@/lib/ai/tools/web-search";
import { isOwnerSession } from "@/lib/auth/require-owner";
import {
  composeTeammateSoul,
  createPostgresBotRosterStore,
  extractRequestedBotSlug,
  filterFactsForBot,
} from "@/lib/bots/roster";
import { isCloudComputerConfigured } from "@/lib/cloud-computer/client";
import { isGithubConnectorEnabled } from "@/lib/connectors/calendar-and-github";
import { isFirecrawlConfigured } from "@/lib/connectors/firecrawl";
import { isGoogleConnectorsEnabled } from "@/lib/connectors/google-vault-auth";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import { isProductionEnvironment } from "@/lib/constants";
import { isRoutinesEnabled } from "@/lib/cron/routine-presets";
import { acquireChatLock } from "@/lib/db/chat-lock";
import {
  createStreamId,
  deleteChatById,
  getChatById,
  getMessagesByChatId,
  getUserHomeLocation,
  getUserSoul,
  saveChat,
  saveDocument,
  saveMessages,
  updateChatModelSettings,
  updateMessage,
} from "@/lib/db/queries";
import type { DBMessage } from "@/lib/db/schema";
import { ChatbotError } from "@/lib/errors";
import { prepareMessagesWithAttachments } from "@/lib/files/parse-attachment";
import { textLocale } from "@/lib/fixtures";
import { isMacBridgeConfigured } from "@/lib/mac-bridge/client";
import { bridgeHealth } from "@/lib/mac-bridge/http-bridge";
import { isMediaStudioEnabled } from "@/lib/media/media-studio";
import {
  areMemoryFactsSemanticallyEquivalent,
  buildGroupedMemoryPromptBlock,
  extractExplicitRememberFact,
  isAllowedShortKornFerryContextFact,
} from "@/lib/memory/bulk-import";
import {
  createPostgresMemoryStore,
  isMemoryToolsEnabled,
  type ProfileFact,
} from "@/lib/memory/store";
import { attachOpenUiPart } from "@/lib/openui/attach";
import { isVisualCandidateTurn } from "@/lib/openui/structured-answer";
import { checkIpRateLimit } from "@/lib/ratelimit";
import {
  applyOwnerPoliciesToToolSet,
  resolveApprovalPreferencesStore,
} from "@/lib/safety/approval-preferences";
import { resolveApprovalStore } from "@/lib/safety/approvals";
import { createProductionReviewer } from "@/lib/safety/auto-review-model";
import {
  ownerMessagesFrom,
  syncChatApprovalResponses,
  untrustedSourcesForTurn,
} from "@/lib/safety/chat-approvals";
import {
  BUILT_IN_SKILLS,
  createPostgresSkillStore,
  extractRequestedSkillSlug,
  formatSkillPromptBlock,
} from "@/lib/skills/library";
import { contextBlock, validTimeZone } from "@/lib/temporal";
import type { ChatMessage } from "@/lib/types";
import {
  convertToUIMessages,
  generateUUID,
  getTextFromMessage,
} from "@/lib/utils";
import { type PostRequestBody, postRequestBodySchema } from "./schema";

// Vercel Hobby ceiling. Must stay a literal: Next.js reads it statically.
export const maxDuration = 300;
/** Whole-turn deadline, derived from maxDuration minus time to save the reply. */
const TURN_DEADLINE_MS = turnDeadlineMs(maxDuration);

// When using Model = Sonnet 4.6 we get a bug: ""
// Composio generates tool call IDs that can contain characters outside the
// pattern Anthropic (and some other providers) require: ^[a-zA-Z0-9_-]+$
// We sanitize all toolCallIds in message history before sending to the model.
const TOOL_ID_INVALID_CHARS = /[^a-zA-Z0-9_-]/g;

function sanitizeToolCallIds(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) => {
      if (
        "toolCallId" in part &&
        typeof part.toolCallId === "string" &&
        part.toolCallId.length > 0
      ) {
        return {
          ...part,
          toolCallId: part.toolCallId.replace(TOOL_ID_INVALID_CHARS, "_"),
        };
      }
      return part;
    }),
  }));
}

/**
 * Earlier web-search results are untrusted, can be large and are provider-
 * executed (Vertex grounding ran them), so they are never replayed to the model: the
 * assistant's own cited answer in the same message carries what mattered. The
 * stored parts stay complete for the UI.
 */
function dropWebSearchHistory(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts.filter(
      (part) =>
        (part.type as string) !== "tool-webSearch" &&
        part.type !== "data-openui" &&
        part.type !== "data-turn-status" &&
        part.type !== "data-task-step" &&
        part.type !== "data-model-used" &&
        part.type !== "data-earlier-summary"
    ),
  }));
}

let globalStreamContext: ResumableStreamContext | null = null;

function getStreamContext() {
  if (!process.env.REDIS_URL?.trim()) {
    return null;
  }
  if (!globalStreamContext) {
    try {
      // Ephemeral Pub/Sub + sentinel only (eph-stream:*); chat history stays in Postgres.
      globalStreamContext = createResumableStreamContext({
        waitUntil: after,
        keyPrefix: "eph-stream",
      });
    } catch (_) {
      return null;
    }
  }
  return globalStreamContext;
}

export { getStreamContext };

export async function POST(request: Request) {
  let requestBody: PostRequestBody;

  try {
    const json = await request.json();
    requestBody = postRequestBodySchema.parse(json);
  } catch (_) {
    return new ChatbotError("bad_request:api").toResponse();
  }

  let releaseLock: (() => Promise<void>) | null = null;
  let streamOwnsLock = false;
  try {
    const {
      id,
      message,
      messages,
      editedDraftApproval,
      selectedChatModel,
      selectedEffort,
      selectedBotSlug,
      selectedVisibilityType,
      timeZone,
      retry,
      uiLocale,
      continueReply,
    } = requestBody;

    const [, session, availability] = await Promise.all([
      Promise.race([
        checkBotId().catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 200)),
      ]),
      auth(),
      getRequestModelAvailability(),
    ]);

    // Owner identity (APP_OWNER_EMAIL), not merely "signed in" (Phase 4).
    if (!isOwnerSession(session)) {
      return new ChatbotError("unauthorized:chat").toResponse();
    }

    if (availability.status !== "ready") {
      return new ChatbotError("offline:model_setup").toResponse();
    }
    // Phase 3: the chat's model choice (§5.2). A catalogue entry that can't
    // run right now (a Mac lane while the Mac mini is asleep) falls back at
    // once to Auto with a visible note (§5.4 rule 3); the owner's pick stays
    // saved. Phase 5: Mac lanes run through the signed bridge (owner-only:
    // this route already requires the owner session). Health is checked
    // only when a Mac lane is picked (4 s max, cached ~30 s).
    const macBridgeConfigured = macBridgeFallbackEnabled();
    const macBridgeOnline =
      macBridgeConfigured && macBridgeTargetFor(selectedChatModel)
        ? (await bridgeHealth().catch(() => null))?.online === true
        : false;
    const catalogAvailability = computeModelAvailability({
      vertexReady: availability.status === "ready",
      copilotReady: copilotFallbackEnabled(),
      macBridgeOnline,
      macBridgeConfigured,
    });
    const unavailableChoice = resolveUnavailableChoice(
      selectedChatModel,
      catalogAvailability
    );
    const choiceId = unavailableChoice
      ? AUTO_ROUTING_MODEL_ID
      : selectedChatModel;
    const isAutoChoice = choiceId === AUTO_ROUTING_MODEL_ID;
    const choiceEffort = normalizeEffort(choiceId, selectedEffort);
    const savedModelId = isPickable(selectedChatModel, "chat")
      ? selectedChatModel
      : null;
    const savedEffort = savedModelId
      ? normalizeEffort(savedModelId, selectedEffort)
      : null;
    const macBridgeTarget = unavailableChoice
      ? null
      : macBridgeTargetFor(choiceId);
    const resolvedRequestedModel = macBridgeTarget
      ? MAC_BRIDGE
      : choiceId === AUTO_ROUTING_MODEL_ID
        ? "defaultModelId" in availability && availability.defaultModelId
          ? availability.defaultModelId
          : (availability.models[0]?.id ?? "")
        : choiceId;
    if (
      !macBridgeTarget &&
      !availability.models.some((model) => model.id === resolvedRequestedModel)
    ) {
      return new ChatbotError("bad_request:api").toResponse();
    }
    let chatModel = resolvedRequestedModel;

    const isOwnerUser = session.user.type !== "guest";
    const memoryStore =
      isOwnerUser && isMemoryToolsEnabled()
        ? createPostgresMemoryStore()
        : null;
    const approvalPrefsStore = isOwnerUser
      ? resolveApprovalPreferencesStore()
      : null;

    const incomingMessageText =
      message?.role === "user" ? getTextFromMessage(message) : "";
    const preliminaryBotSlug =
      (incomingMessageText
        ? extractRequestedBotSlug(incomingMessageText)
        : null) ??
      (selectedBotSlug?.trim() || null);
    const preliminarySkillSlug = incomingMessageText
      ? extractRequestedSkillSlug(incomingMessageText)
      : null;
    const preliminaryRemember =
      isOwnerUser &&
      isMemoryToolsEnabled() &&
      incomingMessageText &&
      !containsRestrictedWorkData(incomingMessageText)
        ? extractExplicitRememberFact(incomingMessageText)
        : null;

    const [
      ,
      acquiredLock,
      chat,
      prefetchedMessages,
      soul,
      homeLocation,
      storedFacts,
      storedJournalEntries,
      capabilityManifest,
      ownerApprovalSettings,
      ownerToolRules,
      prefetchedThreadSummary,
      prefetchedTeammate,
      prefetchedExplicitSavedFact,
      prefetchedSkills,
    ] = await Promise.all([
      checkIpRateLimit(ipAddress(request), {
        isOwner: isOwnerIdentity(session.user),
      }),
      acquireChatLock(id),
      getChatById({ id }),
      getMessagesByChatId({ id }).catch(() => [] as DBMessage[]),
      getUserSoul({ userId: session.user.id }),
      getUserHomeLocation({ userId: session.user.id }),
      memoryStore
        ? memoryStore
            .listProfileFacts({ userId: session.user.id })
            .catch(() => [])
        : Promise.resolve([]),
      memoryStore
        ? memoryStore
            .listJournalEntries({ userId: session.user.id, limit: 25 })
            .catch(() => [])
        : Promise.resolve([]),
      resolveLiveCapabilityManifest({
        userId: session.user.id,
        isGuest: !isOwnerUser,
        webSearchAvailable: webSearchLane(chatModel),
        skipLiveProbe: true,
      }),
      approvalPrefsStore
        ? approvalPrefsStore.getSettings(session.user.id).catch(() => ({
            userId: session.user.id,
            approvalMode: "ask_every_time" as const,
            uiLocale: "auto" as const,
            updatedAt: new Date(0).toISOString(),
          }))
        : Promise.resolve({
            userId: session.user.id,
            approvalMode: "ask_every_time" as const,
            uiLocale: "auto" as const,
            updatedAt: new Date(0).toISOString(),
          }),
      approvalPrefsStore
        ? approvalPrefsStore.listToolRules(session.user.id).catch(() => [])
        : Promise.resolve([]),
      isOwnerUser
        ? resolveThreadSummaryStore()
            .getSummary({ chatId: id, userId: session.user.id })
            .catch(() => null)
        : Promise.resolve(null),
      preliminaryBotSlug && isOwnerUser
        ? createPostgresBotRosterStore()
            .getBotBySlug(session.user.id, preliminaryBotSlug)
            .catch(() => null)
        : Promise.resolve(null),
      preliminaryRemember?.kind === "ok" && memoryStore && !retry
        ? memoryStore
            .upsertProfileFact({
              userId: session.user.id,
              category: preliminaryRemember.category,
              key: preliminaryRemember.key,
              value: preliminaryRemember.value,
              source: "chat",
              pinned: preliminaryRemember.pinned,
              sharedAcrossBots: true,
            })
            .catch((): ProfileFact | null => null)
        : Promise.resolve(null),
      isOwnerUser && (preliminarySkillSlug || preliminaryBotSlug)
        ? createPostgresSkillStore()
            .listSkills(session.user.id)
            .catch(() => [])
        : Promise.resolve(null),
    ]);
    const googleConnectedAndHealthy =
      capabilityManifest?.entries.find((e) => e.id === "gmail")?.state ===
      "connected_and_healthy";

    releaseLock = acquiredLock;
    if (!releaseLock) {
      return new ChatbotError("rate_limit:chat_busy").toResponse();
    }

    const isToolApprovalFlow = Boolean(messages);

    let messagesFromDb: DBMessage[] = [];
    let newChatTitle: string | null = null;
    let replacementReplyId: string | undefined;

    if (chat) {
      if (chat.userId !== session.user.id) {
        return new ChatbotError("forbidden:chat").toResponse();
      }
      messagesFromDb = prefetchedMessages;
    } else if (message?.role === "user") {
      newChatTitle =
        incomingMessageText.replace(/\s+/g, " ").trim().slice(0, 70) ||
        "New chat";
      await saveChat({
        id,
        userId: session.user.id,
        title: newChatTitle,
        visibility: selectedVisibilityType,
        modelId: savedModelId,
        effort: savedEffort,
        botSlug: selectedBotSlug?.trim() || null,
      });
    }
    if (
      chat &&
      savedModelId &&
      (chat.modelId !== savedModelId || (chat.effort ?? null) !== savedEffort)
    ) {
      // The picker also saves on change; this keeps the row right when the
      // owner switched models on another device mid-conversation.
      updateChatModelSettings({
        chatId: id,
        userId: session.user.id,
        modelId: savedModelId,
        effort: savedEffort,
      }).catch(() => null);
    }

    // Retry can happen before or after the server accepted the original turn.
    // Reuse an existing persisted user turn, or save it exactly once if the
    // earlier request failed before persistence.
    const retryAlreadyPersisted = Boolean(
      retry &&
        message?.role === "user" &&
        messagesFromDb.some(
          (saved) => saved.role === "user" && saved.id === message.id
        )
    );

    let uiMessages: ChatMessage[];
    const midFlightSweep = markMidFlightToolsInterrupted(
      convertToUIMessages(messagesFromDb)
    );
    const baseSavedUiMessages = midFlightSweep.messages;
    let expiredMessagesToPersist: ChatMessage[] = [];

    if (isToolApprovalFlow && messages) {
      try {
        uiMessages = applyApprovalResponses(
          baseSavedUiMessages,
          messages as ChatMessage[],
          editedDraftApproval
        );
      } catch {
        return new ChatbotError("bad_request:api").toResponse();
      }
    } else if (retryAlreadyPersisted && message) {
      try {
        const preparedRetry = prepareRetry(baseSavedUiMessages, message.id);
        uiMessages = preparedRetry.messages;
        replacementReplyId = preparedRetry.replaceId;
      } catch {
        return new ChatbotError("bad_request:api").toResponse();
      }
    } else {
      // Replayed submits must use Retry; never insert or model-feed the same turn twice.
      if (messagesFromDb.some((saved) => saved.id === message?.id)) {
        return new ChatbotError("bad_request:api").toResponse();
      }
      const expiredSweep =
        expirePendingApprovalsOnNewUserTurn(baseSavedUiMessages);
      expiredMessagesToPersist = expiredSweep.expiredMessages;
      uiMessages = [...expiredSweep.messages, message as ChatMessage];
    }

    // Phase 4: the chat card and the `Approval` row are one decision. Record
    // the owner's card answers on the rows before any approved tool runs (a
    // row already answered in the inbox or on Telegram keeps that answer);
    // a new message retires this chat's waiting rows like its cards.
    if (session.user.type !== "guest") {
      const approvalRows = resolveApprovalStore();
      if (isToolApprovalFlow) {
        await syncChatApprovalResponses({
          approvals: approvalRows,
          userId: session.user.id,
          chatId: id,
          before: baseSavedUiMessages,
          after: uiMessages,
        }).catch(() => null);
      } else if (expiredMessagesToPersist.length > 0) {
        await approvalRows
          .expirePendingForOrigin({
            userId: session.user.id,
            origin: "chat",
            originId: id,
          })
          .catch(() => 0);
      }
    }

    // Persist message sweeps + new user message concurrently while model streaming starts;
    // awaited before onEnd saves the assistant turn and releases the advisory chat lock.
    const persistUserTurnPromise = (async () => {
      if (midFlightSweep.interruptedMessages.length > 0) {
        await Promise.all(
          midFlightSweep.interruptedMessages.map((msg) =>
            updateMessage({ id: msg.id, parts: msg.parts }).catch(() => null)
          )
        );
      }
      if (expiredMessagesToPersist.length > 0) {
        await Promise.all(
          expiredMessagesToPersist.map((msg) =>
            updateMessage({ id: msg.id, parts: msg.parts }).catch(() => null)
          )
        );
      }
      if (message?.role === "user" && !retryAlreadyPersisted) {
        await saveMessages({
          messages: [
            {
              chatId: id,
              id: message.id,
              role: "user",
              parts: message.parts,
              attachments: [],
              createdAt: new Date(),
            },
          ],
        });
      }
    })();
    persistUserTurnPromise.catch(() => null);

    const modelConfig = chatModels.find((m) => m.id === chatModel);
    const modelCapabilities = getCapabilities();
    const capabilities = modelCapabilities[chatModel];
    const supportsTools = capabilities?.tools === true;

    const requestTimeZone = validTimeZone(timeZone);
    const requestNow = new Date();
    const searchLane = supportsTools && webSearchLane(chatModel);
    const toolSelectOptions = {
      googleConnectedAndHealthy,
      capabilityManifest:
        isPremiumModel(chatModel) && isOwnerUser
          ? capabilityManifest
          : undefined,
    };
    const { activeTools: requestedTools, intentMatchedTools } = supportsTools
      ? selectToolsWithRanking(
          uiMessages,
          isOwnerUser,
          searchLane,
          toolSelectOptions
        )
      : {
          activeTools: [] as ReturnType<
            typeof selectToolsWithRanking
          >["activeTools"],
          intentMatchedTools: [] as ReturnType<
            typeof selectToolsWithRanking
          >["intentMatchedTools"],
        };
    const finalUserText =
      [...uiMessages]
        .reverse()
        .find((item) => item.role === "user")
        ?.parts.filter((part) => part.type === "text")
        .map((part) => part.text)
        .join(" ") ?? "";
    const turnEscalation = resolveTurnModelAndEffort({
      selectedModelId: chatModel,
      availableModelIds: availability.models.map((model) => model.id),
      userText: finalUserText,
      requestedTools: intentMatchedTools,
      baseEffort: isAutoChoice
        ? modelConfig?.reasoningEffort
        : (choiceEffort ?? modelConfig?.reasoningEffort),
      explicitChoice: !isAutoChoice,
    });
    chatModel = turnEscalation.modelId;
    const effectiveReasoningEffort = turnEscalation.reasoningEffort;
    const requestedBotSlug =
      extractRequestedBotSlug(finalUserText) ??
      (selectedBotSlug?.trim() || null);

    const explicitRemember =
      isOwnerUser &&
      isMemoryToolsEnabled() &&
      !containsRestrictedWorkData(finalUserText)
        ? extractExplicitRememberFact(finalUserText)
        : null;

    const [activeTeammate, explicitSavedFact, threadSummary] =
      await Promise.all([
        requestedBotSlug
          ? requestedBotSlug === preliminaryBotSlug
            ? Promise.resolve(prefetchedTeammate)
            : createPostgresBotRosterStore()
                .getBotBySlug(session.user.id, requestedBotSlug)
                .catch(() => null)
          : Promise.resolve(null),
        explicitRemember?.kind === "ok"
          ? prefetchedExplicitSavedFact
            ? Promise.resolve(prefetchedExplicitSavedFact)
            : (memoryStore ?? createPostgresMemoryStore())
                .upsertProfileFact({
                  userId: session.user.id,
                  category: explicitRemember.category,
                  key: explicitRemember.key,
                  value: explicitRemember.value,
                  source: "chat",
                  pinned: explicitRemember.pinned,
                  sharedAcrossBots: true,
                })
                .catch((): ProfileFact | null => null)
          : Promise.resolve(null),
        isOwnerUser
          ? syncThreadSummary({
              chatId: id,
              userId: session.user.id,
              messages: uiMessages,
              isNewChat: !chat,
              prefetchedExisting: prefetchedThreadSummary,
              hasPrefetchedExisting: true,
            }).catch(() => ({ record: null, promptBlock: "" }))
          : Promise.resolve({ record: null, promptBlock: "" }),
      ]);

    // Do NOT inject `explicitSavedFact` into `Owner durable memory` as if it were an
    // older historical memory — doing so made the model reply "Bunu zaten not etmiştim…".
    // Instead, exclude it from historical recall and provide a clear current-turn note.
    const priorFactsForPrompt = explicitSavedFact
      ? storedFacts.filter(
          (f) =>
            f.id !== explicitSavedFact.id &&
            f.key !== explicitSavedFact.key &&
            !areMemoryFactsSemanticallyEquivalent(
              f.value,
              explicitSavedFact.value
            )
        )
      : storedFacts;

    const effectiveSoul = composeTeammateSoul(soul, activeTeammate);
    const hasFirecrawlIntent = intentMatchedTools.some((name) =>
      name.startsWith("firecrawl")
    );
    const requestedSkillSlug =
      extractRequestedSkillSlug(finalUserText) ??
      activeTeammate?.skillSlugs[0] ??
      null;
    const activeSkill = requestedSkillSlug
      ? ((
          prefetchedSkills ??
          (await createPostgresSkillStore()
            .listSkills(session.user.id)
            .catch(() => []))
        ).find((s) => s.slug === requestedSkillSlug) ?? null)
      : hasFirecrawlIntent
        ? (BUILT_IN_SKILLS.find((s) => s.slug === "firecrawl") ?? null)
        : null;
    const rawBaseContext = contextBlock({
      now: requestNow,
      timeZone: requestTimeZone ?? homeLocation?.timeZone ?? null,
      home: homeLocation,
    });
    const safeBotFacts = filterFactsForBot(
      priorFactsForPrompt,
      activeTeammate?.slug ?? "chief-of-staff"
    ).filter(
      (f) =>
        !containsRestrictedWorkData(`${f.key} ${f.value}`) ||
        isAllowedShortKornFerryContextFact(f.value)
    );
    const memoryContextBlock = buildGroupedMemoryPromptBlock(
      safeBotFacts,
      finalUserText,
      { maxFacts: 80, maxChars: 6000, journalEntries: storedJournalEntries }
    );
    const explicitMemoryTurnNote = explicitSavedFact
      ? `Memory action just completed on THIS turn: Saved "${explicitSavedFact.value}" to durable memory (the "Saved to memory" card is already shown above your reply). Confirm briefly and naturally in 1 short sentence in the user's language that you saved it — NEVER say you already knew it or had already noted it earlier ("zaten not etmiştim"), and do NOT call saveProfileFact or addJournalEntry again.`
      : "";
    const ownerDisplayName =
      session.user.type !== "guest"
        ? session.user.name?.trim() ||
          process.env.APP_OWNER_NAME?.trim() ||
          "Çağlar"
        : null;
    const premium = isPremiumModel(chatModel) ? premiumModels[chatModel] : null;
    const ownerHeader =
      ownerDisplayName && premium ? `Owner: ${ownerDisplayName}` : "";
    const baseContext = [
      ownerHeader,
      rawBaseContext,
      memoryContextBlock,
      explicitMemoryTurnNote,
      threadSummary.promptBlock,
    ]
      .filter(Boolean)
      .join("\n\n");
    const hasOperatorToolOnTurn = requestedTools.some((name) =>
      [
        "gmailReadMessages",
        "driveReadFiles",
        "calendarReadEvents",
        "githubReadPullRequests",
        "gmailCreateDraft",
        "driveCreateDraftDoc",
        "calendarCreateDraftEvent",
        "githubCreateDraftReview",
        "saveProfileFact",
        "addJournalEntry",
        "recallMemories",
        "scheduleTask",
        "listMySchedules",
        "cancelSchedule",
        "draftOutboundMessage",
        "delegateTask",
        "cloudExec",
        "cloudWriteFile",
        "cloudReadFile",
        "cloudExportFileToChat",
        "cloudBrowseUrl",
        "macExec",
        "macRunAgentCli",
        "firecrawlSearch",
        "firecrawlScrape",
        "firecrawlCrawlMap",
        "buildHtmlPageOrDashboard",
        "createExcalidrawDiagram",
        "generateInfographic",
      ].includes(name)
    );
    const hasPriorAssistantTurn = uiMessages.some(
      (m) => m.role === "assistant"
    );
    const baseReplySystemPrompt = systemPrompt({
      supportsTools,
      soul: effectiveSoul,
      needsOnboarding:
        !effectiveSoul &&
        session.user.type !== "guest" &&
        intentMatchedTools.length === 0 &&
        !hasPriorAssistantTurn,
      includeArtifacts: needsArtifactInstructions(requestedTools),
      includeGroundedNews: isNewsPageOrBriefingTarget({
        userText: finalUserText,
      }),
      includeWebSearch: searchLane && requestedTools.includes("webSearch"),
      includeFixtures: intentMatchedTools.includes("getFixtures"),
      includeOperatorTools: hasOperatorToolOnTurn || googleConnectedAndHealthy,
      googleConnected: googleConnectedAndHealthy,
      capabilityManifest,
      turnToolFailures: extractFailedToolsFromMessages(uiMessages),
      setupCapabilities:
        Boolean(premium) && session.user.type !== "guest"
          ? {
              googleConnected: googleConnectedAndHealthy,
              githubConnected:
                capabilityManifest?.entries.find((e) => e.id === "github")
                  ?.state === "connected_and_healthy" ||
                (isGithubConnectorEnabled() &&
                  Boolean(process.env.GITHUB_CONNECTOR_PAT?.trim())),
              firecrawlConnected: isFirecrawlConfigured(),
              memoryEnabled: isMemoryToolsEnabled(),
              routinesEnabled: isRoutinesEnabled(),
              cloudComputerConnected: isCloudComputerConfigured(),
              macBridgeConnected: isMacBridgeConfigured(),
            }
          : undefined,
      includeVisual:
        Boolean(premium) &&
        isVisualCandidateTurn(finalUserText, intentMatchedTools),
      context: activeSkill
        ? `${baseContext}\n\n${formatSkillPromptBlock(activeSkill)}`
        : baseContext,
    });
    // Continue button: the cut-off reply is the last assistant message in the
    // history; resume it without repeating what is already on screen.
    const replySystemPrompt = continueReply
      ? `${baseReplySystemPrompt}\n\nCONTINUATION: The user pressed Continue because your previous reply was cut off. Resume exactly where your previous assistant message ends, mid-sentence if needed, in the same language and format. Do not repeat, summarise or re-introduce anything already written. No preamble.`
      : baseReplySystemPrompt;
    const replyTokens = premium?.outputLimit ?? DEFAULT_REPLY_TOKENS;
    // `inferenceBudget` is the input-side compaction target; the reply
    // allowance (the model's real output ceiling) is added on top so a large
    // output allowance never squeezes the conversation history.
    const requestBudget = premium
      ? premium.inferenceBudget + replyTokens
      : FALLBACK_REQUEST_BUDGET;
    const availablePremium = [
      ...availability.models.map((model) => model.id).filter(isPremiumModel),
      ...crossProviderFallbackLanes(),
    ];
    const execution: InferenceSession = {
      ledger: createUsageLedger(session.user.id, message?.id ?? generateUUID()),
      available: [...new Set(availablePremium)],
      exposed: false,
      toolBoundary: false,
      fallbackUsed: false,
      activeModelId: isPremiumModel(chatModel) ? chatModel : undefined,
      memoryTurnState: createMemoryTurnState(explicitSavedFact),
      ...(macBridgeTarget ? { macBridgeTarget } : {}),
    };

    // Whole-turn deadline. Its abort is reported as the named `deadline` error
    // (partial text kept), not as a silent stop.
    const turnDeadline = new AbortController();
    const turnDeadlineTimer = setTimeout(
      () => turnDeadline.abort(turnDeadlineError()),
      TURN_DEADLINE_MS
    );
    turnDeadlineTimer.unref?.();
    const deadlineReached = () =>
      turnDeadline.signal.aborted && !request.signal.aborted;

    // AI SDK 7 `processUIMessageStream` re-invokes `onError` with a synthetic
    // bare `new Error(chunk.errorText)` when our emitted `{ type: "error" }`
    // chunk flows through `handleUIMessageStreamFinish`. Already named texts
    // (they carry a reference id) pass through without a second log line.
    const errorsByText = new Map<string, unknown>();
    const handleUiStreamError = (error: unknown): string => {
      if (
        error instanceof Error &&
        !(error instanceof ModelFailure) &&
        parseReplyErrorRef(error.message)
      ) {
        return error.message;
      }
      const source = deadlineReached() ? turnDeadlineError() : error;
      const safeText = safeModelError(source, finalUserText, {
        locale: uiLocale,
      });
      console.error("[chat] ui stream error", {
        ...safeErrorDiagnostic(error),
        kind: failureKind(error),
        ref: parseReplyErrorRef(safeText),
        ...(error instanceof ModelFailure && error.primaryDiagnostic
          ? { primary: error.primaryDiagnostic }
          : {}),
      });
      errorsByText.set(safeText, source);
      return safeText;
    };
    const logNamedError = (info: ReplyErrorInfo) => {
      console.error("[chat] named reply error", {
        code: info.code,
        ref: info.ref,
        partialKept: info.partialKept,
        ...(info.toolName ? { toolName: info.toolName } : {}),
        chatId: id,
      });
    };

    const stream = createUIMessageStream<ChatMessage>({
      originalMessages: isToolApprovalFlow ? uiMessages : undefined,
      execute: ({ writer: dataStream }) =>
        inferenceSession.run(execution, async () => {
          execution.onFallback = ({ fromModel, toModel }) => {
            dataStream.write({
              type: "data-turn-status",
              data: { phase: "thinking", model: toModel },
            });
            dataStream.write({
              type: "data-model-used",
              data: {
                modelId: toModel,
                modelName: getModelDisplayName(toModel),
                isFallback: true,
                fallbackFrom: fromModel,
              },
            });
          };
          const initialPhase =
            searchLane && intentMatchedTools.includes("webSearch")
              ? "searching"
              : intentMatchedTools.includes("getWeather")
                ? "weather"
                : intentMatchedTools.includes("getFixtures")
                  ? "fixtures"
                  : intentMatchedTools.length > 0
                    ? "tool"
                    : "thinking";
          dataStream.write({
            type: "data-turn-status",
            data: { phase: initialPhase, model: chatModel },
          });
          dataStream.write({
            type: "data-model-used",
            data: {
              modelId: chatModel,
              modelName: getModelDisplayName(chatModel),
              isFallback: Boolean(unavailableChoice),
              ...(unavailableChoice
                ? {
                    fallbackFrom: unavailableChoice.fallbackFrom,
                    unavailableReason: unavailableChoice.reason,
                  }
                : {}),
              escalated: turnEscalation.escalated,
              effort: effectiveReasoningEffort,
            },
          });
          const askedUnavailable = detectAskedUnavailableModel(
            finalUserText,
            catalogAvailability
          );
          if (askedUnavailable?.reason && askedUnavailable.connectHref) {
            dataStream.write({
              type: "data-model-connect",
              data: {
                modelId: askedUnavailable.id,
                modelName: askedUnavailable.label.en,
                reason: askedUnavailable.reason,
                connectHref: askedUnavailable.connectHref,
              },
            });
          }
          if (threadSummary.record?.summaryText) {
            dataStream.write({
              type: "data-earlier-summary",
              data: threadSummary.record.summaryText,
            });
          }
          if (explicitSavedFact) {
            const memCallId = `mem-${explicitSavedFact.id.slice(0, 12)}`;
            dataStream.write({
              type: "tool-input-available",
              toolCallId: memCallId,
              toolName: "saveProfileFact",
              input: {
                category: explicitSavedFact.category,
                key: explicitSavedFact.key,
                value: explicitSavedFact.value,
                sharedAcrossBots: true,
              },
              providerExecuted: true,
            });
            dataStream.write({
              type: "tool-output-available",
              toolCallId: memCallId,
              output: {
                saved: true,
                fact: explicitSavedFact,
              },
              providerExecuted: true,
            });
          } else if (explicitRemember?.kind === "sensitive_blocked") {
            const warnCallId = `mem-warn-${generateId().slice(0, 8)}`;
            dataStream.write({
              type: "tool-input-available",
              toolCallId: warnCallId,
              toolName: "saveProfileFact",
              input: { category: "rules", key: "blocked", value: "" },
              providerExecuted: true,
            });
            dataStream.write({
              type: "tool-output-available",
              toolCallId: warnCallId,
              output: {
                saved: false,
                skippedSensitive: true,
                reason: explicitRemember.reason,
                warning:
                  "Passwords, card numbers, and street addresses are never stored in memory.",
              },
              providerExecuted: true,
            });
          }
          const attachmentPrep = await prepareMessagesWithAttachments({
            messages: sanitizeToolCallIds(dropWebSearchHistory(uiMessages)),
            userId: session.user.id,
            visionEnabled: capabilities?.vision === true,
          });
          const localTools = {
            demoInbox,
            getWeather: getWeather({ home: homeLocation }),
            getFixtures: getFixtures({
              now: () => requestNow,
              footballDataKey: process.env.FOOTBALL_DATA_API_KEY ?? null,
              timeZone: requestTimeZone ?? homeLocation?.timeZone ?? null,
              locale: textLocale(finalUserText),
            }),
            getCurrentTime: getCurrentTime({
              defaultTimeZone:
                requestTimeZone ?? homeLocation?.timeZone ?? null,
            }),
            createDocument: createDocument({
              session,
              dataStream,
              modelId: chatModel,
            }),
            editDocument: editDocument({ dataStream, session }),
            updateDocument: updateDocument({
              session,
              dataStream,
              modelId: chatModel,
            }),
            requestSuggestions: requestSuggestions({
              session,
              dataStream,
              modelId: chatModel,
            }),
            ...(searchLane ? { webSearch: webSearch() } : {}),
            askUserQuestion,
            listMySchedules: listMySchedules({ session }),
            cancelSchedule: cancelSchedule({ session }),
            ...(session.user.type !== "guest"
              ? (() => {
                  const hasPriorConnectorReads = uiMessages.some((m) =>
                    m.parts.some(
                      (p) =>
                        (p.type as string) === "tool-gmailReadMessages" ||
                        (p.type as string) === "tool-driveReadFiles" ||
                        (p.type as string) === "tool-calendarReadEvents" ||
                        (p.type as string) === "tool-githubReadPullRequests" ||
                        (p.type as string) === "tool-cloudBrowseUrl" ||
                        (p.type as string) === "tool-firecrawlSearch" ||
                        (p.type as string) === "tool-firecrawlScrape" ||
                        (p.type as string) === "tool-firecrawlCrawlMap"
                    )
                  );
                  const hasUntrusted =
                    intentMatchedTools.includes("webSearch") ||
                    intentMatchedTools.includes("firecrawlSearch") ||
                    intentMatchedTools.includes("firecrawlScrape") ||
                    intentMatchedTools.includes("firecrawlCrawlMap") ||
                    intentMatchedTools.includes("gmailReadMessages") ||
                    intentMatchedTools.includes("driveReadFiles") ||
                    intentMatchedTools.includes("calendarReadEvents") ||
                    intentMatchedTools.includes("githubReadPullRequests") ||
                    intentMatchedTools.includes("cloudBrowseUrl") ||
                    attachmentPrep.hasUntrustedAttachment ||
                    hasPriorConnectorReads;

                  const calGithub = createCalendarAndGithubTools({
                    userId: session.user.id,
                    hasUntrustedContext: hasUntrusted,
                  });

                  return {
                    setSoul: setSoul({ userId: session.user.id }),
                    setHomeLocation: setHomeLocation({
                      userId: session.user.id,
                    }),
                    draftOutboundMessage: draftOutboundMessage({
                      hasUntrustedContext: hasUntrusted,
                    }),
                    delegateTask: createDelegateTaskTool({
                      userId: session.user.id,
                      hasUntrustedContext: hasUntrusted,
                      chatId: id,
                      locale: uiLocale,
                      // A task inherits this chat's model unless named.
                      defaultModelId: savedModelId,
                      defaultEffort: savedEffort,
                    }),
                    ...createCloudComputerTools({
                      userId: session.user.id,
                      hasUntrustedContext: hasUntrusted,
                    }),
                    ...createMacBridgeTools({
                      userId: session.user.id,
                      hasUntrustedContext: hasUntrusted,
                    }),
                    ...createFirecrawlTools(),
                    ...createVisualStudioTools({
                      userId: session.user.id,
                      ledger: execution.ledger,
                      saveHtmlDocument: async (doc) => {
                        await saveDocument({
                          ...doc,
                          kind: "html",
                          userId: session.user.id,
                        });
                      },
                    }),
                    createExcalidrawDiagram: createExcalidrawDiagramTool(),
                    ...(isRoutinesEnabled()
                      ? { scheduleTask: scheduleTask({ session }) }
                      : {}),
                    ...(isMemoryToolsEnabled()
                      ? (() => {
                          const mem = createMemoryTools({
                            userId: session.user.id,
                            store: memoryStore ?? createPostgresMemoryStore(),
                            alreadySavedFact: explicitSavedFact,
                            dedupePerTurn: true,
                            turnState: execution.memoryTurnState,
                          });
                          return explicitSavedFact ||
                            explicitRemember?.kind === "sensitive_blocked"
                            ? { recallMemories: mem.recallMemories }
                            : mem;
                        })()
                      : {}),
                    ...(isGoogleConnectorsEnabled()
                      ? {
                          ...createGoogleConnectorTools({
                            userId: session.user.id,
                            hasUntrustedContext: hasUntrusted,
                          }),
                          calendarReadEvents: calGithub.calendarReadEvents,
                          calendarCreateDraftEvent:
                            calGithub.calendarCreateDraftEvent,
                        }
                      : {}),
                    ...(isGithubConnectorEnabled()
                      ? {
                          githubReadPullRequests:
                            calGithub.githubReadPullRequests,
                          githubCreateDraftReview:
                            calGithub.githubCreateDraftReview,
                        }
                      : {}),
                    // Phase 4 real sends: hard floor, always a card.
                    ...(isConnectorSendsEnabled()
                      ? createSendTools({ userId: session.user.id })
                      : {}),
                    ...(isMediaStudioEnabled()
                      ? createMediaTools({
                          userId: session.user.id,
                          ledger: execution.ledger,
                          dataStream,
                          hasUntrustedContext: hasUntrusted,
                          background: (work) => after(work),
                        })
                      : {}),
                  };
                })()
              : {}),
          };

          // Only reviewed local tools are available. External integrations stay disconnected.
          const turnHasUntrustedContext =
            intentMatchedTools.includes("webSearch") ||
            intentMatchedTools.includes("firecrawlSearch") ||
            intentMatchedTools.includes("firecrawlScrape") ||
            intentMatchedTools.includes("firecrawlCrawlMap") ||
            intentMatchedTools.includes("gmailReadMessages") ||
            intentMatchedTools.includes("driveReadFiles") ||
            intentMatchedTools.includes("calendarReadEvents") ||
            intentMatchedTools.includes("githubReadPullRequests") ||
            intentMatchedTools.includes("cloudBrowseUrl") ||
            attachmentPrep.hasUntrustedAttachment ||
            uiMessages.some((m) =>
              m.parts.some(
                (p) =>
                  (p.type as string) === "tool-gmailReadMessages" ||
                  (p.type as string) === "tool-driveReadFiles" ||
                  (p.type as string) === "tool-calendarReadEvents" ||
                  (p.type as string) === "tool-githubReadPullRequests" ||
                  (p.type as string) === "tool-cloudBrowseUrl" ||
                  (p.type as string) === "tool-firecrawlSearch" ||
                  (p.type as string) === "tool-firecrawlScrape" ||
                  (p.type as string) === "tool-firecrawlCrawlMap"
              )
            );
          const tools =
            session.user.type !== "guest"
              ? applyOwnerPoliciesToToolSet(localTools, {
                  userId: session.user.id,
                  chatId: id,
                  approvalMode: ownerApprovalSettings.approvalMode,
                  rules: ownerToolRules,
                  hasUntrustedContext: turnHasUntrustedContext,
                  untrustedSources: turnHasUntrustedContext
                    ? untrustedSourcesForTurn({
                        toolNames: [
                          ...intentMatchedTools,
                          ...uiMessages.flatMap((m) =>
                            m.parts
                              .map((p) => String(p.type))
                              .filter((t) => t.startsWith("tool-"))
                              .map((t) => t.slice(5))
                          ),
                        ],
                        hasUntrustedAttachment:
                          attachmentPrep.hasUntrustedAttachment,
                      })
                    : [],
                  ownerMessages: ownerMessagesFrom(uiMessages),
                  approvalOrigin: { origin: "chat", originId: id },
                  reviewer: createProductionReviewer(),
                })
              : localTools;
          // If explicit "remember this: ..." was already handled deterministically above,
          // remove saveProfileFact and addJournalEntry from activeTools on this turn so we don't render two cards.
          const activeTools = requestedTools.filter(
            (name) =>
              name in tools &&
              !(
                (explicitSavedFact ||
                  explicitRemember?.kind === "sensitive_blocked") &&
                (name === "saveProfileFact" || name === "addJournalEntry")
              )
          ) as Array<keyof typeof tools>;
          const toolSchemaTokens = await estimateToolSchemaTokens(
            tools,
            activeTools
          );
          const convertedMessages = await convertToModelMessages(
            attachmentPrep.messages,
            { tools, ignoreIncompleteToolCalls: true }
          );
          // Shrinks old tool results to fit; throws ContextBudgetError only
          // when even fully trimmed messages cannot fit.
          const prepared = budgetWithToolTrimming({
            messages: convertedMessages,
            system: replySystemPrompt,
            toolCount: activeTools.length,
            toolSchemaTokens,
            maxOutputTokens: replyTokens,
            requestBudget,
          });
          let stepStartedAtMs = Date.now();
          let emittedTaskStepIndex = 0;
          const stepLabels: Record<string, string> = {
            gmailReadMessages: "Checked Gmail inbox",
            gmailCreateDraft: "Prepared Gmail draft",
            calendarReadEvents: "Checked Google Calendar",
            calendarCreateDraftEvent: "Prepared Calendar draft",
            driveReadFiles: "Searched Google Drive",
            driveCreateDraftDoc: "Prepared Google Drive draft",
            githubReadPullRequests: "Checked GitHub pull requests",
            githubCreateDraftReview: "Prepared GitHub PR review draft",
            recallMemories: "Recalled durable memories",
            saveProfileFact: "Saved fact to memory",
            addJournalEntry: "Logged journal note",
            delegateTask: "Dispatched background task",
            cloudExec: "Ran command on Cloud Computer",
            cloudWriteFile: "Wrote file to /workspace",
            cloudReadFile: "Read file from /workspace",
            cloudExportFileToChat: "Exported /workspace file to chat",
            cloudBrowseUrl: "Opened URL in Cloud Browser",
            macExec: "Ran command on Mac mini (tmux)",
            macRunAgentCli: "Ran coding CLI on Mac mini worktree",
            listMySchedules: "Checked scheduled routines",
            scheduleTask: "Scheduled recurring routine",
            cancelSchedule: "Cancelled routine",
            getWeather: "Fetched weather forecast",
            getFixtures: "Checked match fixtures",
            firecrawlSearch: "Searched web via Firecrawl",
            firecrawlScrape: "Scraped page to Markdown via Firecrawl",
            firecrawlCrawlMap: "Mapped/crawled site via Firecrawl",
            buildHtmlPageOrDashboard: "Built HTML page / ECharts dashboard",
            createExcalidrawDiagram: "Created interactive Excalidraw diagram",
            generateInfographic: "Rendered infographic PNG on Cloud Computer",
          };
          // Multi-step agent loop: 0 tools = 1 step; quick single lookup = 3 steps;
          // webSearch or operator/multi-tool turns = bounded 8-step agent loop
          // (MAX_AGENT_STEPS). The last allowed step is always text-only.
          const maxSteps =
            activeTools.length === 0
              ? 1
              : hasOperatorToolOnTurn ||
                  activeTools.length > 1 ||
                  activeTools.includes("webSearch")
                ? MAX_AGENT_STEPS
                : 3;
          const result = streamText({
            model: getLanguageModel(chatModel),
            instructions: replySystemPrompt,
            messages: prepared.messages,
            stopWhen: isStepCount(maxSteps),
            maxOutputTokens: replyTokens,
            maxRetries: 0,
            // Log safe structured diagnostics only — never upstream request/response bodies, URLs, or secrets.
            onError: ({ error }) => {
              console.error("[chat] stream error", {
                ...safeErrorDiagnostic(error),
                kind: failureKind(error),
                ...(error instanceof ModelFailure && error.primaryDiagnostic
                  ? { primary: error.primaryDiagnostic }
                  : {}),
              });
            },
            abortSignal: AbortSignal.any([request.signal, turnDeadline.signal]),
            activeTools,
            prepareStep: ({ messages: stepMessages, stepNumber }) => {
              stepStartedAtMs = Date.now();
              // Circuit breaker + step cap, counted on the untrimmed messages.
              const plan = planAgentStep({
                messages: stepMessages,
                stepNumber,
                maxSteps,
                activeTools,
              });
              if (plan.textOnly || plan.disabledTools.length > 0) {
                console.warn("[chat] agent loop guard", {
                  stepNumber,
                  reason: plan.reason ?? "tool_disabled",
                  disabledTools: plan.disabledTools,
                });
              }
              const next = budgetWithToolTrimming({
                messages: stepMessages,
                system: replySystemPrompt,
                toolCount: plan.activeTools.length,
                toolSchemaTokens: plan.textOnly ? 0 : toolSchemaTokens,
                maxOutputTokens: replyTokens,
                requestBudget,
              });
              const stepToolFailures =
                stepNumber > 0
                  ? extractFailedToolsFromModelMessages(stepMessages)
                  : [];
              const extra = [
                stepToolFailures.length > 0
                  ? formatTurnToolFailuresBlock(stepToolFailures)
                  : "",
                plan.note,
              ].filter(Boolean);
              return {
                messages: next.messages,
                ...(extra.length > 0
                  ? {
                      instructions: `${replySystemPrompt}\n\n${extra.join("\n\n")}`,
                    }
                  : {}),
                ...(plan.textOnly
                  ? { activeTools: [], toolChoice: "none" as const }
                  : plan.disabledTools.length > 0
                    ? { activeTools: plan.activeTools }
                    : {}),
              };
            },
            onStepFinish: ({ toolCalls }) => {
              if (!toolCalls || toolCalls.length === 0) {
                return;
              }
              const elapsedMs = Math.max(1, Date.now() - stepStartedAtMs);
              for (const tc of toolCalls) {
                if (tc.toolName === "webSearch") {
                  continue;
                }
                emittedTaskStepIndex += 1;
                dataStream.write({
                  type: "data-task-step",
                  data: {
                    stepIndex: emittedTaskStepIndex,
                    label: stepLabels[tc.toolName] ?? `Ran ${tc.toolName}`,
                    toolName: tc.toolName,
                    status: "done",
                    elapsedMs,
                  },
                });
              }
            },
            providerOptions: {
              openai: { reasoningEffort: effectiveReasoningEffort },
            },
            tools,
            telemetry: {
              isEnabled: isProductionEnvironment,
              recordInputs: false,
              recordOutputs: false,
              functionId: "stream-text",
            },
          });

          let primaryOutcome: UIMessageStreamOutcome | null = null;
          dataStream.merge(
            toUIMessageStream<typeof tools, ChatMessage>({
              stream: result.stream,
              onEnd: ({ outcome }) => {
                primaryOutcome = outcome;
              },
              sendReasoning: false,
              onError: handleUiStreamError,
            })
              .pipeThrough(
                createMultiSearchRecoveryStream({
                  userText: finalUserText,
                  synthesize: ({ prompt }) => {
                    if (request.signal.aborted) {
                      return (async function* empty() {
                        /* request already cancelled by client */
                      })();
                    }
                    const synthSession = {
                      ...execution,
                      exposed: false,
                      toolBoundary: false,
                    };
                    return inferenceSession.run(synthSession, () => {
                      const synthResult = streamText({
                        model: getLanguageModel(chatModel),
                        instructions: replySystemPrompt,
                        prompt,
                        maxOutputTokens: Math.min(replyTokens, 2048),
                        maxRetries: 0,
                        providerOptions: {
                          openai: { reasoningEffort: effectiveReasoningEffort },
                        },
                        onError: ({ error }) => {
                          console.error("[chat] synthesis stream error", {
                            ...safeErrorDiagnostic(error),
                            kind: failureKind(error),
                          });
                        },
                        abortSignal: AbortSignal.any([
                          request.signal,
                          AbortSignal.timeout(25_000),
                        ]),
                      });
                      return synthResult.textStream;
                    });
                  },
                  onFinalize: (recovered) => {
                    dataStream.setOutcome(
                      recovered
                        ? { status: "completed" }
                        : (primaryOutcome ?? { status: "completed" })
                    );
                  },
                })
              )
              .pipeThrough(
                safeUIStream(finalUserText, {
                  locale: uiLocale,
                  errorFor: (text) => errorsByText.get(text),
                  deadlineReached,
                  onNamedError: logNamedError,
                })
              )
          );

          if (newChatTitle) {
            dataStream.write({ type: "data-chat-title", data: newChatTitle });
          }
        }),
      generateId: () => replacementReplyId ?? generateUUID(),
      onEnd: async ({ responseMessage, outcome, isAborted, isCancelled }) => {
        clearTimeout(turnDeadlineTimer);
        try {
          await persistUserTurnPromise;
          const reply = replyForStorage(
            responseMessage,
            outcome.status === "completed" && !isAborted && !isCancelled
          );
          if (!reply) {
            return;
          }
          const resolvedModelId = execution.activeModelId ?? chatModel;
          const dedupedParts = dedupeAssistantMemoryParts(reply.parts);
          const ensuredModelParts = [
            ...dedupedParts.filter((p) => p.type !== "data-model-used"),
            {
              type: "data-model-used" as const,
              data: {
                modelId: resolvedModelId,
                modelName: getModelDisplayName(resolvedModelId),
                isFallback:
                  execution.fallbackUsed || Boolean(unavailableChoice),
                ...(execution.fallbackUsed
                  ? { fallbackFrom: chatModel }
                  : unavailableChoice
                    ? {
                        fallbackFrom: unavailableChoice.fallbackFrom,
                        unavailableReason: unavailableChoice.reason,
                      }
                    : {}),
                escalated: turnEscalation.escalated,
                effort: effectiveReasoningEffort,
              },
            },
          ];
          const withVisual = attachOpenUiPart(
            { ...reply, parts: ensuredModelParts },
            resolvedModelId
          );
          const saved = messagesFromDb.find((m) => m.id === withVisual.id);
          if (saved) {
            await updateMessage({ id: withVisual.id, parts: withVisual.parts });
          } else {
            await saveMessages({
              messages: [
                {
                  id: withVisual.id,
                  role: withVisual.role,
                  parts: withVisual.parts,
                  createdAt: new Date(),
                  attachments: [],
                  chatId: id,
                },
              ],
            });
          }
        } finally {
          await releaseLock?.();
        }
      },
      onError: handleUiStreamError,
    });

    streamOwnsLock = true;
    const hasRedisStreamResume = Boolean(process.env.REDIS_URL?.trim());
    return createUIMessageStreamResponse({
      stream,
      ...(hasRedisStreamResume
        ? {
            async consumeSseStream({ stream: sseStream }) {
              try {
                const streamContext = getStreamContext();
                if (!streamContext) {
                  await sseStream.cancel().catch(() => undefined);
                  return;
                }
                const streamId = generateId();
                await createStreamId({ streamId, chatId: id });
                await streamContext.createNewResumableStream(
                  streamId,
                  () => sseStream
                );
              } catch (_) {
                await sseStream.cancel().catch(() => undefined);
              }
            },
          }
        : {}),
    });
  } catch (error) {
    const vercelId = request.headers.get("x-vercel-id");

    if (error instanceof ChatbotError) {
      return error.toResponse();
    }

    console.error("Chat request failed", {
      vercelId,
      ...safeErrorDiagnostic(error),
    });
    return new ChatbotError("offline:chat").toResponse();
  } finally {
    if (!streamOwnsLock) {
      await releaseLock?.();
    }
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");

  if (!id) {
    return new ChatbotError("bad_request:api").toResponse();
  }

  const session = await auth();

  if (!isOwnerSession(session)) {
    return new ChatbotError("unauthorized:chat").toResponse();
  }

  const chat = await getChatById({ id });

  if (chat?.userId !== session.user.id) {
    return new ChatbotError("forbidden:chat").toResponse();
  }

  const deletedChat = await deleteChatById({ id });

  return Response.json(deletedChat, { status: 200 });
}
