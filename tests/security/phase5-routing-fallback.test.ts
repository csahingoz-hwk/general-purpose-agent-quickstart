import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type {
  LanguageModelV4,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import {
  computeModelAvailability,
  resolveUnavailableChoice,
} from "../../lib/ai/catalog/availability";
import { MAC_MINI_ID, macBridgeTargetFor } from "../../lib/ai/catalog/index";
import {
  classifyReplyError,
  safeModelError,
} from "../../lib/ai/context/errors";
import {
  createMacBridgeAdapter,
  flattenPromptForBridge,
} from "../../lib/ai/mac-bridge-model";
import { getModelDisplayName } from "../../lib/ai/models";
import {
  COPILOT_HAIKU,
  HYDROGEN,
  MAC_BRIDGE,
  NEON,
  type PremiumModelId,
} from "../../lib/ai/routing/catalog";
import { buildRoutingFallbackStatus } from "../../lib/ai/routing/fallback-status";
import type { Invocation } from "../../lib/ai/routing/ledger";
import { createRoutedModel } from "../../lib/ai/routing/model";
import type { InferenceSession } from "../../lib/ai/routing/session";
import {
  forcedPrimaryStatus,
  isRoutingTestHookAllowed,
  withForcedPrimaryFailure,
} from "../../lib/ai/routing/test-hooks";
import {
  createVertexGeminiAdapter,
  resolveVertexLocation,
  VERTEX_GLOBAL_HOST,
  vertexGenerateUrl,
} from "../../lib/ai/vertex-model";
import { NonceCache, verifyBridgeRequest } from "../../lib/mac-bridge/core.mjs";
import {
  BRIDGE_OFFLINE_COPY,
  BridgeError,
  bridgeHealth,
  bridgeRun,
  cachedBridgeHealth,
  isHttpBridgeConfigured,
  resetBridgeHealthCacheForTests,
} from "../../lib/mac-bridge/http-bridge";
import { getCopy } from "../../lib/ui-copy";

const usage: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};
const text = (value: string): LanguageModelV4StreamPart[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: value },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
];
const httpError = (statusCode: number, code: string) =>
  Object.assign(new Error(`vertex_http_${statusCode}`), {
    name: "VertexHttpError",
    statusCode,
    code,
  });
const rate429 = httpError(429, "RESOURCE_EXHAUSTED");
const unavailable503 = httpError(503, "UNAVAILABLE");
const overload500 = httpError(500, "INTERNAL");
const firstByteTimeout = Object.assign(new Error("vertex_timeout"), {
  name: "VertexTimeoutError",
  statusCode: 504,
  code: "vertex_timeout",
});
const bridgeOffline = new BridgeError("bridge_offline", 503);

