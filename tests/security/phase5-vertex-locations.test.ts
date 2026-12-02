import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type {
  LanguageModelV4,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import {
  COPILOT_HAIKU,
  HYDROGEN,
  NEON,
  type PremiumModelId,
} from "../../lib/ai/routing/catalog";
import { createRoutedModel } from "../../lib/ai/routing/model";
import type { InferenceSession } from "../../lib/ai/routing/session";
import {
  isRegionalVertexLocation,
  resolveVertexFailoverLocations,
  resolveVertexTextLocation,
  vertexHostForLocation,
  vertexHostnameForLocation,
  vertexPublisherModelUrl,
} from "../../lib/ai/vertex-location";
import {
  createVertexGeminiAdapter,
  resetVertexFailoverStateForTests,
  resolveVertexLocation,
  VERTEX_FAILOVER_HEADER_TIMEOUT_MS,
  VERTEX_GLOBAL_HOST,
  vertexGenerateUrl,
} from "../../lib/ai/vertex-model";
import { vertexLiveSocketUrl } from "../../lib/voice/live-protocol";

const okBody = () =>
  new Response(
    JSON.stringify({
      candidates: [
        {
          content: { role: "model", parts: [{ text: "ok" }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 3,
        candidatesTokenCount: 1,
        totalTokenCount: 4,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
const errBody = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { code: status, status: code } }), {
    status,
    headers: { "content-type": "application/json" },
  });
const prompt = [
  { role: "user" as const, content: [{ type: "text" as const, text: "hi" }] },
];

function recordingAdapter(
  model: typeof HYDROGEN | typeof NEON,
  respond: (url: URL, n: number) => Promise<Response> | Response,
  extra: Record<string, unknown> = {}
) {
  const seen: URL[] = [];
  const adapter = createVertexGeminiAdapter(model, {
    projectId: "synthetic-project",
    getAccessToken: () => Promise.resolve("synthetic-token"),
    fetcher: (input, init) => {
      const url = new URL(String(input));
      seen.push(url);
      const signal = init?.signal;
      return Promise.race([
        Promise.resolve(respond(url, seen.length)),
        new Promise<Response>((_, reject) => {
          signal?.addEventListener("abort", () =>
            reject(signal.reason ?? new Error("aborted"))
          );
        }),
      ]);
    },
    ...extra,
  });
  return { adapter, seen };
}

test("helper: global / us / eu / regional hosts map exactly as Google documents", () => {
  assert.equal(
    vertexHostForLocation("global"),
    "https://aiplatform.googleapis.com"
  );
  assert.equal(
    vertexHostForLocation("us"),
    "https://aiplatform.us.rep.googleapis.com"
  );
  assert.equal(
    vertexHostForLocation("eu"),
    "https://aiplatform.eu.rep.googleapis.com"
  );
  assert.equal(
    vertexHostForLocation("us-central1"),
    "https://us-central1-aiplatform.googleapis.com"
  );
  assert.equal(
    vertexHostnameForLocation("europe-west4"),
    "europe-west4-aiplatform.googleapis.com"
  );
  assert.equal(vertexHostForLocation(""), "https://aiplatform.googleapis.com");
  assert.equal(isRegionalVertexLocation("us"), false);
  assert.equal(isRegionalVertexLocation("us-central1"), true);
  assert.throws(() => vertexHostForLocation("evil.example/x"));
  // The host and the path always carry the same location.
  for (const [loc, host] of [
    ["global", "aiplatform.googleapis.com"],
    ["us", "aiplatform.us.rep.googleapis.com"],
    ["eu", "aiplatform.eu.rep.googleapis.com"],
    ["us-central1", "us-central1-aiplatform.googleapis.com"],
  ] as const) {
    const url = new URL(
      vertexPublisherModelUrl({
        projectId: "p",
        location: loc,
        model: "veo-3.1-fast-generate-001",
        method: "predictLongRunning",
      })
    );
    assert.equal(url.host, host);
    assert.equal(url.pathname.split("/")[5], loc, `path location for ${loc}`);
  }
  // Never the non-existent "us-aiplatform" / "eu-aiplatform" hosts.
  assert.doesNotMatch(vertexHostForLocation("us"), /\/\/us-aiplatform/);
  assert.doesNotMatch(vertexHostForLocation("eu"), /\/\/eu-aiplatform/);
});

test("Gemini text location: default global (unset); us/eu honoured with .rep. hosts; regional never used", () => {
  const saved = process.env.GOOGLE_VERTEX_LOCATION;
  try {
    for (const [raw, loc, host] of [
      [undefined, "global", "aiplatform.googleapis.com"],
      ["", "global", "aiplatform.googleapis.com"],
      ["global", "global", "aiplatform.googleapis.com"],
      ["europe-west2", "global", "aiplatform.googleapis.com"],
      ["us-central1", "global", "aiplatform.googleapis.com"],
      ["us", "us", "aiplatform.us.rep.googleapis.com"],
      ["EU", "eu", "aiplatform.eu.rep.googleapis.com"],
    ] as const) {
      if (raw === undefined) {
        Reflect.deleteProperty(process.env, "GOOGLE_VERTEX_LOCATION");
      } else {
        process.env.GOOGLE_VERTEX_LOCATION = raw;
      }
      assert.equal(resolveVertexLocation(), loc);
      assert.equal(resolveVertexTextLocation(raw), loc);
      for (const model of [HYDROGEN, NEON]) {
        for (const streaming of [true, false]) {
          const url = new URL(vertexGenerateUrl("p", model, streaming));
          assert.equal(url.host, host);
          assert.match(
            url.pathname,
            new RegExp(`/locations/${loc}/publishers/google/models/`)
          );
        }
      }
    }
  } finally {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, "GOOGLE_VERTEX_LOCATION");
    } else {
      process.env.GOOGLE_VERTEX_LOCATION = saved;
    }
  }
  assert.equal(VERTEX_GLOBAL_HOST, "aiplatform.googleapis.com");
});

test("every Vertex host builder uses the shared helper (adapter, news, voice STT, Live socket, media)", () => {
  assert.match(
    readFileSync("lib/ai/grounded-news.ts", "utf8"),
    /vertexGenerateUrl\(/
  );
  assert.match(
    readFileSync("lib/voice/voice-service.ts", "utf8"),
    /vertexPublisherModelUrl\(/
  );
  const media = readFileSync("lib/media/media-studio.ts", "utf8");
  assert.match(media, /vertexHostForLocation\(location\)/);
  assert.doesNotMatch(media, /\$\{location\}-aiplatform/);
  for (const file of [
    "lib/ai/vertex-model.ts",
    "lib/ai/grounded-news.ts",
    "lib/voice/voice-service.ts",
    "lib/voice/live-protocol.ts",
    "lib/media/media-studio.ts",
  ]) {
    const code = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => !/^\s*(\*|\/\/)/.test(l))
      .join("\n");
    assert.doesNotMatch(
      code,
      /https:\/\/[^"`]*aiplatform\.googleapis\.com/,
      file
    );
    assert.doesNotMatch(code, /-aiplatform\.googleapis\.com/, file);
  }
  // Live voice stays regional (us-central1) through the same helper.
  assert.match(
    vertexLiveSocketUrl("t"),
    /^wss:\/\/us-central1-aiplatform\.googleapis\.com\/ws\//
  );
});

test("failover config: default `us`, empty disables, primary never repeated, at most one location", () => {
  assert.deepEqual(resolveVertexFailoverLocations("global", undefined), ["us"]);
  assert.deepEqual(resolveVertexFailoverLocations("global", ""), []);
  assert.deepEqual(resolveVertexFailoverLocations("global", "eu, us"), ["eu"]);
  assert.deepEqual(resolveVertexFailoverLocations("us", "us,eu"), ["eu"]);
  assert.deepEqual(
    resolveVertexFailoverLocations("global", "us-central1,global"),
    []
  );
  assert.ok(VERTEX_FAILOVER_HEADER_TIMEOUT_MS <= 8000);
});

test("429 on global -> ONE quick retry of the same model on `us` (.rep. host) -> answer", async () => {
  resetVertexFailoverStateForTests();
  const { adapter, seen } = recordingAdapter(NEON, (url) =>
    url.host === "aiplatform.googleapis.com"
      ? errBody(429, "RESOURCE_EXHAUSTED")
      : okBody()
  );
  const result = await adapter.doGenerate({ prompt });
  assert.deepEqual(
    result.content
      .filter((c) => c.type === "text")
      .map((c) => (c as { text: string }).text),
    ["ok"]
  );
  assert.deepEqual(
    seen.map((u) => `${u.host}${u.pathname.replace(/\/projects\/[^/]+/, "")}`),
    [
      "aiplatform.googleapis.com/v1/locations/global/publishers/google/models/gemini-4-neon:generateContent",
      "aiplatform.us.rep.googleapis.com/v1/locations/us/publishers/google/models/gemini-4-neon:generateContent",
    ]
  );
});

test("503 on global and 429 on `us` -> original 429 surfaces; `us` is cooled down (no retry on the next call)", async () => {
  resetVertexFailoverStateForTests();
  const { adapter, seen } = recordingAdapter(HYDROGEN, (url) =>
    url.host === "aiplatform.googleapis.com"
      ? errBody(429, "RESOURCE_EXHAUSTED")
      : errBody(429, "RESOURCE_EXHAUSTED")
  );
  await assert.rejects(
    Promise.resolve(adapter.doGenerate({ prompt })),
    (e: { statusCode?: number }) => e.statusCode === 429
  );
  assert.equal(seen.length, 2);
  await assert.rejects(Promise.resolve(adapter.doGenerate({ prompt })));
  assert.equal(seen.length, 3, "second call skips the cooled-down `us`");

  resetVertexFailoverStateForTests();
  const b = recordingAdapter(HYDROGEN, () => errBody(503, "UNAVAILABLE"));
  await assert.rejects(
    Promise.resolve(b.adapter.doGenerate({ prompt })),
    (e: { statusCode?: number }) => e.statusCode === 503
  );
  assert.equal(b.seen.length, 2);
  assert.equal(b.seen[1]?.host, "aiplatform.us.rep.googleapis.com");
});

test("`us` answering 404/400 is dropped for good; failover can be disabled; 500 and timeouts never fail over", async () => {
  resetVertexFailoverStateForTests();
  const a = recordingAdapter(NEON, (url) =>
    url.host === "aiplatform.googleapis.com"
      ? errBody(429, "RESOURCE_EXHAUSTED")
      : errBody(404, "NOT_FOUND")
  );
  await assert.rejects(Promise.resolve(a.adapter.doGenerate({ prompt })));
  await assert.rejects(Promise.resolve(a.adapter.doGenerate({ prompt })));
  assert.deepEqual(
    a.seen.map((u) => u.host),
    [
      "aiplatform.googleapis.com",
      "aiplatform.us.rep.googleapis.com",
      "aiplatform.googleapis.com",
    ]
  );

  resetVertexFailoverStateForTests();
  const off = recordingAdapter(NEON, () => errBody(429, "RESOURCE_EXHAUSTED"), {
    failoverLocations: "",
  });
  await assert.rejects(Promise.resolve(off.adapter.doGenerate({ prompt })));
  assert.equal(off.seen.length, 1);

  const five = recordingAdapter(NEON, () => errBody(500, "INTERNAL"));
  await assert.rejects(Promise.resolve(five.adapter.doGenerate({ prompt })));
  assert.equal(five.seen.length, 1);

  const slow = recordingAdapter(
    NEON,
    () => new Promise<Response>(() => undefined),
    { timeoutMs: 60 }
  );
  await assert.rejects(Promise.resolve(slow.adapter.doGenerate({ prompt })));
  assert.equal(
    slow.seen.length,
    1,
    "a first-byte timeout goes straight to the chain"
  );
});

test("never stalls: `us` headers missing -> aborted at the headers deadline, original 429 returned", async () => {
  resetVertexFailoverStateForTests();
  const { adapter, seen } = recordingAdapter(
    NEON,
    (url) =>
      url.host === "aiplatform.googleapis.com"
        ? errBody(429, "RESOURCE_EXHAUSTED")
        : new Promise<Response>(() => undefined),
    { failoverHeaderTimeoutMs: 80 }
  );
  const started = Date.now();
  await assert.rejects(
    Promise.resolve(adapter.doGenerate({ prompt })),
    (e: { statusCode?: number }) => e.statusCode === 429
  );
  assert.ok(
    Date.now() - started < 2000,
    `bounded (${Date.now() - started} ms)`
  );
  assert.equal(seen.length, 2);
  // The cap (an override can never raise it) lives in the adapter.
  assert.match(
    readFileSync("lib/ai/vertex-model.ts", "utf8"),
    /Math\.min\(\s*VERTEX_FAILOVER_HEADER_TIMEOUT_MS,/
  );
});

test("streaming: global 429 -> `us` SSE stream answers", async () => {
  resetVertexFailoverStateForTests();
  const sse = `data: ${JSON.stringify({
    candidates: [
      {
        content: { role: "model", parts: [{ text: "ok from us" }] },
        finishReason: "STOP",
      },
    ],
    usageMetadata: {
      promptTokenCount: 2,
      candidatesTokenCount: 3,
      totalTokenCount: 5,
    },
  })}\n\n`;
  const { adapter, seen } = recordingAdapter(HYDROGEN, (url) =>
    url.host === "aiplatform.googleapis.com"
      ? errBody(429, "RESOURCE_EXHAUSTED")
      : new Response(sse, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        })
  );
  const result = await adapter.doStream({ prompt });
  const reader = result.stream.getReader();
  let text = "";
  for (;;) {
    const r = await reader.read();
    if (r.done) {
      break;
    }
    if (r.value.type === "text-delta") {
      text += r.value.delta;
    }
  }
  assert.equal(text, "ok from us");
  assert.equal(seen[1]?.host, "aiplatform.us.rep.googleapis.com");
  assert.match(
    seen[1]?.pathname ?? "",
    /\/locations\/us\/.*:streamGenerateContent$/
  );
});

test("chain: global 429 + `us` 429 -> Copilot Haiku answers (Layer 2 after the quick failover)", async () => {
  resetVertexFailoverStateForTests();
  const calls: string[] = [];
  const session: InferenceSession = {
    available: [HYDROGEN, NEON, COPILOT_HAIKU] as PremiumModelId[],
    exposed: false,
    toolBoundary: false,
    fallbackUsed: false,
    ledger: {
      begin(call) {
        calls.push(call.model);
        return Promise.resolve(String(calls.length));
      },
      settle: () => Promise.resolve(),
    },
  };
  const hosts: string[] = [];
  const copilot: LanguageModelV4 = new MockLanguageModelV4({
    doStream: () =>
      Promise.resolve({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(c) {
            c.enqueue({ type: "text-start", id: "t" });
            c.enqueue({ type: "text-delta", id: "t", delta: "Haiku here" });
            c.enqueue({ type: "text-end", id: "t" });
            c.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            });
            c.close();
          },
        }),
      }),
  });
  const routed = createRoutedModel(HYDROGEN, session, (id) =>
    id === COPILOT_HAIKU
      ? copilot
      : createVertexGeminiAdapter(id as typeof HYDROGEN, {
          projectId: "synthetic-project",
          getAccessToken: () => Promise.resolve("t"),
          fetcher: (input) => {
            hosts.push(new URL(String(input)).host);
            return Promise.resolve(errBody(429, "RESOURCE_EXHAUSTED"));
          },
        })
  );
  const result = await routed.doStream({ prompt });
  const reader = result.stream.getReader();
  let text = "";
  for (;;) {
    const r = await reader.read();
    if (r.done) {
      break;
    }
    if (r.value.type === "text-delta") {
      text += r.value.delta;
    }
  }
  assert.equal(text, "Haiku here");
  assert.deepEqual(hosts, [
    "aiplatform.googleapis.com",
    "aiplatform.us.rep.googleapis.com",
  ]);
  assert.deepEqual(calls, [HYDROGEN, COPILOT_HAIKU]);
});
