import assert from "node:assert/strict";
import { test } from "node:test";
import { tool } from "ai";
import { z } from "zod";
import { createInMemoryEventRoutineStore } from "../../lib/routines/event-routines";
import { createInMemoryExecutionJournalStore } from "../../lib/safety/approval-preferences";
import { runBrowserSubagentTask } from "../../lib/subagents/browser-agent";
import { runWorktreeCoderTask } from "../../lib/subagents/worktree-coder";
import { type RunModelStep, runTaskSlice } from "../../lib/tasks/executor";
import {
  deliverTaskResult,
  formatTaskResultMessage,
  type ResultDeliveryDeps,
  resultKey,
  resultMessageId,
  taskResultsChatId,
} from "../../lib/tasks/results";
import {
  type BackgroundTaskRecord,
  createInMemoryTaskStore,
} from "../../lib/tasks/runner";
import {
  runTelegramConversationTurn,
  type TelegramConversationDeps,
  telegramConversationChatId,
} from "../../lib/telegram/conversation";
import {
  buildTaskApprovalButtons,
  chunkTelegramText,
  handleHardenedTelegramUpdate,
  sendTelegramText,
  TELEGRAM_MAX_MESSAGE_CHARS,
  verifyTelegramApprovalCallback,
} from "../../lib/telegram-hardened";
import { getCopy } from "../../lib/ui-copy";

const OWNER = "11111111-1111-4111-8111-111111111111";
const SECRET = "0123456789abcdef0123456789abcdef-hmac";
const TG_CHAT = "123456";

// ---------------------------------------------------------------------------
// Mock Telegram Bot API (no real api.telegram.org call is ever made)
// ---------------------------------------------------------------------------

function mockTelegramApi() {
  const sent: Array<{
    url: string;
    chat_id: string;
    text: string;
    reply_markup?: { inline_keyboard: Array<Array<{ callback_data: string }>> };
  }> = [];
  const fetchImpl: typeof fetch = (url, init) => {
    const u = String(url);
    if (!u.startsWith("https://telegram.mock/bot")) {
      throw new Error("only the mocked Telegram API may be called");
    }
    sent.push({ url: u, ...JSON.parse(String(init?.body)) });
    return Promise.resolve(Response.json({ ok: true, result: {} }));
  };
  const send = (opts: {
    chatId: string;
    text: string;
    buttons?: Parameters<typeof sendTelegramText>[0]["buttons"];
  }) =>
    sendTelegramText({
      ...opts,
      token: "test-bot-token",
      apiBase: "https://telegram.mock",
      fetchImpl,
    });
  return { sent, send };
}

function resultDeps(overrides?: Partial<ResultDeliveryDeps>) {
  const tg = mockTelegramApi();
  const messages: Array<{ chatId: string; messageId: string; text: string }> =
    [];
  const deps: ResultDeliveryDeps = {
    journal: createInMemoryExecutionJournalStore(),
    bootId: "boot-1",
    locale: () => "en",
    appBaseUrl: "https://assistant.example.com",
    resolveChatId: (task) =>
      Promise.resolve(task.chatId ?? taskResultsChatId(task.userId)),
    saveAssistantMessage: (m) => {
      if (messages.some((x) => x.messageId === m.messageId)) {
        throw new Error("duplicate primary key");
      }
      messages.push(m);
      return Promise.resolve();
    },
    getOwnerTelegramChatId: () => Promise.resolve(TG_CHAT),
    sendTelegram: tg.send,
    approvalButtons: (task) =>
      buildTaskApprovalButtons({
        task,
        secret: SECRET,
        labels: { approve: "Approve", deny: "Deny" },
      }),
    ...overrides,
  };
  return { deps, messages, tg };
}

async function finishedTask(
  status: "succeeded" | "failed" | "awaiting_approval",
  extra?: Partial<BackgroundTaskRecord>
): Promise<BackgroundTaskRecord> {
  const store = createInMemoryTaskStore();
  const task = await store.enqueueTask({
    userId: OWNER,
    title: "Morning brief",
    prompt: "Summarise my day",
    chatId: extra?.chatId ?? null,
  });
  const done = await store.transitionTask({
    userId: OWNER,
    id: task.id,
    status,
    output: status === "succeeded" ? "Three meetings, one deadline." : null,
    error: status === "failed" ? "The model call failed (rate)." : null,
  });
  return { ...(done as BackgroundTaskRecord), ...extra };
}