function fixture(available: PremiumModelId[]) {
  const calls: Invocation[] = [];
  const fallbacks: { fromModel: string; toModel: string }[] = [];
  const session: InferenceSession = {
    available,
    exposed: false,
    toolBoundary: false,
    fallbackUsed: false,
    ledger: {
      begin(call) {
        calls.push(call);
        return Promise.resolve(String(calls.length));
      },
      settle() {
        return Promise.resolve();
      },
    },
    onFallback: (info) => fallbacks.push(info),
  };
  return { session, calls, fallbacks };
}
function mock(parts: LanguageModelV4StreamPart[] | Error): LanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: () =>
      parts instanceof Error
        ? Promise.reject(parts)
        : Promise.resolve({
            stream: new ReadableStream({
              start(c) {
                for (const p of parts) {
                  c.enqueue(p);
                }
                c.close();
              },
            }),
          }),
  });
}
async function collect(model: LanguageModelV4) {
  const result = await model.doStream({
    prompt: [{ role: "user", content: [{ type: "text", text: "Merhaba" }] }],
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
  return rows
    .filter((p) => p.type === "text-delta")
    .map((p) => p.delta)
    .join("");
}

// ---------------------------------------------------------------------------
// Layer 1: Vertex `global`
// ---------------------------------------------------------------------------

test("Layer 1: every Gemini text URL uses aiplatform.googleapis.com and /locations/global/, even with a regional GOOGLE_VERTEX_LOCATION", async () => {
  const saved = process.env.GOOGLE_VERTEX_LOCATION;
  try {
    for (const loc of [
      "europe-west2",
      "us-central1",
      "us",
      "eu",
      "",
      "global",
    ]) {
      process.env.GOOGLE_VERTEX_LOCATION = loc;
      assert.equal(resolveVertexLocation(), "global");
      for (const model of [HYDROGEN, NEON] as const) {
        for (const streaming of [true, false]) {
          const url = new URL(vertexGenerateUrl("p", model, streaming));
          assert.equal(url.host, "aiplatform.googleapis.com");
          assert.equal(VERTEX_GLOBAL_HOST, url.host);
          assert.match(
            url.pathname,
            /\/locations\/global\/publishers\/google\/models\//
          );
          assert.doesNotMatch(
            url.host,
            /^[a-z]+-[a-z]+\d*-aiplatform|^us-|^eu-/
          );
        }
      }
      // The real adapter (chat, executor, voice hand-off, Telegram all use it).
      const seen: string[] = [];
      const adapter = createVertexGeminiAdapter(NEON, {
        projectId: "synthetic-project",
        location: "europe-west2",
        getAccessToken: () => Promise.resolve("synthetic-token"),
        fetcher: (input) => {
          seen.push(String(input));
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }),
              {
                status: 429,
              }
            )
          );
        },
      });
      await assert.rejects(
        Promise.resolve(
          adapter.doGenerate({
            prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
          })
        )
      );
      assert.equal(seen.length, 1);
      const url = new URL(seen[0] ?? "");
      assert.equal(url.host, "aiplatform.googleapis.com");
      assert.match(
        url.pathname,
        /\/locations\/global\/publishers\/google\/models\/gemini-4-neon:/
      );
    }
  } finally {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, "GOOGLE_VERTEX_LOCATION");
    } else {
      process.env.GOOGLE_VERTEX_LOCATION = saved;
    }
  }
  // Grounded news shares the same URL builder (no hard-coded region).
  assert.match(
    readFileSync("lib/ai/grounded-news.ts", "utf8"),
    /vertexGenerateUrl\(effectiveProject, HYDROGEN, false\)/
  );
});

// ---------------------------------------------------------------------------
// Layer 2: cross-provider fallback
// ---------------------------------------------------------------------------

for (const [label, error] of [
  ["429 RESOURCE_EXHAUSTED", rate429],
  ["503 UNAVAILABLE", unavailable503],
  ["500 overload", overload500],
  ["first-byte timeout", firstByteTimeout],
] as const) {
  test(`Layer 2: ${label} on the chosen Vertex model goes straight to Copilot Haiku (no same-quota Gemini first, no same-model retry)`, async () => {
    for (const initial of [HYDROGEN, NEON] as const) {
      const f = fixture([HYDROGEN, NEON, COPILOT_HAIKU, MAC_BRIDGE]);
      const reply = await collect(
        createRoutedModel(
          initial,
          f.session,
          (id) =>
            id === COPILOT_HAIKU ? mock(text("Yedekten merhaba")) : mock(error),
          { retryDelayMs: 0 }
        )
      );
      assert.equal(reply, "Yedekten merhaba");
      assert.deepEqual(
        f.calls.map((c) => c.model),
        [initial, COPILOT_HAIKU],
        `${initial}: no ${initial === HYDROGEN ? NEON : HYDROGEN} before Copilot`
      );
      assert.equal(f.session.activeModelId, COPILOT_HAIKU);
      assert.deepEqual(
        f.fallbacks.map((x) => [x.fromModel, x.toModel]),
        [[initial, COPILOT_HAIKU]]
      );
    }
  });
}

