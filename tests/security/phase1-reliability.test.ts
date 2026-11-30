import assert from "node:assert/strict";
import { test } from "node:test";
import type { InferUIMessageChunk } from "ai";
import {
  lastReplyError,
  resolveChatReplyIndicatorState,
} from "../../lib/ai/chat-status-indicator";
import {
  classifyReplyError,
  describeReplyError,
  formatReplyError,
  parseReplyErrorRef,
  REPLY_ERROR_CODES,
  replyErrorAllowsContinue,
  safeModelError,
} from "../../lib/ai/context/errors";
import {
  safeUIStream,
  turnDeadlineError,
} from "../../lib/ai/conversation-state";
import { ModelFailure } from "../../lib/ai/routing/policy";
import {
  fetchWithStreamTimers,
  resolveFirstByteTimeoutMs,
  resolveIdleTimeoutMs,
  StreamTimeoutError,
  turnDeadlineMs,
} from "../../lib/ai/stream-timers";
import { createVertexGeminiAdapter } from "../../lib/ai/vertex-model";
import type { ChatMessage } from "../../lib/types";
import { getCopy } from "../../lib/ui-copy";

const enc = new TextEncoder();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fake upstream: emits `chunks` with per-chunk delays and honours abort like real fetch. */
function fakeStreamingFetch(opts: {
  headerDelayMs?: number;
  chunks: { delayMs: number; text: string }[];
  stallAfter?: boolean;
}): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    const signal = init?.signal;
    if (opts.headerDelayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, opts.headerDelayMs);
        signal?.addEventListener("abort", () => {
          clearTimeout(t);
          reject(signal.reason);
        });
      });
    }
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        let aborted = false;
        signal?.addEventListener("abort", () => {
          aborted = true;
          try {
            controller.error(signal.reason);
          } catch {
            /* already closed */
          }
        });
        for (const c of opts.chunks) {
          await sleep(c.delayMs);
          if (aborted) {
            return;
          }
          controller.enqueue(enc.encode(c.text));
        }
        if (opts.stallAfter) {
          return; // never closes; only an abort ends it
        }
        if (!aborted) {
          controller.close();
        }
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
}

async function readAll(res: Response): Promise<string> {
  return await res.text();
}

test("first-byte timer fires when headers never arrive", async () => {
  const started = Date.now();
  await assert.rejects(
    fetchWithStreamTimers(
      fakeStreamingFetch({ headerDelayMs: 5000, chunks: [] }),
      "https://example.test",
      {},
      { firstByteMs: 120, idleMs: 1000 }
    ),
    (err: unknown) =>
      err instanceof StreamTimeoutError &&
      err.phase === "first_byte" &&
      err.code === "vertex_timeout_first_byte"
  );
  assert.ok(Date.now() - started < 2000);
});

test("first-byte timer also covers headers-then-silence", async () => {
  const res = await fetchWithStreamTimers(
    fakeStreamingFetch({ chunks: [], stallAfter: true }),
    "https://example.test",
    {},
    { firstByteMs: 120, idleMs: 5000 }
  );
  await assert.rejects(
    readAll(res),
    (err: unknown) =>
      err instanceof StreamTimeoutError && err.phase === "first_byte"
  );
});

test("a reply that keeps streaming is never cut, even past the first-byte budget", async () => {
  // 12 chunks × 60 ms ≈ 720 ms total, far beyond firstByte=150 and idle=200.
  const chunks = Array.from({ length: 12 }, (_, i) => ({
    delayMs: 60,
    text: `chunk${i};`,
  }));
  const started = Date.now();
  const res = await fetchWithStreamTimers(
    fakeStreamingFetch({ chunks }),
    "https://example.test",
    {},
    { firstByteMs: 150, idleMs: 200 }
  );
  const text = await readAll(res);
  assert.equal(text.split(";").filter(Boolean).length, 12);
  assert.ok(Date.now() - started > 600, "stream ran longer than both timers");
});

test("idle timer fires when the stream stalls mid-reply", async () => {
  const res = await fetchWithStreamTimers(
    fakeStreamingFetch({
      chunks: [{ delayMs: 10, text: "partial" }],
      stallAfter: true,
    }),
    "https://example.test",
    {},
    { firstByteMs: 1000, idleMs: 150 }
  );
  const reader = res.body?.getReader();
  assert.ok(reader);
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), "partial");
  await assert.rejects(
    reader.read(),
    (err: unknown) =>
      err instanceof StreamTimeoutError &&
      err.phase === "idle" &&
      err.code === "vertex_timeout_idle"
  );
});

