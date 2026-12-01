/**
 * Test process preload only. Never imported by application code.
 *
 * Hermetic wire fixture for `scripts/test-sdk7-integration.sh`. The app runs
 * its real chat path (Vertex Gemini 4 lanes through keyless WIF); this file
 * answers the Google STS token exchange and the Vertex `generateContent` /
 * `streamGenerateContent` calls with synthetic responses. Every other
 * non-loopback request (fetch or WebSocket) is refused, so nothing leaves the
 * machine. Only the synthetic values below are accepted: a real OIDC token,
 * access token, project or Copilot token can never pass.
 *
 * `SDK7_PROVIDER=copilot-fallback`: once the server has the synthetic Copilot
 * relay configured, every Vertex call answers 503 (Vertex down) and the relay
 * answers as Copilot Claude Haiku 5.5, so the fallback path runs end to end.
 */
import { appendFileSync } from "node:fs";

export const SYNTHETIC_VERTEX_PROJECT = "synthetic-sdk7-project";
export const SYNTHETIC_OIDC_TOKEN = "synthetic-sdk7-oidc-token";
const SYNTHETIC_ACCESS_TOKEN = "synthetic-sdk7-vertex-access-token";

if (
  process.env.GOOGLE_VERTEX_PROJECT_ID !== SYNTHETIC_VERTEX_PROJECT ||
  process.env.VERCEL_OIDC_TOKEN !== SYNTHETIC_OIDC_TOKEN
) {
  throw new Error("SDK fixture requires the explicit synthetic Vertex values");
}

/**
 * The first request for a `test-rate-burst` prompt is answered with 429 on
 * every attempt, so the user sees Retry. Later requests succeed. One request
 * makes 3 calls when all are rate-limited: Hydrogen, then Neon (separate
 * quota pool), then one Neon retry. `scripts/test-sdk7-mobile.ts` checks that
 * count.
 */
export const RATE_BURST_FAILURES = 3;

export const SYNTHETIC_RELAY_HOST = "synthetic-sdk7-relay.invalid";
export const SYNTHETIC_COPILOT_TOKEN = "synthetic-sdk7-copilot-token";
export const COPILOT_FALLBACK_REPLY = "Hello! Copilot Haiku backup reply.";
const fallbackMode = process.env.SDK7_PROVIDER === "copilot-fallback";

const originalFetch = globalThis.fetch;
const attempts = new Map<string, number>();

function isLoopback(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

// Refuse any outbound WebSocket (for example the live-voice self-check).
const OriginalWebSocket = globalThis.WebSocket;
if (OriginalWebSocket) {
  globalThis.WebSocket = class extends OriginalWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      const parsed = new URL(url.toString());
      if (!isLoopback(parsed.hostname)) {
        throw new Error(
          `sdk7 fixture blocked outbound WebSocket to ${parsed.hostname}`
        );
      }
      super(url, protocols);
    }
  } as typeof WebSocket;
}

type VertexPart = {
  text?: string;
  functionCall?: { name: string; args?: unknown };
  functionResponse?: { name: string; response?: unknown };
  thought?: boolean;
};
type VertexContent = { role?: string; parts?: VertexPart[] };
type VertexBody = {
  contents?: VertexContent[];
  tools?: { functionDeclarations?: { name: string }[] }[];
  generationConfig?: { maxOutputTokens?: number };
};

async function readBody(
  input: RequestInfo | URL,
  options?: RequestInit
): Promise<string> {
  if (options?.body !== undefined && options.body !== null) {
    return String(options.body);
  }
  if (input instanceof Request) {
    return await input.clone().text();
  }
  return "";
}

function headerOf(
  input: RequestInfo | URL,
  options: RequestInit | undefined,
  name: string
) {
  return new Headers(
    options?.headers ?? (input instanceof Request ? input.headers : undefined)
  ).get(name);
}