test("Layer 2→3: Copilot missing → Mac mini bridge answers; Copilot failing → bridge; all failing → the primary's named error", async () => {
  // Copilot not configured: Vertex 429 -> Mac mini.
  const a = fixture([HYDROGEN, NEON, MAC_BRIDGE]);
  assert.equal(
    await collect(
      createRoutedModel(HYDROGEN, a.session, (id) =>
        id === MAC_BRIDGE ? mock(text("from the Mac")) : mock(rate429)
      )
    ),
    "from the Mac"
  );
  assert.deepEqual(
    a.calls.map((c) => c.model),
    [HYDROGEN, MAC_BRIDGE]
  );

  // Copilot fails too: -> Mac mini.
  const b = fixture([NEON, HYDROGEN, COPILOT_HAIKU, MAC_BRIDGE]);
  assert.equal(
    await collect(
      createRoutedModel(NEON, b.session, (id) =>
        id === MAC_BRIDGE
          ? mock(text("mac"))
          : mock(id === COPILOT_HAIKU ? unavailable503 : rate429)
      )
    ),
    "mac"
  );
  assert.deepEqual(
    b.calls.map((c) => c.model),
    [NEON, COPILOT_HAIKU, MAC_BRIDGE]
  );

  // Everything fails (Mac asleep): the sibling Gemini is the last resort,
  // then the named error reports the PRIMARY failure (rate), not "Mac offline".
  const c = fixture([HYDROGEN, NEON, COPILOT_HAIKU, MAC_BRIDGE]);
  let caught: unknown;
  try {
    await collect(
      createRoutedModel(
        HYDROGEN,
        c.session,
        (id) =>
          mock(
            id === MAC_BRIDGE
              ? bridgeOffline
              : id === COPILOT_HAIKU
                ? unavailable503
                : rate429
          ),
        { retryDelayMs: 0 }
      )
    );
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, "must fail");
  assert.deepEqual(
    c.calls.map((x) => x.model),
    [HYDROGEN, COPILOT_HAIKU, MAC_BRIDGE, NEON]
  );
  assert.equal(classifyReplyError(caught).code, "rate");
  const en = safeModelError(caught, "hello", { locale: "en" });
  assert.doesNotMatch(en, /RESOURCE_EXHAUSTED|vertex_http|bridge_offline/);

  // Nothing configured but Vertex: the old Vertex-only behaviour remains.
  const d = fixture([HYDROGEN, NEON]);
  await assert.rejects(
    collect(
      createRoutedModel(HYDROGEN, d.session, () => mock(rate429), {
        retryDelayMs: 0,
      })
    )
  );
  assert.deepEqual(
    d.calls.map((x) => x.model),
    [HYDROGEN, NEON, NEON]
  );
});

test("Layer 2: a failure after text was streamed keeps current behaviour (no second answer)", async () => {
  const f = fixture([HYDROGEN, COPILOT_HAIKU, MAC_BRIDGE]);
  let built = 0;
  await assert.rejects(
    collect(
      createRoutedModel(HYDROGEN, f.session, () => {
        built++;
        return mock([
          ...text("Partial").slice(0, -1),
          { type: "error", error: rate429 },
        ]);
      })
    )
  );
  assert.equal(built, 1);
  assert.deepEqual(
    f.calls.map((c) => c.model),
    [HYDROGEN]
  );
});

test("Layer 2: an explicit Mac mini choice that is offline gives the plain EN/TR 'asleep or offline' error (no silent swap)", async () => {
  const f = fixture([MAC_BRIDGE, HYDROGEN, COPILOT_HAIKU]);
  let caught: unknown;
  try {
    await collect(
      createRoutedModel(MAC_BRIDGE, f.session, () => mock(bridgeOffline))
    );
  } catch (error) {
    caught = error;
  }
  assert.deepEqual(
    f.calls.map((c) => c.model),
    [MAC_BRIDGE]
  );
  assert.equal(classifyReplyError(caught).code, "bridge_offline");
  assert.match(
    safeModelError(caught, "hello", { locale: "en" }),
    /Mac mini looks asleep or offline/
  );
  assert.match(
    safeModelError(caught, "merhaba", { locale: "tr" }),
    /uykuda ya da çevrimdışı/
  );
  assert.equal(getCopy("en").replyErrorBridgeOffline, BRIDGE_OFFLINE_COPY.en);
  assert.equal(getCopy("tr").replyErrorBridgeOffline, BRIDGE_OFFLINE_COPY.tr);
});

test("Layer 2: backup indicator copy (EN/TR) and display names", () => {
  assert.equal(getModelDisplayName(MAC_BRIDGE), "Mac mini");
  assert.match(
    getCopy("en").modelCopilotFallbackBadge,
    /^Answered by \{model\} \(Copilot backup\)$/
  );
  assert.match(getCopy("tr").modelCopilotFallbackBadge, /\{model\} yanıtladı/);
  assert.match(
    getCopy("en").modelMacBridgeFallbackBadge,
    /Answered by \{model\} \(backup\)/
  );
  assert.match(getCopy("tr").modelMacBridgeFallbackBadge, /yedek/);
});

