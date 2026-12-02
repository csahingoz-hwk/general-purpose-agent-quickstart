import "server-only";
import { generateText, isStepCount, type ModelMessage, type ToolSet } from "ai";
import { selectToolsWithRanking } from "@/lib/ai/context/select-tools";
import { resolveTurnModelAndEffort } from "@/lib/ai/escalation";
import { assertChatModelAllowed } from "@/lib/ai/google-models";
import { getRequestModelAvailability } from "@/lib/ai/model-runtime";
import { systemPrompt } from "@/lib/ai/prompts";
import { getLanguageModel } from "@/lib/ai/providers";
import {
  crossProviderFallbackLanes,
  HYDROGEN,
  isPremiumModel,
} from "@/lib/ai/routing/catalog";
import { createUsageLedger } from "@/lib/ai/routing/ledger";
import {
  type InferenceSession,
  inferenceSession,
} from "@/lib/ai/routing/session";
import { createDelegateTaskTool } from "@/lib/ai/tools/delegate-task";
import { createMemoryTurnState } from "@/lib/ai/tools/memory-tools";
import {
  buildCoreSharedTools,
  LONDON_FALLBACK_HOME,
} from "@/lib/ai/tools/shared-registry";
import {
  BUILT_IN_TEAMMATES,
  composeTeammateSoul,
  createPostgresBotRosterStore,
  filterFactsForBot,
} from "@/lib/bots/roster";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import {
  getMessagesByChatId,
  getUserHomeLocation,
  getUserSoul,
  saveMessages,
} from "@/lib/db/queries";
import {
  buildGroupedMemoryPromptBlock,
  isAllowedShortKornFerryContextFact,
} from "@/lib/memory/bulk-import";
import { createPostgresMemoryStore } from "@/lib/memory/store";
import {
  applyOwnerPoliciesToToolSet,
  createPostgresApprovalPreferencesStore,
  createPostgresExecutionJournalStore,
} from "@/lib/safety/approval-preferences";
import { dispatchTask } from "@/lib/tasks/executor-runtime";
import {
  deliverTaskResultInProduction,
  ensureOwnerChat,
} from "@/lib/tasks/results-runtime";
import {
  type BackgroundTaskRecord,
  createPostgresTaskStore,
} from "@/lib/tasks/runner";
import { resolveTaskRuntime } from "@/lib/tasks/runtime";
import { createTaskWebSearchTool } from "@/lib/tasks/task-tools";
import { sendTelegramText } from "@/lib/telegram-hardened";
import { contextBlock } from "@/lib/temporal";
import type { ChatMessage } from "@/lib/types";
import type { UiLocale } from "@/lib/ui-copy";
import type {
  ConversationRole,
  TelegramAssistantTurnResult,
  TelegramConversationDeps,
} from "./conversation";

/** The owner's default bot on Telegram (no per-chat bot picker there). */
const TELEGRAM_DEFAULT_BOT_SLUG = "chief-of-staff";
const HISTORY_TURNS = 20;

function log(event: string, fields: Record<string, unknown>) {
  console.info(`[telegram] ${event}`, fields);
}

function textOfParts(parts: unknown): string {
  if (!Array.isArray(parts)) {
    return "";
  }
  return parts
    .map((p) =>
      p && typeof p === "object" && (p as { type?: string }).type === "text"
        ? String((p as { text?: string }).text ?? "")
        : ""
    )
    .join("")
    .trim();
}

async function loadHistory(
  chatId: string
): Promise<Array<{ role: ConversationRole; text: string }>> {
  const rows = await getMessagesByChatId({ id: chatId });
  return rows
    .filter((r) => r.role === "user" || r.role === "assistant")
    .map((r) => ({
      role: r.role as ConversationRole,
      text: textOfParts(r.parts),
    }))
    .filter((r) => r.text)
    .slice(-HISTORY_TURNS);
}

/**
 * One assistant turn with the web chat's pieces: the owner's model routing
 * (default model of the default bot → Hydrogen/Neon escalation), the shared
 * tool registry with owner approval policies and the execution journal, web
 * search, memory, soul + bot persona, and `delegateTask` for background work
 * (origin `telegram`, results come back to this conversation).
 */