test("results back: one chat message + one Telegram message per (task id, status); replays do nothing", async () => {
  const { deps, messages, tg } = resultDeps();
  const task = await finishedTask("succeeded", {
    chatId: "22222222-2222-4222-8222-222222222222",
  });

  const first = await deliverTaskResult(task, deps);
  assert.deepEqual(first, {
    key: "succeeded",
    chat: "sent",
    telegram: "sent",
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.chatId, task.chatId);
  assert.equal(messages[0]?.messageId, resultMessageId(task.id, "succeeded"));
  assert.match(messages[0]?.text ?? "", /Task done: Morning brief/);
  assert.match(messages[0]?.text ?? "", /Three meetings, one deadline\./);
  assert.equal(tg.sent.length, 1);
  assert.equal(tg.sent[0]?.chat_id, TG_CHAT);

  // Same task, same status again (duplicate dispatch / retried slice).
  const second = await deliverTaskResult(task, deps);
  assert.deepEqual(second, {
    key: "succeeded",
    chat: "duplicate",
    telegram: "duplicate",
  });
  assert.equal(messages.length, 1);
  assert.equal(tg.sent.length, 1);

  // Concurrent duplicates also post once.
  const { deps: d2, messages: m2, tg: tg2 } = resultDeps();
  const t2 = await finishedTask("failed");
  await Promise.all([deliverTaskResult(t2, d2), deliverTaskResult(t2, d2)]);
  assert.equal(m2.length, 1);
  assert.equal(tg2.sent.length, 1);
  // No chat id on the task (routine run) → the owner's "Task results" chat.
  assert.equal(m2[0]?.chatId, taskResultsChatId(OWNER));
  assert.match(m2[0]?.text ?? "", /Task failed: Morning brief/);
});

test("results back: approval-needed tasks send a Tasks link and signed approve/deny buttons; a new pause is a new message", async () => {
  const { deps, messages, tg } = resultDeps();
  const paused = await finishedTask("awaiting_approval", {
    checkpoint: {
      version: 1,
      messages: [],
      modelCalls: 1,
      toolSteps: 0,
      slices: 1,
      approvals: {},
      awaitingApproval: {
        toolCallId: "call-1",
        toolName: "gmailCreateDraft",
        inputPreview: '{"to":"landlord"}',
      },
      consecutiveTransientErrors: 0,
    },
  });
  assert.equal(resultKey(paused), "awaiting_approval:call-1");
  await deliverTaskResult(paused, deps);
  const text = messages[0]?.text ?? "";
  assert.match(text, /needs your approval: Morning brief/);
  assert.match(text, /gmailCreateDraft/);
  assert.match(
    text,
    new RegExp(`https://assistant\\.example\\.com/tasks\\?task=${paused.id}`)
  );
  assert.doesNotMatch(text, /token|secret|key=/i);
  const keyboard = tg.sent[0]?.reply_markup?.inline_keyboard ?? [];
  assert.equal(keyboard[0]?.length, 2);
  for (const button of keyboard[0] ?? []) {
    assert.ok(Buffer.byteLength(button.callback_data) <= 64);
    const v = verifyTelegramApprovalCallback({
      callbackData: button.callback_data,
      secret: SECRET,
    });
    assert.equal(v.valid, true);
    if (v.valid) {
      assert.equal(v.taskId, paused.id);
    }
  }

  // Approved, ran, paused again on another tool → a new result.
  const again = {
    ...paused,
    checkpoint: {
      ...(paused.checkpoint as object),
      awaitingApproval: {
        toolCallId: "call-2",
        toolName: "calendarCreateDraftEvent",
        inputPreview: "",
      },
    },
  };
  const out = await deliverTaskResult(again, deps);
  assert.equal(out?.chat, "sent");
  assert.equal(messages.length, 2);
  assert.equal(tg.sent.length, 2);
});

test("results back: Turkish owner gets Turkish copy; sub-tasks and cancelled tasks are not posted; unlinked Telegram is skipped", async () => {
  const { deps, messages, tg } = resultDeps({
    locale: () => "tr",
    getOwnerTelegramChatId: () => Promise.resolve(null),
  });
  const ok = await finishedTask("succeeded");
  const out = await deliverTaskResult(ok, deps);
  assert.equal(out?.telegram, "not_linked");
  assert.match(messages[0]?.text ?? "", /Görev tamamlandı: Morning brief/);
  assert.equal(tg.sent.length, 0);
  assert.match(
    formatTaskResultMessage(await finishedTask("failed"), "tr", null),
    /Görev başarısız oldu/
  );

  const child = await finishedTask("succeeded", { parentTaskId: ok.id });
  assert.equal(await deliverTaskResult(child, deps), null);
  const store = createInMemoryTaskStore();
  const c = await store.enqueueTask({ userId: OWNER, title: "x", prompt: "y" });
  const cancelled = await store.cancelTask({ userId: OWNER, id: c.id });
  assert.equal(
    await deliverTaskResult(cancelled as BackgroundTaskRecord, deps),
    null
  );
  assert.equal(messages.length, 1);

  // A failed Telegram send is recorded as failed (not "sent") and may retry.
  const failing = resultDeps({
    sendTelegram: () => Promise.resolve({ ok: false, error: "http_502" }),
  });
  const t = await finishedTask("succeeded");
  assert.equal((await deliverTaskResult(t, failing.deps))?.telegram, "failed");
  const retry = await deliverTaskResult(t, {
    ...failing.deps,
    sendTelegram: () => Promise.resolve({ ok: true }),
  });
  assert.equal(retry?.telegram, "sent");
  assert.equal(retry?.chat, "duplicate");
});

test("executor calls onResult for succeeded, failed and awaiting_approval", async () => {
  const store = createInMemoryTaskStore();
  const seen: string[] = [];
  const step: RunModelStep = () =>
    Promise.resolve({
      text: "All done.",
      toolCallCount: 0,
      responseMessages: [
        { role: "assistant", content: [{ type: "text", text: "All done." }] },
      ],
    });
  const task = await store.enqueueTask({
    userId: OWNER,
    title: "t",
    prompt: "say done",
  });
  const res = await runTaskSlice(
    {
      store,
      journal: createInMemoryExecutionJournalStore(),
      buildTools: () => ({}),
      runModelStep: step,
      onResult: (t) => {
        seen.push(t.status);
        return Promise.resolve();
      },
    },
    { taskId: task.id, deadlineAt: Date.now() + 3_600_000 }
  );
  assert.equal(res.outcome, "succeeded");
  const browser = await store.enqueueTask({
    userId: OWNER,
    title: "b",
    prompt: "p",
    runtime: "cloud-browser",
  });
  await runTaskSlice(
    {
      store,
      journal: createInMemoryExecutionJournalStore(),
      buildTools: () => ({}),
      runModelStep: step,
      onResult: (t) => {
        seen.push(t.status);
        return Promise.resolve();
      },
    },
    { taskId: browser.id, deadlineAt: Date.now() + 3_600_000 }
  );
  // A tool that needs approval pauses the task → onResult(awaiting_approval).
  const risky = await store.enqueueTask({
    userId: OWNER,
    title: "r",
    prompt: "send it",
  });
  let n = 0;
  const callsTool: RunModelStep = () => {
    n += 1;
    return Promise.resolve({
      text: "",
      toolCallCount: 1,
      responseMessages: [
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: `c${n}`,
              toolName: "sendIt",
              input: {},
            },
          ],
        },
      ],
    });
  };
  const paused = await runTaskSlice(
    {
      store,
      journal: createInMemoryExecutionJournalStore(),
      buildTools: () => ({
        sendIt: tool({
          inputSchema: z.object({}),
          needsApproval: true,
          execute: () => Promise.resolve("sent"),
        }),
      }),
      runModelStep: callsTool,
      onResult: (t) => {
        seen.push(t.status);
        return Promise.resolve();
      },
    },
    { taskId: risky.id, deadlineAt: Date.now() + 3_600_000 }
  );
  assert.equal(paused.outcome, "awaiting_approval");
  assert.deepEqual(seen, ["succeeded", "failed", "awaiting_approval"]);
});