test("Layer 2: chat route, background executor, Telegram and voice hand-off share the same backup lanes", () => {
  for (const file of [
    "app/(chat)/api/chat/route.ts",
    "lib/tasks/executor-runtime.ts",
    "lib/telegram/conversation-runtime.ts",
    "lib/voice/text-agent-handoff.ts",
  ]) {
    assert.match(
      readFileSync(file, "utf8"),
      /crossProviderFallbackLanes\(\)/,
      file
    );
  }
});

test("Layer 2: the force-primary test hook can never be enabled in production", async () => {
  const status = { GPA_TEST_FORCE_PRIMARY_STATUS: "429" };
  for (const env of [
    { ...status, VERCEL_ENV: "production", NODE_ENV: "production" },
    { ...status, VERCEL_ENV: "production", NODE_ENV: "development" },
    { ...status, VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "production" },
    { ...status, NODE_ENV: "production" },
    { ...status, VERCEL_ENV: "development", NODE_ENV: "production" },
  ]) {
    assert.equal(isRoutingTestHookAllowed(env), false, JSON.stringify(env));
    assert.equal(forcedPrimaryStatus(null, env), null);
    assert.equal(
      forcedPrimaryStatus(429, env),
      null,
      "session flag ignored too"
    );
  }
  assert.equal(
    forcedPrimaryStatus(null, {
      ...status,
      VERCEL_ENV: "preview",
      NODE_ENV: "production",
    }),
    429
  );
  assert.equal(
    forcedPrimaryStatus(null, { ...status, NODE_ENV: "development" }),
    429
  );
  assert.equal(forcedPrimaryStatus(503, { NODE_ENV: "development" }), 503);
  assert.equal(
    forcedPrimaryStatus(null, {
      GPA_TEST_FORCE_PRIMARY_STATUS: "418",
      NODE_ENV: "development",
    }),
    null
  );
  assert.equal(forcedPrimaryStatus(null, { NODE_ENV: "development" }), null);
  // The wrapper fails before any byte with the real-looking status.
  const wrapped = withForcedPrimaryFailure(mock(text("never")), 429);
  await assert.rejects(
    Promise.resolve(wrapped.doStream({ prompt: [] })),
    (error: { statusCode?: number; code?: string }) =>
      error.statusCode === 429 && error.code === "RESOURCE_EXHAUSTED"
  );
});

test("Layer 2: providers.ts applies the hook to Vertex adapters only, via the non-prod gate", () => {
  const src = readFileSync("lib/ai/providers.ts", "utf8");
  assert.match(src, /forcedPrimaryStatus\(session\.forcePrimaryStatus\)/);
  assert.match(src, /isVertexModel\(id\)[\s\S]{0,200}withForcedPrimaryFailure/);
});

// ---------------------------------------------------------------------------
// Layer 3: app-side bridge client
// ---------------------------------------------------------------------------

const BRIDGE_ENV = {
  MAC_BRIDGE_URL: "https://mac-bridge.example.test",
  MAC_BRIDGE_SECRET: "synthetic-app-bridge-secret-0123456789abcdef",
  APP_OWNER_EMAIL: "owner@example.test",
};

test("Layer 3: bridge config needs URL + secret + owner; plain http only for loopback", () => {
  assert.equal(isHttpBridgeConfigured(BRIDGE_ENV), true);
  assert.equal(
    isHttpBridgeConfigured({ ...BRIDGE_ENV, MAC_BRIDGE_SECRET: "short" }),
    false
  );
  assert.equal(
    isHttpBridgeConfigured({ ...BRIDGE_ENV, MAC_BRIDGE_URL: "" }),
    false
  );
  assert.equal(
    isHttpBridgeConfigured({
      ...BRIDGE_ENV,
      MAC_BRIDGE_URL: "http://evil.example",
    }),
    false
  );
  assert.equal(
    isHttpBridgeConfigured({
      ...BRIDGE_ENV,
      MAC_BRIDGE_URL: "http://127.0.0.1:8787",
    }),
    true
  );
});

