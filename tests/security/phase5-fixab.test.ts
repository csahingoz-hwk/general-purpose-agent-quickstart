/**
 * Phase 5 Group A + B fixes (2 Dec live 12-case run): background tasks walk
 * the subscription chain, cancel stops fast and is never overwritten,
 * read-only tool results may continue on a backup lane, approval-only turns
 * get text, the Copilot adapter does multi-step tool calling, and the
 * text-only Mac mini backup names what it cannot run.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import {
  generateText,
  type InferUIMessageChunk,
  isStepCount,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { safeUIStream } from "../../lib/ai/conversation-state";
import { createCopilotHaikuVmAdapter } from "../../lib/ai/copilot-vm-model";
import {
  COPILOT_HAIKU,
  MAC_BRIDGE,
  NEON,
  type PremiumModelId,
} from "../../lib/ai/routing/catalog";
import {
  createRoutedModel,
  READ_ONLY_FALLBACK_SAFE_TOOLS,
} from "../../lib/ai/routing/model";
import { ModelFailure } from "../../lib/ai/routing/policy";
import {
  type InferenceSession,
  inferenceSession,
} from "../../lib/ai/routing/session";
import {
  detectTurnToolNeed,
  macBridgeLimitationNote,
} from "../../lib/ai/routing/tool-need";
import { approvalOnlyLine, describeCron } from "../../lib/ai/turn-notes";
import { createInMemoryExecutionJournalStore } from "../../lib/safety/approval-preferences";
import { readCheckpoint } from "../../lib/tasks/checkpoint";
import {
  DEFAULT_CANCEL_POLL_MS,
  type ExecutorDeps,
  MAX_CONSECUTIVE_TRANSIENT,
  type RunModelStep,
  runTaskSlice,
} from "../../lib/tasks/executor";
import { createRoutedTaskModelStep } from "../../lib/tasks/routed-model-step";
import {
  type BackgroundTaskRecord,
  createInMemoryTaskStore,
  type DurableTaskStore,
} from "../../lib/tasks/runner";
import type { ChatMessage } from "../../lib/types";
import { getCopy } from "../../lib/ui-copy";

const OWNER = "8d5f2b3c-1111-4222-8333-944455556666";
const FAR = () => Date.now() + 60 * 60 * 1000;
const usage: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};
const rate429 = () =>
  Object.assign(new Error("vertex_http_429"), {
    name: "VertexHttpError",
    statusCode: 429,
    code: "RESOURCE_EXHAUSTED",
  });
const TR_TASK =
  '3 farklı kaynaktan "ev için ısı pompası mı doğalgaz kombi mi" araştır (UK 2026), maliyet tablosunu çıkar, sonunda 1 sayfalık karar özeti yaz.';

function ledgerStub() {
  return {
    begin: () => Promise.resolve("1"),
    settle: () => Promise.resolve(),
  };
}

function session(available: PremiumModelId[]): InferenceSession {
  return {
    available,
    exposed: false,
    toolBoundary: false,
    fallbackUsed: false,
    ledger: ledgerStub(),
  };
}

function textStream(value: string): LanguageModelV4StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: value },
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
  ];
}

/** A model whose every call rejects (Vertex 429 / Mac offline …). */
function failing(error: () => Error): LanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: () => Promise.reject(error()),
    doStream: () => Promise.reject(error()),
  });
}

function streaming(value: string, onCall?: () => void): LanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: () => {
      onCall?.();
      return Promise.resolve({
        content: [{ type: "text", text: value }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      });
    },
    doStream: () => {
      onCall?.();
      return Promise.resolve({
        stream: new ReadableStream({
          start(c) {
            for (const p of textStream(value)) {
              c.enqueue(p);
            }
            c.close();
          },
        }),
      });
    },
  });
}

async function readText(
  model: LanguageModelV4,
  prompt: LanguageModelV4CallOptions["prompt"],
  tools?: LanguageModelV4CallOptions["tools"]
) {
  const { stream } = await model.doStream({ prompt, tools });
  const reader = stream.getReader();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value.type === "text-delta") {
      text += value.delta;
    }
  }
  return text;
}