// ---------------------------------------------------------------------------
// Telegram inbound
// ---------------------------------------------------------------------------

function inboundOpts(overrides?: Record<string, unknown>) {
  const conversations: Array<{ text: string; updateId: string | null }> = [];
  const events = createInMemoryEventRoutineStore();
  return {
    conversations,
    opts: {
      secretHeader: SECRET,
      webhookSecret: SECRET,
      resolveOwnerByChatId: (id: string) =>
        Promise.resolve(
          id === TG_CHAT ? { id: OWNER, email: "owner@example.com" } : null
        ),
      taskStore: createInMemoryTaskStore(),
      claimUpdateOnce: ({
        userId,
        updateId,
      }: {
        userId: string;
        updateId: string;
      }) =>
        events.claimEventOnce({
          userId,
          source: "telegram-update",
          externalEventId: updateId,
        }),
      startConversation: (o: { text: string; updateId: string | null }) => {
        conversations.push({ text: o.text, updateId: o.updateId });
      },
      ...overrides,
    },
  };
}

test("telegram inbound: owner text starts a conversation turn; update_id replays are ignored; unlinked chats and bad secrets are refused", async () => {
  const { opts, conversations } = inboundOpts();
  const first = await handleHardenedTelegramUpdate({
    ...opts,
    update: {
      update_id: 501,
      message: { chat: { id: 123_456 }, text: "Yarın hava nasıl?" },
    },
  });
  assert.deepEqual(first, {
    httpStatus: 200,
    body: { ok: true, action: "conversation" },
  });
  assert.deepEqual(conversations, [
    { text: "Yarın hava nasıl?", updateId: "501" },
  ]);

  const replay = await handleHardenedTelegramUpdate({
    ...opts,
    update: {
      update_id: 501,
      message: { chat: { id: 123_456 }, text: "Yarın hava nasıl?" },
    },
  });
  assert.deepEqual(replay, {
    httpStatus: 200,
    body: { ok: true, ignored: true, duplicate: true },
  });
  assert.equal(conversations.length, 1);

  const unlinked = await handleHardenedTelegramUpdate({
    ...opts,
    update: {
      update_id: 502,
      message: { chat: { id: 999 }, text: "Run expensive prompt" },
    },
  });
  assert.deepEqual(unlinked, {
    httpStatus: 200,
    body: { ok: true, ignored: true },
  });
  assert.equal(conversations.length, 1);
  assert.equal(
    (await opts.taskStore.listTasks({ userId: OWNER })).length,
    0,
    "no task, no turn, no spend for an unlinked chat"
  );

  const badSecret = await handleHardenedTelegramUpdate({
    ...opts,
    secretHeader: "wrong",
    update: {
      update_id: 503,
      message: { chat: { id: 123_456 }, text: "hi" },
    },
  });
  assert.equal(badSecret.httpStatus, 401);
  assert.equal(conversations.length, 1);
});

