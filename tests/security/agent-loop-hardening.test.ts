import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelMessage, ToolSet } from "ai";
import { tool } from "ai";
import { z } from "zod";
import {
  MAX_AGENT_STEPS,
  planAgentStep,
  tallyToolFailures,
} from "../../lib/ai/agent-loop-guard";
import { budgetModelMessages } from "../../lib/ai/context/budget";
import { classifyReplyError } from "../../lib/ai/context/errors";
import {
  budgetWithToolTrimming,
  ContextBudgetError,
  TRIMMED_MARKER,
  trimText,
  trimToolResultsToFit,
} from "../../lib/ai/context/trim-tool-results";
import { createCloudComputerTools } from "../../lib/ai/tools/cloud-computer";
import { createFirecrawlTools } from "../../lib/ai/tools/firecrawl";
import { createGoogleConnectorTools } from "../../lib/ai/tools/google-connectors";
import {
  createPerStepLimiter,
  PAGE_CAP_MESSAGE,
} from "../../lib/ai/tools/per-step-limit";
import {
  CLOUD_BROWSE_MAX_CHARS,
  truncatePageText,
} from "../../lib/cloud-computer/client";
import { createInMemoryCloudLifecycleStore } from "../../lib/cloud-computer/lifecycle";
import {
  clearGoogleDeadGrantCache,
  GOOGLE_RECONNECT_MESSAGE,
  GOOGLE_RECONNECT_MESSAGE_TR,
  GOOGLE_VAULT_SECRET_NAMES,
  resolveGoogleAccessTokenFromVault,
} from "../../lib/connectors/google-vault-auth";
import { generateVideo, IMAGE_COST_NOTE } from "../../lib/media/media-studio";
import { createInMemoryExecutionJournalStore } from "../../lib/safety/approval-preferences";
import { readCheckpoint } from "../../lib/tasks/checkpoint";
import { type RunModelStep, runTaskSlice } from "../../lib/tasks/executor";
import { createInMemoryTaskStore } from "../../lib/tasks/runner";
import { createInMemoryVaultStore } from "../../lib/vault/secret-vault";

const SECRET = "test-cloud-computer-hmac-secret-32-chars-long";
const VAULT_KEY = "test-vault-master-key-32-chars-minimum!!";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function browseStep(ids: string[], chars: number): ModelMessage[] {
  return [
    {
      role: "assistant",
      content: ids.map((id) => ({
        type: "tool-call" as const,
        toolCallId: id,
        toolName: "cloudBrowseUrl",
        input: { url: `https://example.com/${id}` },
      })),
    },
    {
      role: "tool",
      content: ids.map((id) => ({
        type: "tool-result" as const,
        toolCallId: id,
        toolName: "cloudBrowseUrl",
        output: {
          type: "json" as const,
          value: {
            status: "ok",
            url: `https://example.com/${id}`,
            title: `Page ${id}`,
            content: `<untrusted_content source="cloudBrowse:example.com" trust="untrusted" suspicious="false">\n${"ranking row ".repeat(Math.ceil(chars / 12)).slice(0, chars)}\n</untrusted_content>`,
          },
        },
      })),
    },
  ];
}

function toolResult(
  toolName: string,
  id: string,
  value: unknown
): ModelMessage {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: id,
        toolName,
        output: { type: "json", value: value as never },
      },
    ],
  };
}

function toolCall(toolName: string, id: string): ModelMessage {
  return {
    role: "assistant",
    content: [{ type: "tool-call", toolCallId: id, toolName, input: {} }],
  };
}

const user = (text: string): ModelMessage => ({ role: "user", content: text });

// ---------------------------------------------------------------------------
// 1. Trim instead of crashing
// ---------------------------------------------------------------------------

test("trimText keeps untrusted fences closed and adds the marker", () => {
  const fenced = `<untrusted_content source="x">\n${"a".repeat(2000)}\n</untrusted_content>`;
  const out = trimText(fenced, 300);
  assert.ok(out.endsWith(TRIMMED_MARKER));
  assert.match(out, /<\/untrusted_content>\n\[…trimmed to fit context\]$/);
  assert.equal(trimText("short", 300), "short");
});