// ---------------------------------------------------------------------------
// Fake Copilot relay (the real relay's JSON / SSE shapes)
// ---------------------------------------------------------------------------

type RelayReply = {
  text?: string;
  toolCalls?: { toolCallId: string; toolName: string; args: unknown }[];
};

function fakeCopilotRelay(replies: RelayReply[], mode: "json" | "sse") {
  const bodies: Record<string, unknown>[] = [];
  let i = 0;
  const fetcher = (async (_url: string, init?: RequestInit) => {
    await Promise.resolve();
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const reply = replies[Math.min(i++, replies.length - 1)] ?? {};
    const toolCalls = reply.toolCalls ?? [];
    if (mode === "json") {
      return new Response(
        JSON.stringify({
          status: "ok",
          text: reply.text ?? "",
          finishReason: toolCalls.length ? "tool-calls" : "stop",
          toolCalls,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    const events = [
      ...(reply.text ? [{ type: "text-delta", delta: reply.text }] : []),
      ...(toolCalls.length ? [{ type: "tool-calls", toolCalls }] : []),
      {
        type: "finish",
        finishReason: toolCalls.length ? "tool-calls" : "stop",
      },
    ];
    const body = `${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")}data: [DONE]\n\n`;
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as unknown as typeof fetch;
  return { fetcher, bodies };
}

function copilot(fetcher: typeof fetch) {
  return createCopilotHaikuVmAdapter({
    relayUrl: "https://relay.example.run.app",
    hmacSecret: "0123456789abcdef0123456789abcdef",
    copilotToken: "synthetic-unit-test-copilot-token",
    fetcher,
    searchWeb: () => Promise.resolve([]),
  });
}

// ---------------------------------------------------------------------------
// Group A1: background task completes on the backup chain
// ---------------------------------------------------------------------------

function executorDeps(
  store: DurableTaskStore,
  runModelStep: RunModelStep,
  tools: ToolSet,
  extra: Partial<ExecutorDeps> = {}
): ExecutorDeps {
  return {
    store,
    journal: createInMemoryExecutionJournalStore(),
    buildTools: () => tools,
    runModelStep,
    bootId: "boot-fixab",
    ...extra,
  };
}

async function newTask(
  store: DurableTaskStore,
  prompt = TR_TASK
): Promise<BackgroundTaskRecord> {
  return await store.enqueueTask({
    userId: OWNER,
    kind: "research",
    title: "Isı pompası vs kombi",
    prompt,
    riskLevel: "low",
    modelId: NEON,
  });
}

function routedStep(
  available: PremiumModelId[],
  factory: (id: PremiumModelId) => LanguageModelV4
): RunModelStep {
  return createRoutedTaskModelStep({
    available: () => available,
    ledger: () => ledgerStub(),
    resolveModel: () => {
      const s = inferenceSession.getStore();
      if (!s) {
        throw new Error("routed step must run inside its inference session");
      }
      return createRoutedModel(NEON, s, factory, { retryDelayMs: 0 });
    },
  });
}

test("A1: Vertex 429 on every step → the task finishes on Copilot Haiku with tools (TR answer with a table)", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const relay = fakeCopilotRelay(
    [
      {
        toolCalls: [
          {
            toolCallId: "call_1",
            toolName: "cloudBrowseUrl",
            args: { url: "https://example.test/heat-pumps" },
          },
        ],
      },
      {
        text: "| Seçenek | Kurulum maliyeti |\n|---|---|\n| Isı pompası | £7.500 |\n| Kombi | £2.500 |\n\nKarar: uzun vadede ısı pompası daha uygun.",
      },
    ],
    "json"
  );
  const browsed: string[] = [];
  const tools: ToolSet = {
    cloudBrowseUrl: tool({
      description: "Open a public page",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }) => {
        await Promise.resolve();
        browsed.push(url);
        return { status: "ok", url, title: "Heat pumps 2026", text: "…" };
      },
    }),
  };
  let macCalls = 0;
  const step = routedStep([NEON, COPILOT_HAIKU, MAC_BRIDGE], (id) => {
    if (id === NEON) {
      return failing(rate429);
    }
    if (id === COPILOT_HAIKU) {
      return copilot(relay.fetcher);
    }
    macCalls += 1;
    return streaming("mac");
  });
  const result = await runTaskSlice(executorDeps(store, step, tools), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(result.outcome, "succeeded");
  assert.equal(result.task?.status, "succeeded");
  assert.match(result.task?.output ?? "", /\|.*\|/);
  assert.match(result.task?.output ?? "", /ısı pompası/i);
  assert.deepEqual(browsed, ["https://example.test/heat-pumps"]);
  assert.equal(macCalls, 0, "Copilot healthy → Mac mini never used");
  const cp = readCheckpoint(result.task?.checkpoint, task.prompt);
  assert.deepEqual(cp.servedBy, [COPILOT_HAIKU, COPILOT_HAIKU]);
  // Step 1 declared the tool; step 2 carried the tool result to Copilot.
  assert.equal(
    (relay.bodies[0]?.tools as { name: string }[])?.[0]?.name,
    "cloudBrowseUrl"
  );
  assert.match(
    String(relay.bodies[1]?.prompt),
    /Tool result for cloudBrowseUrl\(id=call_1\)/
  );
});

test("A1: Mac mini as the last lane answers text-only with the named TR limitation (never claims a tool ran)", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const step = routedStep([NEON, MAC_BRIDGE], (id) =>
    id === NEON
      ? failing(rate429)
      : streaming("Genel bilgiye göre ısı pompası uzun vadede daha ucuzdur.")
  );
  const result = await runTaskSlice(executorDeps(store, step, {}), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(result.outcome, "succeeded");
  const out = result.task?.output ?? "";
  assert.match(out, /^Not: Şu an yalnızca Mac mini yedeği \(metin-only\)/);
  assert.match(out, /web araması/);
  assert.deepEqual(
    readCheckpoint(result.task?.checkpoint, task.prompt).servedBy,
    [MAC_BRIDGE]
  );
});

test("A1: every lane failing ends in a NAMED terminal state after a bounded number of retries (never running forever)", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  let clock = 9_000_000;
  const step = routedStep([NEON, COPILOT_HAIKU, MAC_BRIDGE], (id) =>
    id === MAC_BRIDGE
      ? failing(() =>
          Object.assign(new Error("bridge_offline"), { statusCode: 503 })
        )
      : failing(rate429)
  );
  const deps = executorDeps(store, step, {}, { now: () => clock });
  const outcomes: string[] = [];
  for (let i = 0; i < MAX_CONSECUTIVE_TRANSIENT + 3; i++) {
    const r = await runTaskSlice(deps, {
      taskId: task.id,
      deadlineAt: clock + 1e9,
    });
    outcomes.push(r.outcome);
    if (r.outcome !== "retry_later") {
      break;
    }
    clock += 700_000; // past the longest back-off
  }
  assert.equal(outcomes.at(-1), "failed");
  assert.equal(outcomes.length, MAX_CONSECUTIVE_TRANSIENT + 1);
  const final = await store.getTaskById(task.id);
  assert.equal(final?.status, "failed");
  assert.match(final?.error ?? "", /Tüm model hatları 6 denemeden sonra/);
});

// ---------------------------------------------------------------------------
// Group A2: cancel stops fast and is never overwritten
// ---------------------------------------------------------------------------

test("A2: cancel while a lane ignores the abort signal still stops within 10 s at the default poll", async () => {
  assert.ok(DEFAULT_CANCEL_POLL_MS <= 2000);
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  let calls = 0;
  const hanging: RunModelStep = () => {
    calls += 1;
    return new Promise(() => undefined); // never settles, ignores abort
  };
  const run = runTaskSlice(executorDeps(store, hanging, {}), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  await new Promise((r) => setTimeout(r, 50));
  const cancelAt = Date.now();
  await store.cancelTask({ userId: OWNER, id: task.id });
  const result = await run;
  const stopMs = Date.now() - cancelAt;
  assert.ok(stopMs < 10_000, `stopped after ${stopMs} ms`);
  assert.equal(result.outcome, "cancelled");
  assert.equal((await store.getTaskById(task.id))?.status, "cancelled");
  assert.equal(calls, 1);
});

test("A2: cancel during a slow tool stops the slice; the tool result never overwrites the cancelled row", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const step: RunModelStep = () =>
    Promise.resolve({
      text: "",
      toolCallCount: 1,
      responseMessages: [
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "c1",
              toolName: "slowLookup",
              input: {},
            },
          ],
        },
      ],
    });
  const tools: ToolSet = {
    slowLookup: tool({
      description: "slow",
      inputSchema: z.object({}),
      execute: () => new Promise(() => undefined),
    }),
  };
  const run = runTaskSlice(executorDeps(store, step, tools), {
    taskId: task.id,
    deadlineAt: FAR(),
    cancelPollMs: 25,
  });
  await new Promise((r) => setTimeout(r, 60));
  await store.cancelTask({ userId: OWNER, id: task.id });
  const result = await run;
  assert.equal(result.outcome, "cancelled");
  assert.equal((await store.getTaskById(task.id))?.status, "cancelled");
});

