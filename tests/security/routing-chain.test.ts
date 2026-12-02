import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  LanguageModelV4,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { isStepCount, streamText, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { budgetModelMessages } from "../../lib/ai/context/budget";
import { safeModelError } from "../../lib/ai/context/errors";
import { DEFAULT_CHAT_MODEL } from "../../lib/ai/models";
import {
  COPILOT_HAIKU,
  HYDROGEN,
  premiumModels,
} from "../../lib/ai/routing/catalog";
import { usageCost } from "../../lib/ai/routing/cost";
import type { Invocation } from "../../lib/ai/routing/ledger";
import { createRoutedModel } from "../../lib/ai/routing/model";
import {
  failureKind,
  ModelFailure,
  mayFallback,
} from "../../lib/ai/routing/policy";
import type { InferenceSession } from "../../lib/ai/routing/session";

const usage: LanguageModelV4Usage = {
  inputTokens: { total: 1000, noCache: 500, cacheRead: 300, cacheWrite: 200 },
  outputTokens: { total: 100, text: 75, reasoning: 25 },
};
const complete: LanguageModelV4StreamPart = {
  type: "finish",
  finishReason: { unified: "stop", raw: "stop" },
  usage,
};
const text = (value: string): LanguageModelV4StreamPart[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: value },
  { type: "text-end", id: "t" },
  complete,
];
function fixture() {
  const calls: Invocation[] = [];
  const settled: {
    id: string;
    model: string;
    outcome: string;
    usage?: LanguageModelV4Usage;
  }[] = [];
  const session: InferenceSession = {
    available: [HYDROGEN, COPILOT_HAIKU],
    exposed: false,
    toolBoundary: false,
    fallbackUsed: false,
    ledger: {
      begin(call) {
        calls.push(call);
        return Promise.resolve(String(calls.length));
      },
      settle(id, model, outcome, reported) {
        settled.push({ id, model, outcome, usage: reported });
        return Promise.resolve();
      },
    },
  };
  return { session, calls, settled };
}
function mock(parts: LanguageModelV4StreamPart[] | Error): LanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: () => {
      if (parts instanceof Error) {
        return Promise.reject(parts);
      }
      return Promise.resolve({
        stream: new ReadableStream({
          start(c) {
            for (const p of parts) {
              c.enqueue(p);
            }
            c.close();
          },
        }),
      });
    },
  });
}
async function collect(
  model: LanguageModelV4,
  extra: Record<string, unknown> = {}
) {
  const result = await model.doStream({
    prompt: [{ role: "user", content: [{ type: "text", text: "Synthetic" }] }],
    ...extra,
  });
  const rows: LanguageModelV4StreamPart[] = [];
  const reader = result.stream.getReader();
  for (;;) {
    const part = await reader.read();
    if (part.done) {
      break;
    }
    rows.push(part.value);
  }
  return rows;
}
const transient = Object.assign(new Error("private upstream body"), {
  statusCode: 503,
});