function weatherResponse() {
  return Response.json({
    latitude: 51.5,
    longitude: -0.1,
    timezone: "Europe/London",
    cityName: "London",
    current: { time: "2026-11-08T12:00", temperature_2m: 12 },
    current_units: { temperature_2m: "°C" },
    hourly: { time: ["2026-11-08T12:00"], temperature_2m: [12] },
    daily_units: {
      precipitation_probability_max: "%",
      precipitation_sum: "mm",
    },
    daily: {
      time: ["2026-11-08", "2026-11-09", "2026-11-10"],
      sunrise: ["2026-11-08T07:00", "2026-11-09T07:02", "2026-11-10T07:03"],
      sunset: ["2026-11-08T16:30", "2026-11-09T16:28", "2026-11-10T16:27"],
      temperature_2m_max: [12, 11, 10],
      temperature_2m_min: [6, 5, 4],
      precipitation_probability_max: [10, 60, 30],
      precipitation_sum: [0, 2.4, 0.6],
      weather_code: [3, 61, 3],
    },
  });
}

async function stsExchange(input: RequestInfo | URL, options?: RequestInit) {
  const form = new URLSearchParams(await readBody(input, options));
  if (form.get("subject_token") !== SYNTHETIC_OIDC_TOKEN) {
    throw new Error("Fixture cannot forward a real credential");
  }
  return Response.json({
    access_token: SYNTHETIC_ACCESS_TOKEN,
    issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
    token_type: "Bearer",
    expires_in: 3600,
  });
}