test("telegram inbound: signed approve button goes through decideApproval (resume + dispatch), once", async () => {
  const decisions: string[] = [];
  const { opts } = inboundOpts({
    decideApproval: (o: { taskId: string; decision: string }) => {
      decisions.push(`${o.decision}:${o.taskId}`);
      return Promise.resolve({ id: o.taskId } as BackgroundTaskRecord);
    },
  });
  const task = await opts.taskStore.enqueueTask({
    userId: OWNER,
    title: "Save Gmail draft",
    prompt: "Prepare reply",
  });
  await opts.taskStore.transitionTask({
    userId: OWNER,
    id: task.id,
    status: "awaiting_approval",
  });
  const buttons = buildTaskApprovalButtons({
    task,
    secret: SECRET,
    labels: { approve: "Onayla", deny: "Reddet" },
  });
  const approve = buttons?.[0]?.[0]?.callbackData ?? "";
  const update = {
    update_id: 900,
    callback_query: { data: approve, message: { chat: { id: 123_456 } } },
  };
  const res = await handleHardenedTelegramUpdate({ ...opts, update });
  assert.deepEqual(res.body, {
    ok: true,
    action: "approved",
    taskId: task.id,
  });
  const dup = await handleHardenedTelegramUpdate({ ...opts, update });
  assert.equal((dup.body as { duplicate?: boolean }).duplicate, true);
  assert.deepEqual(decisions, [`approved:${task.id}`]);
});