test("Gemini 4 Hydrogen is the default; the catalogue holds only the Vertex and Copilot lanes, all at zero cash cost", () => {
  assert.equal(DEFAULT_CHAT_MODEL, HYDROGEN);
  assert.deepEqual(Object.keys(premiumModels).sort(), [
    "claude-haiku-5.5",
    "gemini-4-hydrogen",
    "gemini-4-neon",
    // Phase 5: the owner's Mac mini CLIs (subscription, $0 cash).
    "mac-bridge",
  ]);
  for (const entry of Object.values(premiumModels)) {
    assert.equal(
      entry.input + entry.output + entry.cached + entry.cacheWrite,
      0
    );
  }
});
test("provider usage keeps cached/write tokens and reasoning; subscription lanes cost nothing", () => {
  const cost = usageCost(HYDROGEN, usage);
  assert.ok(cost);
  assert.equal(cost.reasoning, 25);
  assert.equal(cost.input, 1000);
  assert.equal(cost.output, 100);
  assert.equal(cost.usd, 0);
  assert.equal(
    usageCost(HYDROGEN, {
      ...usage,
      inputTokens: { ...usage.inputTokens, total: undefined },
    }),
    null
  );
});
test("fallback policy excludes billing, shared rates, cancellation, auth, context and tool failures", () => {
  const base = {
    exposed: false,
    toolBoundary: false,
    used: false,
    available: true,
    cancelled: false,
  };
  for (const failure of [
    "billing",
    "rate",
    "cancelled",
    "auth",
    "context",
    "tool",
    "unavailable",
    "spend",
    "work_boundary",
  ] as const) {
    assert.equal(mayFallback({ ...base, failure }), false);
  }
  assert.equal(mayFallback({ ...base, failure: "transient" }), true);
  for (const key of ["exposed", "toolBoundary", "used", "cancelled"] as const) {
    assert.equal(
      mayFallback({ ...base, [key]: true, failure: "transient" }),
      false
    );
  }
  assert.equal(
    mayFallback({ ...base, available: false, failure: "structured" }),
    false
  );
  assert.equal(
    failureKind({
      statusCode: 429,
      data: { error: { code: "credit_balance_exhausted" } },
    }),
    "billing"
  );
  assert.equal(
    failureKind({
      statusCode: 429,
      data: { error: { code: "project_spend_limit_exceeded" } },
    }),
    "billing"
  );
});
test("successful bilingual Hydrogen response never invokes Haiku; a 503 goes straight to Haiku (Phase 5: no same-model retry when a backup lane exists)", async () => {
  const f = fixture();
  const selected: string[] = [];
  const model = createRoutedModel(HYDROGEN, f.session, (id) => {
    selected.push(id);
    return mock(text("Merhaba! Hello!"));
  });
  await collect(model);
  assert.deepEqual(selected, [HYDROGEN]);
  assert.equal(f.calls.length, 1);
  const g = fixture();
  const fallback: string[] = [];
  const result = await collect(
    createRoutedModel(
      HYDROGEN,
      g.session,
      (id) => {
        fallback.push(id);
        return mock(id === HYDROGEN ? transient : text("English follow-up"));
      },
      { retryDelayMs: 0 }
    )
  );
  // Adapters are created once per model; no same-model retry before Haiku.
  assert.deepEqual(fallback, [HYDROGEN, COPILOT_HAIKU]);
  assert.deepEqual(
    g.calls.map((call) => call.model),
    [HYDROGEN, COPILOT_HAIKU]
  );
  assert.equal(g.calls[1].fallbackReason, "transient");
  assert.equal(g.settled[1].usage, usage);
  assert.equal(result.filter((p) => p.type === "text-delta").length, 1);
  await assert.rejects(
    collect(
      createRoutedModel(HYDROGEN, fixture().session, () => mock(transient), {
        retryDelayMs: 0,
      })
    ),
    /model_transient/
  );
});
test("partial text, emitted tools, unavailable Haiku and cancellation never start a second answer", async () => {
  for (const parts of [
    [...text("Partial").slice(0, -1), { type: "error", error: transient }],
    [
      {
        type: "tool-call",
        toolCallId: "one",
        toolName: "consequential",
        input: "{}",
      },
      { type: "error", error: transient },
    ],
  ] as LanguageModelV4StreamPart[][]) {
    const f = fixture();
    let count = 0;
    await assert.rejects(
      collect(
        createRoutedModel(HYDROGEN, f.session, () => {
          count++;
          return mock(parts);
        })
      ),
      /model_transient/
    );
    assert.equal(count, 1);
    assert.equal(f.calls.length, 1);
  }
  const f = fixture();
  f.session.available = [HYDROGEN];
  await assert.rejects(
    collect(
      createRoutedModel(HYDROGEN, f.session, () => mock(transient), {
        retryDelayMs: 0,
      })
    ),
    /model_transient/
  );
  // One same-model retry; no other lane is available, so no second model.
  assert.deepEqual(
    f.calls.map((call) => call.model),
    [HYDROGEN, HYDROGEN]
  );
  const abort = new AbortController();
  abort.abort();
  const g = fixture();
  await assert.rejects(
    collect(
      createRoutedModel(HYDROGEN, g.session, () => mock(text("never"))),
      { abortSignal: abort.signal }
    )
  );
  assert.equal(g.calls.length, 0);
});
test("invalid structured output is validated before exposure; only valid Haiku output is released", async () => {
  const f = fixture();
  const rows = await collect(
    createRoutedModel(HYDROGEN, f.session, (id) =>
      mock(text(id === HYDROGEN ? '{"count":"wrong"}' : '{"count":2}'))
    ),
    {
      responseFormat: {
        type: "json",
        schema: {
          type: "object",
          properties: { count: { type: "number" } },
          required: ["count"],
          additionalProperties: false,
        },
      },
    }
  );
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].fallbackReason, "structured");
  assert.deepEqual(
    rows.filter((p) => p.type === "text-delta").map((p) => p.delta),
    ['{"count":2}']
  );
  assert.equal(f.settled[0].usage, usage); // Failed quality attempt still costs money.
});
test("model-aware context retains long recent History; full original messages are untouched", () => {
  const messages = Array.from({ length: 70 }, (_, i) => ({
    role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content: `turn ${i} ${"bilingual history ".repeat(30)}`,
  }));
  const saved = JSON.stringify(messages);
  const result = budgetModelMessages({
    messages,
    system: "stable",
    toolCount: 0,
    requestBudget: premiumModels[HYDROGEN].inferenceBudget,
    maxOutputTokens: 2048,
  });
  assert.ok(result.messages.length > 6);
  assert.equal(result.tooLarge, false);
  assert.equal(JSON.stringify(messages), saved);
  assert.equal(result.messages.at(-1)?.content, messages.at(-1)?.content);
  assert.doesNotMatch(
    safeModelError(new ModelFailure("billing"), "Hello"),
    /private|JSON|recharge/
  );
});