const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\r\n\r\n`;
const usageMetadata = {
  promptTokenCount: 20,
  candidatesTokenCount: 10,
  totalTokenCount: 30,
};

async function vertexCall(
  url: URL,
  input: RequestInfo | URL,
  options?: RequestInit
): Promise<Response> {
  if (
    headerOf(input, options, "authorization") !==
    `Bearer ${SYNTHETIC_ACCESS_TOKEN}`
  ) {
    throw new Error("Fixture cannot forward a real credential");
  }
  const match = url.pathname.match(
    /^\/v1\/projects\/([^/]+)\/locations\/[^/]+\/publishers\/google\/models\/([^/:]+):(streamGenerateContent|generateContent)$/
  );
  if (!match || decodeURIComponent(match[1]) !== SYNTHETIC_VERTEX_PROJECT) {
    throw new Error("Unexpected Vertex path");
  }
  const model = decodeURIComponent(match[2]);
  if (model !== "gemini-4-hydrogen" && model !== "gemini-4-neon") {
    // Owner rule: chat never runs on gemini-3.8-flash or any other model.
    throw new Error(`Unexpected chat model ${model}`);
  }
  const streaming = match[3] === "streamGenerateContent";
  const body = JSON.parse(await readBody(input, options)) as VertexBody;
  const contents = body.contents ?? [];
  const latestUser = [...contents]
    .reverse()
    .find(
      (c) =>
        c.role === "user" &&
        c.parts?.some((p) => typeof p.text === "string" && p.text.length > 0)
    );
  const prompt =
    latestUser?.parts
      ?.map((p) => p.text ?? "")
      .join(" ")
      .trim() ?? "";
  const last = contents.at(-1);
  const afterTool = Boolean(last?.parts?.some((p) => p.functionResponse));
  const names =
    body.tools?.flatMap(
      (t) => t.functionDeclarations?.map((f) => f.name) ?? []
    ) ?? [];
  const attempt = (attempts.get(prompt) ?? 0) + 1;
  attempts.set(prompt, attempt);
  if (process.env.SDK7_CALL_LOG) {
    appendFileSync(
      process.env.SDK7_CALL_LOG,
      `${JSON.stringify({
        model,
        streaming,
        prompt,
        afterTool,
        tools: names,
        contents,
        maxOutputTokens: body.generationConfig?.maxOutputTokens,
      })}\n`
    );
  }

  if (fallbackMode && process.env.CLOUD_COMPUTER_RELAY_URL) {
    return Response.json(
      {
        error: { code: 503, message: "private outage", status: "UNAVAILABLE" },
      },
      { status: 503 }
    );
  }

  if (prompt.includes("test-rate-burst") && attempt <= RATE_BURST_FAILURES) {
    return Response.json(
      {
        error: {
          code: 429,
          message: "org_private123 private quota detail",
          status: "RESOURCE_EXHAUSTED",
        },
      },
      { status: 429 }
    );
  }

  let call: { name: string; args: Record<string, unknown> } | undefined;
  // The Vertex lane offers many tools on every turn, so a tool is only called
  // when the prompt asks for it (as a real model would).
  if (!afterTool) {
    if (names.includes("getWeather") && /weather|hava durumu/i.test(prompt)) {
      call = { name: "getWeather", args: { city: "London" } };
    } else if (
      names.includes("demoInbox") &&
      /inbox|gelen kutusu/i.test(prompt)
    ) {
      call = {
        name: "demoInbox",
        args: { language: /Türkçe|örnek/.test(prompt) ? "tr" : "en" },
      };
    } else if (
      names.includes("createDocument") &&
      /create a document/i.test(prompt)
    ) {
      call = {
        name: "createDocument",
        args: { title: "Synthetic artifact", kind: "text" },
      };
    }
  }
  const text = prompt.includes("Synthetic artifact")
    ? "A complete synthetic artifact."
    : /Türkçe|Merhaba|örnek|hava/.test(prompt)
      ? "Merhaba! Türkçe yanıt. Bu örnek güvenli bir testtir."
      : afterTool
        ? "Here is the result from the tool."
        : "Hello! English reply from the selected model.";

  const parts: VertexPart[] = call ? [{ functionCall: call }] : [{ text }];
  if (!streaming) {
    return Response.json({
      candidates: [
        { content: { role: "model", parts }, finishReason: "STOP", index: 0 },
      ],
      usageMetadata,
      modelVersion: model,
    });
  }
  const encoder = new TextEncoder();
  const textChunk = (value: string) =>
    sse({
      candidates: [
        { content: { role: "model", parts: [{ text: value }] }, index: 0 },
      ],
      modelVersion: model,
    });
  const finalChunk = sse({
    candidates: [
      {
        content: { role: "model", parts: call ? parts : [{ text: "" }] },
        finishReason: "STOP",
        index: 0,
      },
    ],
    usageMetadata,
    modelVersion: model,
  });
  return new Response(
    new ReadableStream({
      async start(controller) {
        if (prompt.includes("test-concurrent")) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        if (prompt.includes("test-partial-once") && attempt === 1) {
          controller.enqueue(
            encoder.encode(textChunk("Partial synthetic reply"))
          );
          await new Promise((r) => setTimeout(r, 40));
          controller.error(new Error("org_private123 upstream disconnected"));
          return;
        }
        if (call) {
          controller.enqueue(encoder.encode(finalChunk));
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(textChunk(text)));
        // Keep the stream open after visible text, as Vertex does while it
        // finishes usage/stop frames. This exposes early-follow-up UI races.
        if (/Merhaba/.test(prompt)) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        controller.enqueue(encoder.encode(finalChunk));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
}

async function copilotRelay(
  url: URL,
  input: RequestInfo | URL,
  options?: RequestInit
): Promise<Response> {
  if (
    !fallbackMode ||
    url.pathname !== "/copilot/chat" ||
    headerOf(input, options, "x-copilot-token") !== SYNTHETIC_COPILOT_TOKEN ||
    !headerOf(input, options, "x-sandbox-signature")
  ) {
    throw new Error("Fixture cannot forward a real credential");
  }
  const body = JSON.parse(await readBody(input, options)) as {
    prompt?: unknown;
  };
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  if (process.env.SDK7_CALL_LOG) {
    appendFileSync(
      process.env.SDK7_CALL_LOG,
      `${JSON.stringify({
        model: "claude-haiku-5.5",
        streaming: false,
        prompt,
        afterTool: false,
        tools: [],
        contents: [],
      })}\n`
    );
  }
  return Response.json({ text: COPILOT_FALLBACK_REPLY, finishReason: "stop" });
}

globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (isLoopback(url.hostname)) {
    return await originalFetch(input, options);
  }
  if (url.hostname === "geocoding-api.open-meteo.com") {
    return Response.json({ results: [{ latitude: 51.5, longitude: -0.1 }] });
  }
  if (url.hostname === "api.open-meteo.com") {
    return weatherResponse();
  }
  if (url.hostname === "sts.googleapis.com" && url.pathname === "/v1/token") {
    return await stsExchange(input, options);
  }
  if (url.hostname === SYNTHETIC_RELAY_HOST) {
    return await copilotRelay(url, input, options);
  }
  if (url.hostname === "aiplatform.googleapis.com") {
    return await vertexCall(url, input, options);
  }
  throw new Error(`sdk7 fixture blocked outbound request to ${url.hostname}`);
};