function conversationDeps(overrides?: Partial<TelegramConversationDeps>): {
  deps: TelegramConversationDeps;
  saved: Array<{ chatId: string; role: string; text: string }>;
  tg: ReturnType<typeof mockTelegramApi>;
  started: string[];
} {
  const tg = mockTelegramApi();
  const saved: Array<{ chatId: string; role: string; text: string }> = [];
  const started: string[] = [];
  const deps: TelegramConversationDeps = {
    ensureConversationChat: ({ chatId }) => Promise.resolve(chatId),
    loadHistory: (chatId) =>
      Promise.resolve(
        saved
          .filter((s) => s.chatId === chatId)
          .map((s) => ({ role: s.role as "user" | "assistant", text: s.text }))
      ),
    saveMessage: (m) => {
      saved.push(m);
      return Promise.resolve();
    },
    runAssistantTurn: ({ text, locale }) =>
      Promise.resolve({
        text:
          locale === "tr"
            ? `Merhaba! "${text}" mesajını aldım; yarın İstanbul'da hava güneşli.`
            : `Hi! Got "${text}"; tomorrow looks sunny in London.`,
        pendingApproval: false,
        startedTaskIds: [],
      }),
    startBackgroundTask: ({ text }) => {
      started.push(text);
      return Promise.resolve({ id: `task-${started.length}` });
    },
    send: ({ chatId, text }) => tg.send({ chatId, text }),
    ...overrides,
  };
  return { deps, saved, tg, started };
}

test("telegram turn: EN and TR replies in a persistent per-chat conversation, sent through the (mocked) Bot API", async () => {
  const { deps, saved, tg } = conversationDeps();
  const en = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "What's the weather tomorrow?",
      updateId: "1",
    },
    deps
  );
  assert.equal(en.outcome, "replied");
  assert.match(en.reply, /sunny in London/);
  const tr = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "Yarın hava nasıl olacak, şemsiye alayım mı?",
      updateId: "2",
    },
    deps
  );
  assert.equal(tr.outcome, "replied");
  assert.match(tr.reply, /İstanbul'da hava güneşli/);
  const chatId = telegramConversationChatId(OWNER, TG_CHAT);
  assert.equal(en.chatId, chatId);
  assert.equal(tr.chatId, chatId);
  assert.deepEqual(
    saved.map((s) => s.role),
    ["user", "assistant", "user", "assistant"]
  );
  assert.ok(saved.every((s) => s.chatId === chatId));
  assert.equal(tg.sent.length, 2);
  assert.equal(tg.sent[1]?.text, tr.reply);
  assert.equal(tg.sent[1]?.chat_id, TG_CHAT);
});