test("a caller abort is passed through, not relabelled as a timeout", async () => {
  const caller = new AbortController();
  setTimeout(() => caller.abort(new Error("user_cancelled")), 50);
  await assert.rejects(
    fetchWithStreamTimers(
      fakeStreamingFetch({ headerDelayMs: 5000, chunks: [] }),
      "https://example.test",
      {},
      { firstByteMs: 2000, idleMs: 2000, callerSignal: caller.signal }
    ),
    (err: unknown) => !(err instanceof StreamTimeoutError)
  );
});

test("env overrides: VERTEX_UPSTREAM_TIMEOUT_MS is first byte, VERTEX_IDLE_TIMEOUT_MS is idle", () => {
  assert.equal(resolveFirstByteTimeoutMs(35_000, undefined, {}), 35_000);
  assert.equal(
    resolveFirstByteTimeoutMs(55_000, undefined, {
      VERTEX_UPSTREAM_TIMEOUT_MS: "2000",
    }),
    2000
  );
  assert.equal(resolveIdleTimeoutMs(undefined, {}), 30_000);
  assert.equal(
    resolveIdleTimeoutMs(undefined, { VERTEX_IDLE_TIMEOUT_MS: "1000" }),
    1000
  );
  assert.equal(
    resolveIdleTimeoutMs(undefined, { VERTEX_IDLE_TIMEOUT_MS: "nonsense" }),
    30_000
  );
});

test("turn deadline is derived from maxDuration minus a safety margin", () => {
  assert.equal(turnDeadlineMs(300), 280_000);
  assert.equal(turnDeadlineMs(180), 160_000);
});