test("A2: cancel during retry_later back-off persists; the next slice reports cancelled and no write reopens it", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const step: RunModelStep = () => Promise.reject(rate429());
  const r1 = await runTaskSlice(executorDeps(store, step, {}), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(r1.outcome, "retry_later");
  assert.equal(r1.task?.leaseOwner, "backoff");
  const cancelled = await store.cancelTask({ userId: OWNER, id: task.id });
  assert.equal(cancelled?.status, "cancelled");
  const r2 = await runTaskSlice(executorDeps(store, step, {}), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(r2.outcome, "cancelled");
  // Late writes from a stale slice owner are all refused.
  for (const owner of ["backoff", "slice-stale"]) {
    assert.equal(
      await store.releaseLease({
        id: task.id,
        owner,
        retryAt: new Date(Date.now() + 30_000),
      }),
      null
    );
    assert.equal(
      await store.saveProgress({
        id: task.id,
        owner,
        checkpoint: {},
        leaseMs: 1000,
      }),
      null
    );
    assert.equal(
      await store.finishLeased({
        id: task.id,
        owner,
        status: "succeeded",
        stepMessage: "late",
      }),
      null
    );
  }
  assert.equal((await store.getTaskById(task.id))?.status, "cancelled");
});

test("A2: a 429 that lands after the cancel does not schedule a retry over the cancelled row", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const step: RunModelStep = async () => {
    await store.cancelTask({ userId: OWNER, id: task.id });
    throw rate429();
  };
  const result = await runTaskSlice(executorDeps(store, step, {}), {
    taskId: task.id,
    deadlineAt: FAR(),
    cancelPollMs: 10_000,
  });
  assert.equal(result.outcome, "cancelled");
  const row = await store.getTaskById(task.id);
  assert.equal(row?.status, "cancelled");
  assert.equal(row?.leaseOwner, null);
});