test("telegram turn: long replies are chunked to ≤4,096 chars; long work, timeouts and approvals move to a background task", async () => {
  const long = `${"Paragraf ğüşıöç ".repeat(300)}\n\n${"x".repeat(5000)} 🙂🙂`;
  const { deps, tg } = conversationDeps({
    runAssistantTurn: () =>
      Promise.resolve({
        text: long,
        pendingApproval: false,
        startedTaskIds: [],
      }),
  });
  await runTelegramConversationTurn(
    { userId: OWNER, telegramChatId: TG_CHAT, text: "tell me", updateId: "3" },
    deps
  );
  assert.ok(tg.sent.length >= 3);
  assert.ok(tg.sent.every((m) => m.text.length <= TELEGRAM_MAX_MESSAGE_CHARS));
  assert.equal(
    tg.sent
      .map((m) => m.text)
      .join("")
      .replace(/\s+/g, ""),
    long.replace(/\s+/g, ""),
    "no text lost between chunks"
  );
  assert.ok(
    tg.sent
      .map((m) => m.text)
      .join(" ")
      .includes("🙂🙂"),
    "emoji surrogate pairs survive chunking"
  );

  // Owner asks for background work (TR).
  const bg = conversationDeps();
  const r1 = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "Arka planda 5 laptopu karşılaştır",
      updateId: "4",
    },
    bg.deps
  );
  assert.equal(r1.outcome, "background");
  assert.equal(r1.reply, getCopy("tr").telegramStartedBackground);
  assert.deepEqual(bg.started, ["Arka planda 5 laptopu karşılaştır"]);

  // Turn runs past its limit → background task, "started" reply (EN).
  const slow = conversationDeps({
    turnTimeoutMs: 20,
    runAssistantTurn: ({ abortSignal }) =>
      new Promise((_, reject) =>
        abortSignal.addEventListener("abort", () => reject(abortSignal.reason))
      ),
  });
  const r2 = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "Compare five laptops for me",
      updateId: "5",
    },
    slow.deps
  );
  assert.equal(r2.outcome, "background");
  assert.equal(r2.reply, getCopy("en").telegramStartedBackground);
  assert.equal(slow.started.length, 1);

  // A tool needed approval → task (which pauses and sends buttons).
  const appr = conversationDeps({
    runAssistantTurn: () =>
      Promise.resolve({ text: "", pendingApproval: true, startedTaskIds: [] }),
  });
  const r3 = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "Ev sahibine bir e-posta taslağı hazırla",
      updateId: "6",
    },
    appr.deps
  );
  assert.equal(r3.outcome, "approval");
  assert.equal(r3.reply, getCopy("tr").telegramNeedsApproval);

  // The model delegated (delegateTask) → "started" reply, no second task.
  const del = conversationDeps({
    runAssistantTurn: () =>
      Promise.resolve({
        text: "On it.",
        pendingApproval: false,
        startedTaskIds: ["t-9"],
      }),
  });
  const r4 = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "Research flights",
      updateId: "7",
    },
    del.deps
  );
  assert.equal(r4.outcome, "background");
  assert.equal(r4.taskId, "t-9");
  assert.equal(del.started.length, 0);

  // delegateTask paused a risky task at creation → approval reply (TR).
  const pausedAtCreation = conversationDeps({
    runAssistantTurn: () =>
      Promise.resolve({
        text: "",
        pendingApproval: false,
        startedTaskIds: ["t-10"],
        approvalTaskIds: ["t-10"],
      }),
  });
  const r6 = await runTelegramConversationTurn(
    {
      userId: OWNER,
      telegramChatId: TG_CHAT,
      text: "Ev sahibine e-postayı gönder",
      updateId: "9",
    },
    pausedAtCreation.deps
  );
  assert.equal(r6.outcome, "approval");
  assert.equal(r6.taskId, "t-10");
  assert.equal(r6.reply, getCopy("tr").telegramNeedsApproval);

  // Storage hiccup on the user message still answers.
  const flaky = conversationDeps({
    saveMessage: () => Promise.reject(new Error("db down")),
  });
  const r7 = await runTelegramConversationTurn(
    { userId: OWNER, telegramChatId: TG_CHAT, text: "Hello", updateId: "10" },
    flaky.deps
  );
  assert.equal(r7.outcome, "replied");
  assert.equal(flaky.tg.sent.length, 1);

  // Model failure → honest EN/TR failure text, not silence.
  const broken = conversationDeps({
    runAssistantTurn: () => Promise.reject(new Error("429 rate limited")),
  });
  const r5 = await runTelegramConversationTurn(
    { userId: OWNER, telegramChatId: TG_CHAT, text: "Merhaba", updateId: "8" },
    broken.deps
  );
  assert.equal(r5.outcome, "failed");
  assert.match(r5.reply, /Üzgünüm/);
});