async function runAssistantTurn(opts: {
  userId: string;
  chatId: string;
  text: string;
  history: Array<{ role: ConversationRole; text: string }>;
  locale: UiLocale;
  abortSignal: AbortSignal;
}): Promise<TelegramAssistantTurnResult> {
  const prefs = createPostgresApprovalPreferencesStore();
  const memoryStore = createPostgresMemoryStore();
  const roster = createPostgresBotRosterStore();
  const [availability, settings, rules, home, soul, facts, journal, bot] =
    await Promise.all([
      getRequestModelAvailability(),
      prefs.getSettings(opts.userId).catch(() => null),
      prefs.listToolRules(opts.userId).catch(() => []),
      getUserHomeLocation({ userId: opts.userId }).catch(() => null),
      getUserSoul({ userId: opts.userId }).catch(() => null),
      memoryStore.listProfileFacts({ userId: opts.userId }).catch(() => []),
      memoryStore
        .listJournalEntries({ userId: opts.userId, limit: 20 })
        .catch(() => []),
      roster
        .getBotBySlug(opts.userId, TELEGRAM_DEFAULT_BOT_SLUG)
        .catch(
          () =>
            BUILT_IN_TEAMMATES.find(
              (b) => b.slug === TELEGRAM_DEFAULT_BOT_SLUG
            ) ?? null
        ),
    ]);
  if (availability.status !== "ready") {
    throw new Error("model_setup_unavailable");
  }

  const history: ChatMessage[] = [
    ...opts.history.map((h, i) => ({
      id: `h-${i}`,
      role: h.role,
      parts: [{ type: "text" as const, text: h.text }],
    })),
    {
      id: "current",
      role: "user" as const,
      parts: [{ type: "text" as const, text: opts.text }],
    },
  ] as ChatMessage[];
  const { activeTools: selected } = selectToolsWithRanking(
    history,
    true,
    true,
    { googleConnectedAndHealthy: true }
  );

  const availableIds = availability.models.map((m) => m.id);
  const preferred =
    bot?.defaultModel && availableIds.includes(bot.defaultModel)
      ? bot.defaultModel
      : ("defaultModelId" in availability && availability.defaultModelId) ||
        HYDROGEN;
  const routed = resolveTurnModelAndEffort({
    selectedModelId: preferred,
    availableModelIds: availableIds,
    userText: opts.text,
    requestedTools: selected,
  });
  const modelId = assertChatModelAllowed(routed.modelId);

  const homeLocation = home ?? LONDON_FALLBACK_HOME;
  const hasUntrustedContext =
    selected.includes("gmailReadMessages") ||
    selected.includes("calendarReadEvents") ||
    selected.includes("driveReadFiles");
  const shared = buildCoreSharedTools({
    userId: opts.userId,
    homeLocation,
    defaultTimeZone: homeLocation.timeZone ?? null,
    locale: opts.locale,
    hasUntrustedContext,
    memoryStore,
  }) as Record<string, unknown>;
  const tools: Record<string, unknown> = {
    ...shared,
    searchWeb: createTaskWebSearchTool(),
    delegateTask: createDelegateTaskTool({
      userId: opts.userId,
      chatId: opts.chatId,
      locale: opts.locale,
      origin: "telegram",
      hasUntrustedContext,
    }),
  };
  const governed = applyOwnerPoliciesToToolSet(tools, {
    userId: opts.userId,
    chatId: opts.chatId,
    approvalMode: settings?.approvalMode ?? "ask_every_time",
    rules,
    hasUntrustedContext,
    journalStore: createPostgresExecutionJournalStore(),
  }) as ToolSet;
  const activeTools = [
    ...new Set([
      ...selected.filter((n) => n in governed),
      "searchWeb",
      "delegateTask",
      "getCurrentTime",
    ]),
  ].filter((n) => n in governed);

  const safeFacts = filterFactsForBot(facts, bot?.slug ?? null).filter(
    (f) =>
      !containsRestrictedWorkData(`${f.key} ${f.value}`) ||
      isAllowedShortKornFerryContextFact(f.value)
  );
  const instructions = `${systemPrompt({
    supportsTools: true,
    soul: composeTeammateSoul(soul, bot),
    includeArtifacts: false,
    includeOperatorTools: true,
    googleConnected: true,
    context: [
      contextBlock({
        now: new Date(),
        timeZone: homeLocation.timeZone ?? null,
        home: homeLocation,
      }),
      buildGroupedMemoryPromptBlock(safeFacts, opts.text, {
        maxFacts: 60,
        maxChars: 4500,
        journalEntries: journal,
      }),
    ]
      .filter(Boolean)
      .join("\n\n"),
  })}\n\n## Telegram Output Rule\nThis reply is sent as a Telegram message. Answer in the language of the owner's last message (${opts.locale === "tr" ? "Turkish" : "English"}). Plain text: no tables, no HTML, no Markdown headings; short paragraphs and simple lists are fine. If the request needs long research or many steps, call delegateTask and say you'll report back.`;

  const messages: ModelMessage[] = history.map((m) => ({
    role: m.role as "user" | "assistant",
    content: textOfParts(m.parts),
  }));

  const execution: InferenceSession = {
    ledger: createUsageLedger(opts.userId, crypto.randomUUID()),
    // Phase 5: the same backup lanes as the chat route (Copilot, Mac mini).
    available: [
      ...new Set([
        ...availableIds.filter(isPremiumModel),
        ...crossProviderFallbackLanes(),
      ]),
    ],
    exposed: false,
    toolBoundary: false,
    fallbackUsed: false,
    activeModelId: isPremiumModel(modelId) ? modelId : undefined,
    memoryTurnState: createMemoryTurnState(),
  };
  const run = await inferenceSession.run(execution, () =>
    generateText({
      model: getLanguageModel(modelId),
      instructions,
      messages,
      tools: governed,
      activeTools,
      stopWhen: isStepCount(8),
      maxRetries: 0,
      abortSignal: opts.abortSignal,
      providerOptions: {
        openai: { reasoningEffort: routed.reasoningEffort },
      },
    })
  );

  let pendingApproval = false;
  const startedTaskIds: string[] = [];
  const approvalTaskIds: string[] = [];
  for (const step of run.steps ?? []) {
    const answered = new Set((step.toolResults ?? []).map((r) => r.toolCallId));
    for (const call of step.toolCalls ?? []) {
      if (!answered.has(call.toolCallId)) {
        pendingApproval = true;
      }
    }
    for (const r of step.toolResults ?? []) {
      if (r.toolName !== "delegateTask") {
        continue;
      }
      const out = r.output as {
        task?: BackgroundTaskRecord;
        status?: string;
      };
      if (out?.task?.id && out.status !== "failed") {
        startedTaskIds.push(out.task.id);
        if (out.status === "awaiting_approval") {
          // Paused at creation (never reached the executor): send the
          // approve / deny buttons now through results-back.
          approvalTaskIds.push(out.task.id);
          await deliverTaskResultInProduction(out.task).catch(() => null);
        }
      }
    }
  }
  log("turn", {
    model: modelId,
    escalated: routed.escalated,
    steps: run.steps?.length ?? 0,
    pendingApproval,
    tasks: startedTaskIds.length,
  });
  return {
    text: run.text ?? "",
    pendingApproval,
    startedTaskIds,
    approvalTaskIds,
  };
}

export function createProductionTelegramConversationDeps(): TelegramConversationDeps {
  const store = createPostgresTaskStore();
  return {
    ensureConversationChat: ({ chatId, userId, title }) =>
      ensureOwnerChat({ id: chatId, userId, title }),
    loadHistory,
    saveMessage: async ({ chatId, messageId, role, text }) => {
      await saveMessages({
        messages: [
          {
            id: messageId,
            chatId,
            role,
            parts: [{ type: "text", text }],
            attachments: [],
            createdAt: new Date(),
          },
        ],
      });
    },
    runAssistantTurn,
    startBackgroundTask: async ({ userId, chatId, text }) => {
      const task = await store.enqueueTask({
        userId,
        kind: "executor",
        title: `[Telegram] ${text.replace(/\s+/g, " ").slice(0, 80)}`,
        prompt: text,
        riskLevel: "medium",
        chatId,
        origin: "telegram",
        runtime: resolveTaskRuntime({ kind: "executor", prompt: text }),
      });
      await dispatchTask(task).catch(() => null);
      return { id: task.id };
    },
    send: ({ chatId, text }) => sendTelegramText({ chatId, text }),
    log,
  };
}