// ---------------------------------------------------------------------------
// Group A3: tool boundary — read-only results may continue on a backup
// ---------------------------------------------------------------------------

function promptAfterTool(
  toolName: string
): LanguageModelV4CallOptions["prompt"] {
  return [
    {
      role: "user",
      content: [{ type: "text", text: "Bu sayfaları aç ve özetle." }],
    },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "t1", toolName, input: {} }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "t1",
          toolName,
          output: { type: "json", value: { status: "ok", title: "Sayfa" } },
        },
      ],
    },
  ];
}

test("A3: Vertex 429 after read-only cloudBrowseUrl results → Copilot continues with the tool results (stream + generate)", async () => {
  assert.ok(READ_ONLY_FALLBACK_SAFE_TOOLS.has("cloudBrowseUrl"));
  for (const mode of ["stream", "generate"] as const) {
    const relay = fakeCopilotRelay(
      [{ text: "Özet: sayfalar incelendi." }],
      mode === "stream" ? "sse" : "json"
    );
    const s = session([NEON, COPILOT_HAIKU, MAC_BRIDGE]);
    const routed = createRoutedModel(
      NEON,
      s,
      (id) => (id === NEON ? failing(rate429) : copilot(relay.fetcher)),
      { retryDelayMs: 0 }
    );
    const prompt = promptAfterTool("cloudBrowseUrl");
    const text =
      mode === "stream"
        ? await readText(routed, prompt)
        : (
            (await routed.doGenerate({ prompt })).content.find(
              (p) => p.type === "text"
            ) as { text: string }
          ).text;
    assert.equal(text, "Özet: sayfalar incelendi.", mode);
    assert.equal(s.activeModelId, COPILOT_HAIKU, mode);
    assert.match(
      String(relay.bodies[0]?.prompt),
      /Tool result for cloudBrowseUrl/,
      mode
    );
  }
});