test("chunkTelegramText and sendTelegramText: limits, buttons on the last chunk, no token → not configured", async () => {
  const text = `${"a".repeat(4095)}🙂${"b".repeat(10)}`;
  const chunks = chunkTelegramText(text);
  assert.ok(chunks.every((c) => c.length <= 4096));
  assert.equal(chunks.join(""), text);
  assert.deepEqual(chunkTelegramText("   "), []);

  const tg = mockTelegramApi();
  const res = await tg.send({
    chatId: TG_CHAT,
    text: `${"word ".repeat(1000)}`,
    buttons: [[{ text: "Approve", callbackData: "a:x" }]],
  });
  assert.equal(res.ok, true);
  assert.equal(tg.sent.length, 2);
  assert.equal(tg.sent[0]?.reply_markup, undefined);
  assert.ok(tg.sent[1]?.reply_markup);

  const prev = process.env.TELEGRAM_BOT_TOKEN;
  Reflect.deleteProperty(process.env, "TELEGRAM_BOT_TOKEN");
  try {
    let called = false;
    const none = await sendTelegramText({
      chatId: TG_CHAT,
      text: "hi",
      fetchImpl: () => {
        called = true;
        return Promise.resolve(new Response("{}"));
      },
    });
    assert.deepEqual(none, {
      ok: false,
      sent: 0,
      error: "telegram_not_configured",
    });
    assert.equal(called, false);
  } finally {
    if (prev !== undefined) {
      process.env.TELEGRAM_BOT_TOKEN = prev;
    }
  }
});

// ---------------------------------------------------------------------------
// Subagents: no fake success
// ---------------------------------------------------------------------------

test("subagents never write succeeded without a real runner: browser and coder fail fast with EN/TR reasons", async () => {
  const store = createInMemoryTaskStore();
  const browser = await runBrowserSubagentTask({
    store,
    userId: OWNER,
    title: "Read public docs",
    allowedDomains: ["nextjs.org"],
    steps: [{ url: "https://nextjs.org/docs", action: "extract" }],
    env: {},
  });
  assert.equal(browser.status, "failed");
  assert.equal(browser.runtime, "cloud-browser");
  assert.equal(browser.error, getCopy("en").taskNeedsCloudBrowser);

  // Runtime flag on but no runner attached: still no success.
  const noRunner = await runBrowserSubagentTask({
    store,
    userId: OWNER,
    title: "Sayfayı oku",
    allowedDomains: ["nextjs.org"],
    steps: [{ url: "https://nextjs.org/docs", action: "extract" }],
    env: { CLOUD_BROWSER_RUNTIME_ENABLED: "true" },
    locale: "tr",
  });
  assert.equal(noRunner.status, "failed");
  assert.equal(noRunner.error, getCopy("tr").taskNeedsCloudBrowser);

  // A runner step that fails fails the task.
  const failingRunner = await runBrowserSubagentTask({
    store,
    userId: OWNER,
    title: "Read public docs",
    allowedDomains: ["nextjs.org"],
    steps: [{ url: "https://nextjs.org/docs", action: "extract" }],
    env: { CLOUD_BROWSER_RUNTIME_ENABLED: "true" },
    executeStep: () => Promise.resolve({ ok: false, detail: "timeout" }),
  });
  assert.equal(failingRunner.status, "failed");

  const coder = await runWorktreeCoderTask({
    store,
    userId: OWNER,
    title: "Fix typo",
    prompt: "README düzelt",
    targetBranch: "agent/fix-typo",
    requestPush: false,
    env: {},
  });
  assert.equal(coder.status, "failed");
  assert.equal(coder.runtime, "mac");
  assert.equal(coder.error, getCopy("tr").taskNeedsMacBridge);

  const all = await store.listTasks({ userId: OWNER, limit: 50 });
  assert.equal(all.filter((t) => t.status === "succeeded").length, 0);
  assert.ok(
    all.every(
      (t) => !/Browser trace validated|Dry-run worktree/.test(t.output ?? "")
    )
  );
});