test("Vertex adapter surfaces a forced first-byte timeout as a named error", async () => {
  const adapter = createVertexGeminiAdapter("gemini-4-hydrogen", {
    fetcher: fakeStreamingFetch({ headerDelayMs: 5000, chunks: [] }),
    getAccessToken: () => Promise.resolve("synthetic-token"),
    projectId: "synthetic-project",
    timeoutMs: 300,
  });
  let caught: unknown = null;
  try {
    await adapter.doStream({
      prompt: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
    });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof StreamTimeoutError);
  // Wrapped the way the routed model wraps it.
  const wrapped = new ModelFailure("transient", {
    statusCode: 504,
    upstreamCode: "vertex_timeout_first_byte",
    upstreamName: "VertexTimeoutError",
  });
  for (const e of [caught, wrapped]) {
    assert.equal(classifyReplyError(e).code, "timeout_first_byte");
  }
  const en = safeModelError(wrapped, "Hello", { locale: "en" });
  const tr = safeModelError(wrapped, "Hello", { locale: "tr" });
  assert.match(en, /didn't start replying in time/);
  assert.match(en, /Ref: [2-9A-Z]{8}$/);
  assert.match(tr, /zamanında yanıt vermeye başlamadı/);
  assert.match(tr, /Referans: [2-9A-Z]{8}$/);
});

test("Vertex adapter streams past the old total cap and stops on idle", async () => {
  const sse = (t: string) =>
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}\n\n`;
  const adapter = createVertexGeminiAdapter("gemini-4-hydrogen", {
    fetcher: fakeStreamingFetch({
      chunks: [
        { delayMs: 20, text: sse("one ") },
        { delayMs: 100, text: sse("two ") },
        { delayMs: 100, text: sse("three") },
      ],
      stallAfter: true,
    }),
    getAccessToken: () => Promise.resolve("synthetic-token"),
    projectId: "synthetic-project",
    timeoutMs: 150,
    idleTimeoutMs: 250,
  });
  const { stream } = await adapter.doStream({
    prompt: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
  });
  const reader = stream.getReader();
  let text = "";
  let error: unknown = null;
  for (;;) {
    const { done, value } = await reader.read().catch((e) => {
      error = e;
      return { done: true, value: undefined };
    });
    if (done || !value) {
      break;
    }
    if (value.type === "text-delta") {
      text += value.delta;
    }
    if (value.type === "error") {
      error = value.error;
      break;
    }
  }
  assert.equal(text, "one two three");
  assert.ok(error instanceof StreamTimeoutError);
  assert.equal((error as StreamTimeoutError).phase, "idle");
});

test("every failure maps to a named code; the generic sentence is only for unknown", () => {
  const cases: [unknown, string][] = [
    [
      new ModelFailure("unavailable", { upstreamCode: "finish_length" }),
      "truncated",
    ],
    [
      new ModelFailure("transient", { upstreamCode: "empty_stream" }),
      "empty_reply",
    ],
    [
      new ModelFailure("unavailable", { upstreamCode: "stream_incomplete" }),
      "provider_unavailable",
    ],
    [
      new ModelFailure("transient", { upstreamCode: "vertex_timeout_idle" }),
      "timeout_idle",
    ],
    [turnDeadlineError(), "deadline"],
    [
      Object.assign(new Error("x"), { statusCode: 503 }),
      "provider_unavailable",
    ],
    [Object.assign(new Error("mac_bridge_offline")), "bridge_offline"],
    [
      Object.assign(new Error("boom"), {
        name: "AI_ToolExecutionError",
        toolName: "createDocument",
      }),
      "tool_failed",
    ],
    [new ModelFailure("rate"), "rate"],
    [new ModelFailure("billing"), "billing"],
    [new Error("model_work_boundary"), "work_boundary"],
    [new Error("something odd"), "unknown"],
  ];
  for (const [err, code] of cases) {
    assert.equal(classifyReplyError(err).code, code, String(code));
  }
  const generic = getCopy("en").replyErrorUnknown;
  for (const code of REPLY_ERROR_CODES) {
    const text = formatReplyError(
      { code, ref: "ABCD2345", partialKept: true, toolName: "createDocument" },
      "en"
    );
    assert.equal(parseReplyErrorRef(text), "ABCD2345");
    if (code !== "unknown") {
      assert.ok(
        !text.includes(generic),
        `${code} must not use the generic sentence`
      );
    }
    const trText = formatReplyError(
      { code, ref: "ABCD2345", partialKept: false },
      "tr"
    );
    assert.match(trText, /Referans: ABCD2345/);
  }
  const tool = formatReplyError(
    {
      code: "tool_failed",
      ref: "ABCD2345",
      partialKept: false,
      toolName: "getWeather",
    },
    "en"
  );
  assert.match(tool, /getWeather/);
  assert.match(tool, /No partial answer was kept/);
});

test("UI locale wins over the message language for error copy (D15)", () => {
  const err = new ModelFailure("transient", {
    upstreamCode: "vertex_timeout_first_byte",
  });
  assert.match(safeModelError(err, "ok", { locale: "tr" }), /Referans/);
  assert.match(
    safeModelError(err, "Merhaba nasılsın", { locale: "en" }),
    /Ref:/
  );
  assert.match(safeModelError(err, "Merhaba nasılsın"), /Referans/);
  // Already formatted text passes through unchanged (no re-classification).
  const formatted = safeModelError(err, "ok", { locale: "en" });
  assert.equal(safeModelError(formatted, "ok", { locale: "tr" }), formatted);
});

test("Continue is offered only for cut-off replies with kept text", () => {
  const info = describeReplyError(
    new ModelFailure("unavailable", { upstreamCode: "finish_length" }),
    {
      partialKept: true,
    }
  );
  assert.equal(info.code, "truncated");
  assert.equal(replyErrorAllowsContinue(info), true);
  assert.equal(
    replyErrorAllowsContinue({ ...info, partialKept: false }),
    false
  );
  assert.equal(
    replyErrorAllowsContinue({ code: "deadline", partialKept: true }),
    true
  );
  assert.equal(
    replyErrorAllowsContinue({ code: "timeout_idle", partialKept: true }),
    true
  );
  assert.equal(
    replyErrorAllowsContinue({ code: "timeout_first_byte", partialKept: true }),
    false
  );
  assert.equal(
    replyErrorAllowsContinue({ code: "unknown", partialKept: true }),
    false
  );
});

type Chunk = InferUIMessageChunk<ChatMessage>;
async function runThrough(
  chunks: Chunk[],
  opts: Parameters<typeof safeUIStream>[1]
): Promise<Chunk[]> {
  const out: Chunk[] = [];
  const t = safeUIStream("Hello", opts);
  const w = t.writable.getWriter();
  const reading = (async () => {
    const r = t.readable.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) {
        break;
      }
      out.push(value);
    }
  })();
  for (const c of chunks) {
    await w.write(c);
  }
  await w.close();
  await reading;
  return out;
}

test("safeUIStream turns a deadline abort into a named, continuable error", async () => {
  const logged: string[] = [];
  const out = await runThrough(
    [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "Part one of a long answer" },
      { type: "abort" },
    ],
    {
      locale: "en",
      deadlineReached: () => true,
      onNamedError: (i) => logged.push(`${i.code}:${i.ref}`),
    }
  );
  const part = out.find((c) => c.type === "data-reply-error");
  assert.ok(part && part.type === "data-reply-error");
  assert.equal(part.data.code, "deadline");
  assert.equal(part.data.partialKept, true);
  const err = out.find((c) => c.type === "error");
  assert.ok(err && err.type === "error");
  assert.match(err.errorText, /time limit/);
  assert.match(err.errorText, /kept above/);
  assert.equal(parseReplyErrorRef(err.errorText), part.data.ref);
  assert.deepEqual(logged, [`deadline:${part.data.ref}`]);
  assert.equal(replyErrorAllowsContinue(part.data), true);
});

test("safeUIStream names truncated and empty finishes and keeps the original error code", async () => {
  const truncated = await runThrough(
    [
      { type: "text-delta", id: "t", delta: "abc" },
      { type: "finish", finishReason: "length" },
    ],
    { locale: "tr" }
  );
  const tp = truncated.find((c) => c.type === "data-reply-error");
  assert.ok(tp && tp.type === "data-reply-error");
  assert.equal(tp.data.code, "truncated");

  const empty = await runThrough([{ type: "finish", finishReason: "stop" }], {
    locale: "en",
  });
  const ep = empty.find((c) => c.type === "data-reply-error");
  assert.ok(ep && ep.type === "data-reply-error");
  assert.equal(ep.data.code, "empty_reply");

  const original = new ModelFailure("transient", {
    upstreamCode: "vertex_timeout_idle",
  });
  const idle = await runThrough(
    [
      { type: "text-delta", id: "t", delta: "abc" },
      { type: "error", errorText: "opaque" },
    ],
    { locale: "en", errorFor: (t) => (t === "opaque" ? original : undefined) }
  );
  const ip = idle.find((c) => c.type === "data-reply-error");
  assert.ok(ip && ip.type === "data-reply-error");
  assert.equal(ip.data.code, "timeout_idle");
  assert.equal(ip.data.partialKept, true);

  const toolErr = await runThrough(
    [
      { type: "tool-input-start", toolCallId: "c1", toolName: "getWeather" },
      {
        type: "tool-output-error",
        toolCallId: "c1",
        errorText: "fetch failed",
      },
      { type: "text-delta", id: "t", delta: "Sorry" },
      { type: "finish", finishReason: "stop" },
    ],
    { locale: "en" }
  );
  const te = toolErr.find((c) => c.type === "tool-output-error");
  assert.ok(te && te.type === "tool-output-error");
  assert.match(te.errorText, /getWeather/);
  assert.equal(toolErr.filter((c) => c.type === "error").length, 0);
});

test("the reply indicator shows the named error in the UI language", () => {
  const message: ChatMessage = {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "text", text: "partial" },
      {
        type: "data-reply-error",
        data: { code: "timeout_idle", ref: "ABCD2345", partialKept: true },
      },
      {
        type: "data-reply-status",
        data: { status: "interrupted", retryable: true },
      },
    ],
  };
  assert.equal(lastReplyError(message)?.code, "timeout_idle");
  const state = resolveChatReplyIndicatorState({
    status: "ready",
    messages: [
      { id: "u1", role: "user", parts: [{ type: "text", text: "hello" }] },
      message,
    ],
    preference: "tr",
    detectedUiLocale: "en",
  });
  assert.match(state.replyStatus?.text ?? "", /Referans: ABCD2345/);
  assert.match(state.replyStatus?.text ?? "", /yanıtın ortasında/);
});