test("multi-step execution cannot replay a completed consequential tool through fallback", async () => {
  const f = fixture();
  let executed = 0;
  const selected: string[] = [];
  let step = 0;
  const model = createRoutedModel(HYDROGEN, f.session, (id) => {
    selected.push(id);
    step++;
    return mock(
      step === 1
        ? [
            {
              type: "tool-call",
              toolCallId: "write-once",
              toolName: "save",
              input: "{}",
            },
            {
              ...complete,
              finishReason: { unified: "tool-calls", raw: "tool_calls" },
            },
          ]
        : transient
    );
  });
  const result = streamText({
    model,
    prompt: "Synthetic approved local write",
    tools: {
      save: tool({
        inputSchema: z.object({}),
        execute: () => {
          executed++;
          return Promise.resolve({ saved: true });
        },
      }),
    },
    stopWhen: isStepCount(2),
    maxRetries: 0,
    onError: () => {
      /* Assert the stream error below; do not log fake private errors. */
    },
  });
  const reader = result.stream.getReader();
  const partTypes: string[] = [];
  await assert.rejects(async () => {
    for (;;) {
      const part = await reader.read();
      if (part.done) {
        break;
      }
      partTypes.push(part.value.type);
    }
  }, /model_transient/);
  assert.equal(executed, 1);
  assert.deepEqual(selected, [HYDROGEN, HYDROGEN]);
  assert.equal(f.calls.length, 2);
  assert.ok(partTypes.includes("tool-result"));
  assert.equal(f.settled.at(-1)?.outcome, "transient_after_tool");
});

test("cancelling a live provider stream stops generation and retains unknown-usage reservation", async () => {
  const f = fixture();
  let cancelled = 0;
  const source = new MockLanguageModelV4({
    doStream: () =>
      Promise.resolve({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({
              type: "text-delta",
              id: "t",
              delta: "Partial",
            });
          },
          cancel() {
            cancelled++;
          },
        }),
      }),
  });
  const result = await createRoutedModel(
    HYDROGEN,
    f.session,
    () => source
  ).doStream({ prompt: [] });
  const reader = result.stream.getReader();
  await reader.read();
  await reader.read();
  await reader.cancel();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(cancelled, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.settled.length, 1);
  assert.equal(f.settled[0].outcome, "cancelled");
  assert.equal(f.settled[0].usage, undefined);
});

test("a token-limited partial reply remains interrupted and cannot silently fallback", async () => {
  const f = fixture();
  let calls = 0;
  const model = createRoutedModel(HYDROGEN, f.session, () => {
    calls++;
    return mock([
      ...text("A partial answer").slice(0, -1),
      {
        ...complete,
        finishReason: { unified: "length", raw: "max_output_tokens" },
      },
    ]);
  });
  await assert.rejects(collect(model), /model_unavailable/);
  assert.equal(calls, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.settled[0].usage, usage);
  assert.equal(f.settled[0].outcome, "unavailable");
});