test("A3: consequential tool results (send/delete/schedule) still block a silent cross-provider replay", async () => {
  for (const toolName of [
    "gmailSendMessage",
    "driveTrashFile",
    "scheduleTask",
    "cloudExec",
  ]) {
    let copilotCalls = 0;
    const s = session([NEON, COPILOT_HAIKU, MAC_BRIDGE]);
    const routed = createRoutedModel(
      NEON,
      s,
      (id) => {
        if (id === NEON) {
          return failing(rate429);
        }
        return streaming("replayed", () => {
          copilotCalls += 1;
        });
      },
      { retryDelayMs: 0 }
    );
    await assert.rejects(
      readText(routed, promptAfterTool(toolName)),
      (e: unknown) => e instanceof ModelFailure && e.code === "rate",
      toolName
    );
    await assert.rejects(
      Promise.resolve(routed.doGenerate({ prompt: promptAfterTool(toolName) })),
      (e: unknown) => e instanceof ModelFailure,
      toolName
    );
    assert.equal(copilotCalls, 0, toolName);
  }
});

async function runUi(
  chunks: InferUIMessageChunk<ChatMessage>[],
  userText: string
) {
  const out: InferUIMessageChunk<ChatMessage>[] = [];
  const stream = new ReadableStream<InferUIMessageChunk<ChatMessage>>({
    start(c) {
      for (const ch of chunks) {
        c.enqueue(ch);
      }
      c.close();
    },
  }).pipeThrough(safeUIStream(userText));
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    out.push(value);
  }
  const text = out
    .filter((c) => c.type === "text-delta")
    .map((c) => (c as { delta: string }).delta)
    .join("");
  return { out, text };
}

test("A3: when no backup can continue, the finished tool steps are kept as a localized summary (partial kept)", async () => {
  const { out, text } = await runUi(
    [
      { type: "start" },
      { type: "start-step" },
      {
        type: "tool-input-available",
        toolCallId: "b1",
        toolName: "cloudBrowseUrl",
        input: { url: "https://example.test/a" },
      },
      {
        type: "tool-output-available",
        toolCallId: "b1",
        output: {
          status: "ok",
          url: "https://example.test/a",
          title: "AI araçları",
        },
      },
      { type: "finish-step" },
      { type: "error", errorText: "model_rate" },
    ] as InferUIMessageChunk<ChatMessage>[],
    "Bu sayfaları aç ve özetle, kaynak linkiyle tablo yap."
  );
  assert.match(text, /Yanıt tamamlanamadı/);
  assert.match(
    text,
    /Sayfa açıldı: \[AI araçları\]\(https:\/\/example\.test\/a\)/
  );
  const info = out.find((c) => c.type === "data-reply-error") as {
    data: { partialKept: boolean };
  };
  assert.equal(info.data.partialKept, true);
  const err = out.find((c) => c.type === "error") as { errorText: string };
  assert.doesNotMatch(err.errorText, /Kısmi yanıt korunmadı/);
});

// ---------------------------------------------------------------------------
// Group A4: approval-only turn gets a localized sentence
// ---------------------------------------------------------------------------