test("trimToolResultsToFit trims older steps first, then the latest step, and never mutates input", () => {
  const messages: ModelMessage[] = [
    user("rank AI tools"),
    ...browseStep(["a"], 5000),
    ...browseStep(["b"], 5000),
    ...browseStep(["c"], 5000),
  ];
  const before = JSON.stringify(messages);
  const size = (m: ModelMessage[]) => JSON.stringify(m).length;

  // Budget that fits once the two older steps are trimmed.
  const target = size(messages) - 2 * 4000;
  const res = trimToolResultsToFit(messages, (m) => size(m) <= target);
  assert.equal(res.fits, true);
  assert.equal(res.trimmedCount, 2);
  assert.equal(JSON.stringify(messages), before, "input must not change");
  const text = (i: number) => JSON.stringify(res.messages[i]);
  assert.match(text(2), /trimmed to fit context/);
  assert.match(text(4), /trimmed to fit context/);
  assert.doesNotMatch(text(6), /trimmed to fit context/, "latest step kept");
  // Status fields stay so failure detection still works after trimming.
  const trimmedValue = (
    res.messages[2] as { content: Array<{ output: { value: unknown } }> }
  ).content[0].output.value as Record<string, unknown>;
  assert.equal(trimmedValue.status, "ok");
  assert.equal(trimmedValue.url, "https://example.com/a");

  // A tighter budget trims the latest step too.
  const tight = trimToolResultsToFit(
    messages,
    (m) => size(m) <= size(messages) - 3 * 4000
  );
  assert.equal(tight.fits, true);
  assert.match(JSON.stringify(tight.messages[6]), /trimmed to fit context/);
});

test("six parallel browse results no longer abort the turn: budget trims tool output instead", () => {
  const messages: ModelMessage[] = [
    user("Daily AI tool rankings & weekly GitHub/HF repo rankings"),
    ...browseStep(["p1", "p2", "p3", "p4", "p5", "p6"], 6000),
  ];
  const args = {
    messages,
    system: "Be concise.",
    toolCount: 6,
    maxOutputTokens: 1024,
    requestBudget: 12_000,
  };
  // This is exactly what used to throw chat_context_budget.
  assert.equal(budgetModelMessages(args).tooLarge, true);
  const out = budgetWithToolTrimming(args);
  assert.equal(out.tooLarge, false);
  assert.ok(out.trimmedToolResults > 0);
  assert.match(JSON.stringify(out.messages), /trimmed to fit context/);
  // Latest user request survives.
  assert.ok(
    out.messages.some(
      (m) => m.role === "user" && String(m.content).includes("rankings")
    )
  );
});

test("budgetWithToolTrimming throws a named, plain-language error only when nothing can fit", () => {
  const args = {
    messages: [user("x".repeat(40_000))],
    system: "Be concise.",
    toolCount: 0,
    requestBudget: 4000,
  };
  assert.throws(
    () => budgetWithToolTrimming(args),
    (err: unknown) =>
      err instanceof ContextBudgetError &&
      err.name === "ContextBudgetError" &&
      /too long to answer/.test(err.message)
  );
  try {
    budgetWithToolTrimming(args);
  } catch (err) {
    assert.equal(classifyReplyError(err).code, "context");
  }
});

test("cloudBrowseUrl page text is cut at 2200 chars with a clear marker", () => {
  assert.equal(CLOUD_BROWSE_MAX_CHARS, 2200);
  const out = truncatePageText("x".repeat(9000));
  assert.ok(out.endsWith("\n…[page truncated at 2200 chars]"));
  assert.equal(out.indexOf("\n…["), 2200);
  assert.equal(truncatePageText("short page"), "short page");
});

// ---------------------------------------------------------------------------
// 2. Browse cap + circuit breaker + step cap
// ---------------------------------------------------------------------------

test("per-step limiter: 2 per step key, new step key resets", () => {
  const limiter = createPerStepLimiter(2);
  const stepA: unknown[] = [];
  const stepB: unknown[] = [];
  assert.equal(limiter.tryAcquire({ messages: stepA }), true);
  assert.equal(limiter.tryAcquire({ messages: stepA }), true);
  assert.equal(limiter.tryAcquire({ messages: stepA }), false);
  assert.equal(limiter.tryAcquire({ messages: stepB }), true);
});