test("Layer 3: requests are signed (daemon-verifiable), carry the owner, and never leak the secret", async () => {
  resetBridgeHealthCacheForTests();
  const seen: { url: string; headers: Headers; body: string }[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: String(init?.body ?? ""),
    });
    return Promise.resolve(
      new Response(
        JSON.stringify({
          ok: true,
          text: "pong",
          engine: "claude",
          model: "sonnet",
          durationMs: 5,
          exitCode: 0,
        }),
        { status: 200 }
      )
    );
  }) as typeof fetch;
  const result = await bridgeRun(
    { engine: "claude", prompt: "ping" },
    { fetchImpl, env: BRIDGE_ENV }
  );
  assert.equal(result.text, "pong");
  assert.equal(result.model, "sonnet");
  const req = seen[0];
  assert.ok(req);
  assert.equal(req.url, "https://mac-bridge.example.test/run");
  const body = JSON.parse(req.body);
  assert.equal(body.ownerEmail, "owner@example.test");
  assert.equal(body.engine, "claude");
  assert.equal(req.body.includes(BRIDGE_ENV.MAC_BRIDGE_SECRET), false);
  for (const [, value] of req.headers) {
    assert.equal(value.includes(BRIDGE_ENV.MAC_BRIDGE_SECRET), false);
  }
  const verdict = verifyBridgeRequest({
    secret: BRIDGE_ENV.MAC_BRIDGE_SECRET,
    method: "POST",
    path: "/run",
    body: req.body,
    headers: req.headers,
    nonces: new NonceCache(),
  });
  assert.deepEqual(verdict, { ok: true });
});

test("Layer 3: offline / asleep Mac (connect error, timeout, tunnel 502/530) → typed bridge_offline; health cached; offline skips fast", async () => {
  resetBridgeHealthCacheForTests();
  let calls = 0;
  const refused = (() => {
    calls++;
    return Promise.reject(
      Object.assign(new TypeError("fetch failed"), {
        cause: { code: "ECONNREFUSED" },
      })
    );
  }) as typeof fetch;
  const health = await bridgeHealth({
    fetchImpl: refused,
    env: BRIDGE_ENV,
    force: true,
  });
  assert.equal(health.online, false);
  assert.equal(health.error, "bridge_offline");
  assert.equal(cachedBridgeHealth()?.online, false);
  // Cached offline: bridgeRun fails immediately without touching the network.
  await assert.rejects(
    bridgeRun(
      { engine: "claude", prompt: "x" },
      { fetchImpl: refused, env: BRIDGE_ENV }
    ),
    (e: unknown) => e instanceof BridgeError && e.code === "bridge_offline"
  );
  assert.equal(calls, 1);

  for (const status of [502, 530]) {
    resetBridgeHealthCacheForTests();
    const tunnelDown = (async () =>
      new Response("<html>origin down</html>", { status })) as typeof fetch;
    await assert.rejects(
      bridgeRun(
        { engine: "claude", prompt: "x" },
        { fetchImpl: tunnelDown, env: BRIDGE_ENV }
      ),
      (e: unknown) => e instanceof BridgeError && e.code === "bridge_offline"
    );
  }
  resetBridgeHealthCacheForTests();
  const busy = (async () =>
    Response.json(
      { ok: false, error: "busy" },
      { status: 429 }
    )) as typeof fetch;
  await assert.rejects(
    bridgeRun(
      { engine: "claude", prompt: "x" },
      { fetchImpl: busy, env: BRIDGE_ENV }
    ),
    (e: unknown) => e instanceof BridgeError && e.code === "bridge_busy"
  );
  const empty = (async () =>
    Response.json({ ok: false, error: "empty_output" })) as typeof fetch;
  await assert.rejects(
    bridgeRun(
      { engine: "agy", prompt: "x" },
      { fetchImpl: empty, env: BRIDGE_ENV }
    ),
    (e: unknown) => e instanceof BridgeError && e.code === "bridge_empty_output"
  );
  const unauthorized = (async () =>
    Response.json({ ok: false }, { status: 401 })) as typeof fetch;
  await assert.rejects(
    bridgeRun(
      { engine: "claude", prompt: "x" },
      { fetchImpl: unauthorized, env: BRIDGE_ENV }
    ),
    (e: unknown) => e instanceof BridgeError && e.code === "bridge_unauthorized"
  );
  resetBridgeHealthCacheForTests();
});