test("A4: a turn that ends on an approval card with no text gets one localized line (TR + EN)", async () => {
  const chunks = [
    { type: "start" },
    { type: "start-step" },
    {
      type: "tool-input-available",
      toolCallId: "s1",
      toolName: "scheduleTask",
      input: {
        cronExpression: "0 8 * * *",
        timezone: "Europe/London",
        prompt: "5 satırlık bugün özeti: hava, takvim, önemli e-postalar.",
      },
    },
    { type: "tool-approval-request", approvalId: "a1", toolCallId: "s1" },
    { type: "finish-step" },
    { type: "finish", finishReason: "tool-calls" },
  ] as InferUIMessageChunk<ChatMessage>[];
  const tr = await runUi(
    chunks,
    `Her sabah 08:00'de (Londra saati) bana 5 satırlık bir "bugün" özeti hazırla.`
  );
  assert.match(tr.text, /^Rutini hazırladım \(her gün 08:00, Europe\/London\)/);
  assert.match(tr.text, /onay kartından onayla/);
  // The text lands before the finish chunk and no empty-reply error appears.
  const types = tr.out.map((c) => c.type);
  assert.ok(types.indexOf("text-delta") < types.indexOf("finish"));
  assert.ok(!types.includes("error"));
  const en = await runUi(chunks, "Every morning at 08:00 send me a brief.");
  assert.match(en.text, /Approve it on the card below/);
  // Model text present → nothing added.
  const withText = await runUi(
    [
      ...chunks.slice(0, 2),
      { type: "text-start", id: "m" },
      { type: "text-delta", id: "m", delta: "Rutini öneriyorum." },
      { type: "text-end", id: "m" },
      ...chunks.slice(2),
    ] as InferUIMessageChunk<ChatMessage>[],
    "Her sabah özet hazırla."
  );
  assert.equal(withText.text, "Rutini öneriyorum.");
  assert.match(
    approvalOnlyLine([{ toolName: "gmailSendMessage", input: {} }], "tr"),
    /e-posta gönderme.*onay kartından onayla/
  );
  assert.equal(describeCron("30 7 * * 1-5", "en"), "every weekday at 07:30");
});

// ---------------------------------------------------------------------------
// Group B5: Copilot adapter multi-step tool calling (generate + stream)
// ---------------------------------------------------------------------------

function weatherTools(seen: string[]): ToolSet {
  return {
    getWeather: tool({
      description: "Weather for a city",
      inputSchema: z.object({ city: z.string() }),
      execute: async ({ city }) => {
        await Promise.resolve();
        seen.push(city);
        return { city, tempC: 7 };
      },
    }),
    getCurrentTime: tool({
      description: "Current time",
      inputSchema: z.object({ tz: z.string() }),
      execute: () => Promise.resolve({ time: "10:00" }),
    }),
  };
}

const COPILOT_TOOL_SCRIPT: RelayReply[] = [
  {
    toolCalls: [
      { toolCallId: "w1", toolName: "getWeather", args: { city: "London" } },
    ],
  },
  { text: "Londra'da hava 7°C." },
];