test("cloudBrowseUrl: at most 2 fetches per step, extra calls skipped without fetching; text capped", async () => {
  let fetches = 0;
  const tools = createCloudComputerTools({
    userId: "owner-1",
    relayUrl: "https://relay.example.test",
    hmacSecret: SECRET,
    signingSecret: SECRET,
    lifecycleStore: createInMemoryCloudLifecycleStore(),
    fetchImpl: () => {
      fetches += 1;
      return Promise.resolve(
        Response.json({
          status: "ok",
          url: "https://example.com/page",
          title: "Rankings",
          text: "row ".repeat(3000),
        })
      );
    },
  });
  assert.match(
    String(tools.cloudBrowseUrl.description),
    /At most 2 pages per step/
  );
  const execute = tools.cloudBrowseUrl.execute as unknown as (
    input: { url: string },
    options: { toolCallId: string; messages: ModelMessage[] }
  ) => Promise<Record<string, unknown>>;
  const stepMessages: ModelMessage[] = [user("rank")];
  const results = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((n) =>
      execute(
        { url: `https://example.com/${n}` },
        { toolCallId: `b${n}`, messages: stepMessages }
      )
    )
  );
  assert.equal(fetches, 2);
  assert.equal(results.filter((r) => r.status === "ok").length, 2);
  const skipped = results.filter((r) => r.status === "skipped");
  assert.equal(skipped.length, 4);
  assert.equal(skipped[0].message, PAGE_CAP_MESSAGE);
  assert.match(String(results[0].content), /page truncated at 2200 chars/);
  assert.ok(String(results[0].content).length < 2600);

  // Next step (new messages array): two more fetches allowed.
  await execute(
    { url: "https://example.com/7" },
    { toolCallId: "b7", messages: [...stepMessages] }
  );
  assert.equal(fetches, 3);
  // Skipped calls are not failures for the circuit breaker.
  assert.equal(
    tallyToolFailures([
      user("rank"),
      toolResult("cloudBrowseUrl", "b3", skipped[0]),
    ]).total,
    0
  );
});

test("firecrawlScrape is capped at 2 per step too", async () => {
  let fetches = 0;
  const tools = createFirecrawlTools({
    apiKey: "fc-test-key",
    fetchImpl: () => {
      fetches += 1;
      return Promise.resolve(
        Response.json({
          success: true,
          data: { markdown: "# Page", metadata: { title: "Page" } },
        })
      );
    },
  });
  assert.match(
    String(tools.firecrawlScrape.description),
    /At most 2 pages per step/
  );
  const execute = tools.firecrawlScrape.execute as unknown as (
    input: { url: string },
    options: { toolCallId: string; messages: ModelMessage[] }
  ) => Promise<{ status: string }>;
  const stepMessages: ModelMessage[] = [user("scrape")];
  const results = await Promise.all(
    [1, 2, 3].map((n) =>
      execute(
        { url: `https://example.com/${n}` },
        { toolCallId: `f${n}`, messages: stepMessages }
      )
    )
  );
  assert.equal(fetches, 2);
  assert.equal(results.filter((r) => r.status === "skipped").length, 1);
});

test("circuit breaker: a tool failing twice is switched off; 3 failures force a text-only step", () => {
  const tools = ["cloudBrowseUrl", "webSearch", "getWeather"] as const;
  const fail = (name: string, id: string) =>
    toolResult(name, id, { status: "error", message: "relay timeout" });

  const oneFailure = planAgentStep({
    messages: [
      user("q"),
      toolCall("cloudBrowseUrl", "1"),
      fail("cloudBrowseUrl", "1"),
    ],
    stepNumber: 1,
    maxSteps: MAX_AGENT_STEPS,
    activeTools: tools,
  });
  assert.equal(oneFailure.textOnly, false);
  assert.deepEqual(oneFailure.disabledTools, []);

  // Two identical failures count twice (no de-duplication).
  const twoFailures = planAgentStep({
    messages: [
      user("q"),
      toolCall("cloudBrowseUrl", "1"),
      fail("cloudBrowseUrl", "1"),
      toolCall("cloudBrowseUrl", "2"),
      fail("cloudBrowseUrl", "2"),
    ],
    stepNumber: 2,
    maxSteps: MAX_AGENT_STEPS,
    activeTools: tools,
  });
  assert.equal(twoFailures.textOnly, false);
  assert.deepEqual(twoFailures.disabledTools, ["cloudBrowseUrl"]);
  assert.deepEqual(twoFailures.activeTools, ["webSearch", "getWeather"]);
  assert.match(twoFailures.note, /cloudBrowseUrl/);

  const threeFailures = planAgentStep({
    messages: [
      user("q"),
      toolCall("cloudBrowseUrl", "1"),
      fail("cloudBrowseUrl", "1"),
      fail("cloudBrowseUrl", "2"),
      fail("webSearch", "3"),
    ],
    stepNumber: 3,
    maxSteps: MAX_AGENT_STEPS,
    activeTools: tools,
  });
  assert.equal(threeFailures.textOnly, true);
  assert.equal(threeFailures.reason, "failures");
  assert.deepEqual(threeFailures.activeTools, []);
  assert.match(threeFailures.note, /Answer the user plainly/);
  assert.match(threeFailures.note, /webSearch/);

  // Failures from an earlier turn (before the latest user message) don't count.
  const earlierTurn = planAgentStep({
    messages: [
      user("old"),
      fail("cloudBrowseUrl", "1"),
      fail("cloudBrowseUrl", "2"),
      fail("cloudBrowseUrl", "3"),
      user("new"),
    ],
    stepNumber: 1,
    maxSteps: MAX_AGENT_STEPS,
    activeTools: tools,
  });
  assert.equal(earlierTurn.textOnly, false);
  assert.deepEqual(earlierTurn.disabledTools, []);
});