test("Layer 3: bridge adapter streams one text chunk, offers no tools, keeps the newest user turn and refuses employer data", async () => {
  const sent: { prompt: string; system?: string }[] = [];
  const adapter = createMacBridgeAdapter(
    { engine: "codex", model: "gpt-6.1-terra" },
    {
      run: (input) => {
        sent.push({ prompt: input.prompt, system: input.system });
        return Promise.resolve({
          engine: "codex",
          model: "gpt-6.1-terra",
          text: "Merhaba!",
          durationMs: 1,
          exitCode: 0,
        });
      },
    }
  );
  const result = await adapter.doStream({
    prompt: [
      { role: "system", content: "You are the owner's assistant." },
      { role: "user", content: [{ type: "text", text: "old question" }] },
      { role: "assistant", content: [{ type: "text", text: "old answer" }] },
      {
        role: "user",
        content: [{ type: "text", text: "Yeni soru: nasılsın?" }],
      },
    ],
  });
  const parts: LanguageModelV4StreamPart[] = [];
  const reader = result.stream.getReader();
  for (;;) {
    const r = await reader.read();
    if (r.done) {
      break;
    }
    parts.push(r.value);
  }
  assert.deepEqual(
    parts.filter((p) => p.type === "text-delta").map((p) => p.delta),
    ["Merhaba!"]
  );
  assert.equal(
    parts.some((p) => p.type.startsWith("tool")),
    false
  );
  assert.match(sent[0]?.prompt ?? "", /Yeni soru: nasılsın\?$/);
  assert.match(sent[0]?.system ?? "", /No tools are available on this lane/);

  const huge = "z".repeat(50_000);
  const flat = flattenPromptForBridge(
    [
      { role: "user", content: [{ type: "text", text: huge }] },
      { role: "assistant", content: [{ type: "text", text: "a" }] },
      { role: "user", content: [{ type: "text", text: `${huge}END` }] },
    ],
    "claude"
  );
  assert.ok(flat.prompt.length <= 20_000);
  assert.ok(flat.prompt.endsWith("END"), "newest user message always kept");
  assert.ok(flat.system.length <= 8000);

  await assert.rejects(
    Promise.resolve(
      adapter.doGenerate({
        prompt: [
          {
            role: "user",
            content: [
              { type: "text", text: "Summarise this Korn Ferry client deck" },
            ],
          },
        ],
      })
    ),
    /model_work_boundary/
  );
});

test("Layer 3: routed bridge lane drops tools so a webSearch turn can still fall back to the Mac", async () => {
  const f = fixture([HYDROGEN, MAC_BRIDGE]);
  let bridgeTools: unknown = "unset";
  const bridge = new MockLanguageModelV4({
    doStream: (opts) => {
      bridgeTools = opts.tools;
      return Promise.resolve({
        stream: new ReadableStream({
          start(c) {
            for (const p of text("mac answer")) {
              c.enqueue(p);
            }
            c.close();
          },
        }),
      });
    },
  });
  const model = createRoutedModel(
    HYDROGEN,
    f.session,
    (id) => (id === MAC_BRIDGE ? bridge : mock(rate429)),
    { vertexSearch: true }
  );
  const result = await model.doStream({
    prompt: [
      { role: "user", content: [{ type: "text", text: "latest news?" }] },
    ],
    tools: [
      {
        type: "provider",
        id: "google.vertex_search",
        name: "webSearch",
        args: {},
      },
      { type: "function", name: "getWeather", inputSchema: { type: "object" } },
    ],
  });
  const reader = result.stream.getReader();
  while (!(await reader.read()).done) {
    /* drain */
  }
  assert.equal(bridgeTools, undefined);
  assert.deepEqual(
    f.calls.map((c) => c.model),
    [HYDROGEN, MAC_BRIDGE]
  );
});