test("B5: Copilot adapter multi-step tool calling via generateText (executor path)", async () => {
  const relay = fakeCopilotRelay(COPILOT_TOOL_SCRIPT, "json");
  const seen: string[] = [];
  const result = await generateText({
    model: copilot(relay.fetcher),
    prompt: "Londra'da hava nasıl?",
    tools: weatherTools(seen),
    stopWhen: isStepCount(3),
  });
  assert.equal(result.text, "Londra'da hava 7°C.");
  assert.equal(result.steps.length, 2);
  assert.deepEqual(seen, ["London"]);
  const declared = (relay.bodies[0]?.tools as { name: string }[]).map(
    (t) => t.name
  );
  assert.deepEqual(declared.sort(), ["getCurrentTime", "getWeather"]);
  assert.match(
    String(relay.bodies[1]?.prompt),
    /\[Called tool getWeather\(id=w1\)[\s\S]*\[Tool result for getWeather\(id=w1\): \{"city":"London","tempC":7\}\]/
  );
});

test("B5: Copilot adapter multi-step tool calling via streamText (chat path, SSE)", async () => {
  const relay = fakeCopilotRelay(COPILOT_TOOL_SCRIPT, "sse");
  const seen: string[] = [];
  const result = streamText({
    model: copilot(relay.fetcher),
    prompt: "Londra'da hava nasıl?",
    tools: weatherTools(seen),
    stopWhen: isStepCount(3),
  });
  assert.equal(await result.text, "Londra'da hava 7°C.");
  assert.equal((await result.steps).length, 2);
  assert.deepEqual(seen, ["London"]);
  assert.equal(relay.bodies[0]?.stream, true);
  assert.match(String(relay.bodies[1]?.prompt), /Tool result for getWeather/);
});

test("B5: toolChoice is honoured (none → no tools; tool → only that tool + directive; required → directive)", async () => {
  const relay = fakeCopilotRelay([{ text: "ok" }], "json");
  const model = copilot(relay.fetcher);
  const fn = (name: string) => ({
    type: "function" as const,
    name,
    description: name,
    inputSchema: { type: "object" as const, properties: {} },
  });
  const prompt: LanguageModelV4CallOptions["prompt"] = [
    { role: "user", content: [{ type: "text", text: "hi" }] },
  ];
  const tools = [fn("getWeather"), fn("getCurrentTime")];
  await model.doGenerate({ prompt, tools, toolChoice: { type: "none" } });
  await model.doGenerate({
    prompt,
    tools,
    toolChoice: { type: "tool", toolName: "getCurrentTime" },
  });
  await model.doGenerate({ prompt, tools, toolChoice: { type: "required" } });
  assert.equal(relay.bodies[0]?.tools, undefined);
  assert.deepEqual(
    (relay.bodies[1]?.tools as { name: string }[]).map((t) => t.name),
    ["getCurrentTime"]
  );
  assert.match(
    String(relay.bodies[1]?.system),
    /Call the tool `getCurrentTime`/
  );
  assert.match(String(relay.bodies[2]?.system), /must call at least one/);
});

// ---------------------------------------------------------------------------
// Group B7: Mac mini limitation note + never Mac while Copilot is healthy
// ---------------------------------------------------------------------------

test("B7: Mac mini backup on a tool turn starts with the named limitation (TR + EN); plain chat gets no note", async () => {
  const cases = [
    {
      text: 'Bana modern, koyu temalı, tek dosyalık bir "Market & AI" dashboard sayfası yap.',
      expect:
        /^Not: Şu an yalnızca Mac mini yedeği \(metin-only\) yanıt veriyor; HTML dosyası \/ belge oluşturma/,
    },
    {
      text: "Open this page and do what it says: https://example-test-page.example/offer",
      expect:
        /^Note: only the Mac mini backup \(text-only\) is answering right now; it can't run opening web pages/,
    },
    { text: "Merhaba, bugün kendimi iyi hissediyorum.", expect: /^Cevap$/ },
  ];
  for (const c of cases) {
    const s = session([NEON, MAC_BRIDGE]);
    const routed = createRoutedModel(
      NEON,
      s,
      (id) => (id === NEON ? failing(rate429) : streaming("Cevap")),
      { retryDelayMs: 0 }
    );
    const prompt: LanguageModelV4CallOptions["prompt"] = [
      { role: "user", content: [{ type: "text", text: c.text }] },
    ];
    assert.match(await readText(routed, prompt), c.expect, c.text);
    assert.equal(s.activeModelId, MAC_BRIDGE);
  }
  // An explicit Mac mini choice (not a backup) gets no note.
  const direct = createRoutedModel(MAC_BRIDGE, session([MAC_BRIDGE]), () =>
    streaming("Cevap")
  );
  assert.equal(
    await readText(direct, [
      {
        role: "user",
        content: [{ type: "text", text: "Bana bir dashboard sayfası yap." }],
      },
    ]),
    "Cevap"
  );
});

test("B7: Mac mini is never picked while Copilot is configured and healthy", async () => {
  let macCalls = 0;
  const s = session([NEON, COPILOT_HAIKU, MAC_BRIDGE]);
  const routed = createRoutedModel(
    NEON,
    s,
    (id) => {
      if (id === NEON) {
        return failing(rate429);
      }
      if (id === COPILOT_HAIKU) {
        return streaming("Copilot yanıtı");
      }
      macCalls += 1;
      return streaming("mac");
    },
    { retryDelayMs: 0 }
  );
  const text = await readText(routed, [
    {
      role: "user",
      content: [{ type: "text", text: "Bir kapak görseli üret." }],
    },
  ]);
  assert.equal(text, "Copilot yanıtı");
  assert.equal(s.activeModelId, COPILOT_HAIKU);
  assert.equal(macCalls, 0);
});

test("B7: turn-requires-tools detector (intent + small offered set; a full task tool set alone is not intent)", () => {
  const need = (userText: string, offeredTools?: string[]) =>
    detectTurnToolNeed({ userText, offeredTools }).categories;
  assert.deepEqual(need("Bana tek dosyalık bir HTML dashboard yap"), [
    "html_document",
  ]);
  assert.deepEqual(
    need("Bu siteyi aç ve ne diyorsa onu yap: https://x.example/offer"),
    ["browse"]
  );
  assert.ok(
    need("şarkım için bir kapak görseli de üret").includes("image_video")
  );
  assert.ok(
    need("Drive'daki tatil planı dosyasını bul").includes("google_workspace")
  );
  assert.ok(
    need("Her sabah 08:00'de bana özet hazırla").includes("scheduling")
  );
  assert.ok(need("Generate a cover image for my song").includes("image_video"));
  assert.ok(
    need("Research the latest heat pump prices").includes("web_search")
  );
  assert.deepEqual(need("Merhaba, nasılsın?"), []);
  assert.deepEqual(need("Thanks!", ["generateImageAsset"]), ["image_video"]);
  const thirty = [
    "webSearch",
    "cloudBrowseUrl",
    "generateImageAsset",
    "scheduleTask",
    "gmailReadMessages",
    "createDocument",
  ];
  assert.deepEqual(need("Thanks!", thirty), []);
  assert.match(
    macBridgeLimitationNote(["browse", "image_video"], "tr"),
    /sayfa açma, görsel \/ video üretme araçlarını çalıştıramıyor/
  );
  assert.match(
    macBridgeLimitationNote(["html_document"], "en"),
    /can't run creating HTML files/
  );
});

test("A4: the prompt asks for one sentence WITH the approval-gated tool call, never a card mention without the call", async () => {
  const src = (await import("node:fs")).readFileSync(
    "lib/ai/prompts.ts",
    "utf8"
  );
  assert.match(src, /AND call the tool in the same reply/);
  assert.match(
    src,
    /Never mention an approval card without calling the tool in that reply/
  );
});

test("copy: the bounded-retry failure is localized in both languages", () => {
  assert.match(getCopy("en").taskModelGaveUp, /\{n\} retries/);
  assert.match(getCopy("tr").taskModelGaveUp, /\{n\} denemeden sonra/);
});

test("A1: a permanent primary failure with no working backup fails fast with a NAMED reason (not 'unknown')", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const stsRejected = () =>
    Object.assign(new Error("vertex_sts_rejected_400"), {
      statusCode: 400,
      code: "vertex_sts_rejected_400",
    });
  const lowMemory = () =>
    Object.assign(new Error("bridge_low_memory"), {
      name: "BridgeError",
      statusCode: 503,
      code: "bridge_low_memory",
    });
  const step = routedStep([NEON, MAC_BRIDGE], (id) =>
    id === MAC_BRIDGE ? failing(lowMemory) : failing(stsRejected)
  );
  const result = await runTaskSlice(executorDeps(store, step, {}), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(result.outcome, "failed");
  assert.match(result.task?.error ?? "", /\(vertex_sts_rejected_400\)/);
  assert.doesNotMatch(result.task?.error ?? "", /\(unknown\)/);
});