test("step cap: the last allowed step is text-only so the user gets an answer", () => {
  assert.equal(MAX_AGENT_STEPS, 8);
  const tools = ["webSearch"] as const;
  const mid = planAgentStep({
    messages: [user("q")],
    stepNumber: 6,
    maxSteps: 8,
    activeTools: tools,
  });
  assert.equal(mid.textOnly, false);
  const last = planAgentStep({
    messages: [user("q")],
    stepNumber: 7,
    maxSteps: 8,
    activeTools: tools,
  });
  assert.equal(last.textOnly, true);
  assert.equal(last.reason, "step_cap");
  assert.match(last.note, /last step/);
  // Single-step turns with no tools are untouched.
  const single = planAgentStep({
    messages: [user("hi")],
    stepNumber: 0,
    maxSteps: 1,
    activeTools: [],
  });
  assert.equal(single.textOnly, false);
});

test("background executor: hard cap of 8 model steps, the 8th is text-only and the task succeeds", async () => {
  const store = createInMemoryTaskStore();
  const task = await store.enqueueTask({
    userId: "11111111-1111-4111-8111-111111111111",
    kind: "research",
    title: "Loop forever",
    prompt: "Keep researching.",
    riskLevel: "low",
  });
  const toolCounts: number[] = [];
  let calls = 0;
  const step: RunModelStep = async ({ tools }) => {
    await Promise.resolve();
    calls += 1;
    toolCounts.push(Object.keys(tools).length);
    if (Object.keys(tools).length === 0) {
      return {
        text: "Final answer from what I have.",
        toolCallCount: 0,
        responseMessages: [
          {
            role: "assistant",
            content: [{ type: "text", text: "Final answer from what I have." }],
          },
        ],
      };
    }
    return {
      text: "",
      toolCallCount: 1,
      responseMessages: [
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: `c${calls}`,
              toolName: "ping",
              input: {},
            },
          ],
        },
      ],
    };
  };
  const pingTools: ToolSet = {
    ping: tool({
      description: "ping",
      inputSchema: z.object({}),
      execute: async () => {
        await Promise.resolve();
        return { ok: true };
      },
    }),
  };
  const result = await runTaskSlice(
    {
      store,
      journal: createInMemoryExecutionJournalStore(),
      buildTools: () => pingTools,
      runModelStep: step,
      bootId: "boot-a",
    },
    { taskId: task.id, deadlineAt: Date.now() + 60 * 60 * 1000 }
  );
  assert.equal(result.outcome, "succeeded");
  assert.equal(calls, 8);
  assert.equal(toolCounts.at(-1), 0, "last step has no tools");
  assert.ok(toolCounts.slice(0, 7).every((n) => n > 0));
  assert.equal(result.task?.output, "Final answer from what I have.");
  assert.equal(
    readCheckpoint(result.task?.checkpoint, task.prompt).modelCalls,
    8
  );
});

// ---------------------------------------------------------------------------
// 3. Honest Google token + media
// ---------------------------------------------------------------------------

async function googleVault() {
  const v = createInMemoryVaultStore(VAULT_KEY);
  const put = (name: string, plaintext: string) =>
    v.upsertSecret({ userId: "owner-g", name, provider: "google", plaintext });
  await put(GOOGLE_VAULT_SECRET_NAMES.refreshToken, "revoked-refresh-token");
  await put(
    GOOGLE_VAULT_SECRET_NAMES.clientId,
    "1234567890-abc.apps.googleusercontent.com"
  );
  await put(GOOGLE_VAULT_SECRET_NAMES.clientSecret, "test-client-secret");
  return v;
}