test("Layer 3: picker shows the Mac mini row only when configured; available only when online; mapped to allowlisted targets", () => {
  const base = { vertexReady: true, copilotReady: true };
  const hidden = computeModelAvailability({ ...base, macBridgeOnline: false });
  assert.equal(
    hidden.some((e) => e.id === MAC_MINI_ID),
    false
  );
  const offline = computeModelAvailability({
    ...base,
    macBridgeOnline: false,
    macBridgeConfigured: true,
  });
  const row = offline.find((e) => e.id === MAC_MINI_ID);
  assert.equal(row?.available, false);
  assert.equal(row?.reason, "needs_mac");
  assert.equal(
    resolveUnavailableChoice(MAC_MINI_ID, offline)?.useModelId,
    "auto"
  );
  const online = computeModelAvailability({
    ...base,
    macBridgeOnline: true,
    macBridgeConfigured: true,
  });
  assert.equal(online.find((e) => e.id === MAC_MINI_ID)?.available, true);
  assert.equal(
    online.find((e) => e.id === MAC_MINI_ID)?.label.en,
    "Mac mini (Claude / Codex / Antigravity)"
  );
  assert.deepEqual(macBridgeTargetFor(MAC_MINI_ID), {
    engine: "claude",
    model: "sonnet",
  });
  assert.deepEqual(macBridgeTargetFor("gpt-6.1-terra"), {
    engine: "codex",
    model: "gpt-6.1-terra",
  });
  assert.deepEqual(macBridgeTargetFor("agy:gemini-4-neon"), {
    engine: "agy",
    model: "gemini-4-neon-high",
  });
  assert.equal(macBridgeTargetFor("gemini-4-hydrogen"), null);
  assert.equal(macBridgeTargetFor("__proto__"), null);
});

test("Setup status: Copilot and Mac bridge rows report names/booleans only (no values)", () => {
  const env: Record<string, string> = {
    CLOUD_COMPUTER_RELAY_URL: "https://relay.example",
    CLOUD_COMPUTER_HMAC_SECRET: "relay-secret-value-should-never-appear",
  };
  const status = buildRoutingFallbackStatus({
    hasEnv: (n) => Boolean(env[n]),
    cloudComputerReady: true,
    macBridgeConfigured: false,
    macHealth: null,
  });
  assert.equal(status.copilot.ready, false);
  assert.deepEqual(status.copilot.missing, ["COPILOT_GITHUB_TOKEN"]);
  assert.equal(status.macBridge.state, "not_configured");
  assert.deepEqual(status.macBridge.missing, [
    "MAC_BRIDGE_URL",
    "MAC_BRIDGE_SECRET",
    "APP_OWNER_EMAIL",
  ]);
  assert.equal(JSON.stringify(status).includes("relay-secret-value"), false);
  const online = buildRoutingFallbackStatus({
    hasEnv: () => true,
    cloudComputerReady: true,
    macBridgeConfigured: true,
    macHealth: {
      online: true,
      checkedAt: Date.now(),
      engines: { claude: { installed: true, version: "2.1.332" } },
      freeMemMb: 2048,
    },
  });
  assert.equal(online.copilot.ready, true);
  assert.equal(online.macBridge.state, "online");
  assert.equal(online.macBridge.engines.claude?.installed, true);
  const src = readFileSync("app/api/setup-status/route.ts", "utf8");
  assert.match(src, /model_fallback_copilot/);
  assert.match(src, /mac_bridge_http/);
});

test("Self-test endpoint: 404 in production, 401 without a valid signature in preview", () => {
  const script = `
    const { POST } = await import("./app/api/internal/routing-selftest/route.ts");
    const call = async (env) => {
      Object.assign(process.env, env);
      const res = await POST(new Request("http://localhost/api/internal/routing-selftest", { method: "POST", body: "{}" }));
      return res.status;
    };
    const prod = await call({ VERCEL_ENV: "production", NODE_ENV: "production", MAC_BRIDGE_SECRET: "x".repeat(40) });
    delete process.env.VERCEL_ENV;
    const localProd = await call({ NODE_ENV: "production" });
    const preview = await call({ VERCEL_ENV: "preview" });
    console.log(JSON.stringify({ prod, localProd, preview }));
  `;
  const r = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      script,
    ],
    {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
      } as unknown as NodeJS.ProcessEnv,
      timeout: 120_000,
    }
  );
  const line = r.stdout.trim().split("\n").at(-1) ?? "";
  assert.deepEqual(
    JSON.parse(line || "{}"),
    { prod: 404, localProd: 404, preview: 401 },
    String(r.stderr).slice(0, 800)
  );
});