test("invalid_grant: one clear non-retryable reconnect message (EN + TR), no repeated token calls or logs", async () => {
  clearGoogleDeadGrantCache();
  const vaultStore = await googleVault();
  let tokenCalls = 0;
  const fetchImpl = ((url: string | URL | Request) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      tokenCalls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
        })
      );
    }
    return Promise.resolve(new Response("{}", { status: 500 }));
  }) as typeof fetch;

  const logged: unknown[] = [];
  const prevError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  try {
    const first = await resolveGoogleAccessTokenFromVault({
      userId: "owner-g",
      vaultStore,
      fetchImpl,
    });
    assert.equal(first.ok, false);
    if (!first.ok) {
      assert.equal(first.code, "oauth_refresh_failed");
      assert.equal(first.message, GOOGLE_RECONNECT_MESSAGE);
      assert.equal(first.messageTr, GOOGLE_RECONNECT_MESSAGE_TR);
      assert.equal(first.retryable, false);
    }

    const tools = createGoogleConnectorTools({
      userId: "owner-g",
      vaultStore,
      fetchImpl,
    });
    const execute = tools.gmailReadMessages.execute as unknown as (
      input: Record<string, never>,
      options: { toolCallId: string; messages: ModelMessage[] }
    ) => Promise<Record<string, unknown>>;
    const out = await execute({}, { toolCallId: "g1", messages: [] });
    await execute({}, { toolCallId: "g2", messages: [] });
    assert.equal(out.status, "reconnect_required");
    assert.equal(out.message, GOOGLE_RECONNECT_MESSAGE);
    assert.equal(out.messageTr, GOOGLE_RECONNECT_MESSAGE_TR);
    assert.equal(out.retryable, false);

    assert.equal(tokenCalls, 1, "dead grant is not retried");
    assert.equal(logged.length, 1, "logged once");

    // Circuit breaker switches Gmail off after this single failure.
    const plan = planAgentStep({
      messages: [
        user("check mail"),
        toolResult("gmailReadMessages", "g1", out),
      ],
      stepNumber: 1,
      maxSteps: MAX_AGENT_STEPS,
      activeTools: ["gmailReadMessages", "webSearch"],
    });
    assert.deepEqual(plan.disabledTools, ["gmailReadMessages"]);
    assert.deepEqual(plan.activeTools, ["webSearch"]);
  } finally {
    console.error = prevError;
    clearGoogleDeadGrantCache();
  }
});

test("video generation is honest when not connected: nothing started, no task left running", async () => {
  const prevVertex = process.env.GOOGLE_VERTEX_PROJECT_ID;
  process.env.GOOGLE_VERTEX_PROJECT_ID = "";
  const taskStore = createInMemoryTaskStore();
  let fetches = 0;
  const fetchImpl = (() => {
    fetches += 1;
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as typeof fetch;
  try {
    // No credentials at all.
    const noAuth = await generateVideo({
      userId: "owner-v",
      prompt: "Waves on pebbles",
      vaultStore: createInMemoryVaultStore(VAULT_KEY),
      taskStore,
      fetchImpl,
    });
    assert.equal(noAuth.status, "setup_required");
    assert.match(
      (noAuth as { message: string }).message,
      /isn't connected yet/
    );

    // Credentials but no background runner: fails at once, task not running.
    const vault = createInMemoryVaultStore(VAULT_KEY);
    await vault.upsertSecret({
      userId: "owner-v",
      name: "GEMINI_API_KEY",
      provider: "google",
      plaintext: "AIzaSyTestFakeKey123456",
    });
    const noRunner = await generateVideo({
      userId: "owner-v",
      prompt: "Waves on pebbles",
      vaultStore: vault,
      taskStore,
      fetchImpl,
      ledger: {
        begin: () => Promise.resolve("u1"),
        settle: () => Promise.resolve(),
      } as never,
    });
    assert.equal(noRunner.status, "error");
    assert.match(
      (noRunner as { message: string }).message,
      /isn't connected yet/
    );
    assert.doesNotMatch(JSON.stringify(noRunner), /operations\//);
    const tasks = await taskStore.listTasks({ userId: "owner-v" });
    assert.ok(tasks.every((t) => t.status !== "running"));
    assert.equal(fetches, 0, "no video request was sent");
  } finally {
    if (prevVertex === undefined) {
      Reflect.deleteProperty(process.env, "GOOGLE_VERTEX_PROJECT_ID");
    } else {
      process.env.GOOGLE_VERTEX_PROJECT_ID = prevVertex;
    }
  }
  assert.match(IMAGE_COST_NOTE, /paid Google image-model call/);
});
