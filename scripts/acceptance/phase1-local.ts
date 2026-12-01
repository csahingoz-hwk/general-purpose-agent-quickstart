/**
 * Phase 1 local acceptance run against REAL Vertex Gemini (Hydrogen / Neon;
 * never Gemini 3.8 Flash), from this machine through the dev OIDC → WIF path.
 *
 *   pnpm exec tsx scripts/acceptance/phase1-local.ts [--only=a,b,c,d,e]
 *
 * a) English bakery landing page through the real html generator
 *    (`artifacts/html/generate.ts`, the code the `html` document handler runs;
 *    only the DB save is skipped).
 * b) Same in Turkish ("fırın").
 * c) 3,000-word sourdough guide completes.
 * d) Forced first-byte timeout → named `timeout_first_byte` with reference id
 *    (EN + TR), through the same UI stream pipeline as the chat route.
 * e) Forced idle timeout mid-answer → `timeout_idle` with kept partial text,
 *    then a Continue turn (A1.9-style, local).
 *
 * Writes `scripts/acceptance/out/phase1-report.json` (git-ignored) and the
 * generated pages to the same folder. Prints names and numbers only, never
 * tokens or env values.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

config({ path: ".env.local" });

import type { LanguageModelV4 } from "@ai-sdk/provider";
import {
  type InferUIMessageChunk,
  streamText,
  type ToolSet,
  toUIMessageStream,
} from "ai";
import { streamHtmlDocument } from "../../artifacts/html/generate";
import {
  classifyReplyError,
  parseReplyErrorRef,
  type ReplyErrorInfo,
  safeModelError,
} from "../../lib/ai/context/errors";
import { safeUIStream } from "../../lib/ai/conversation-state";
import { HYDROGEN, NEON } from "../../lib/ai/routing/catalog";
import {
  getVertexProjectId,
  getVertexWifAccessToken,
  isVertexWifConfigured,
} from "../../lib/ai/vertex-auth";
import { createVertexGeminiAdapter } from "../../lib/ai/vertex-model";
import type { ChatMessage } from "../../lib/types";

const OUT = path.join("scripts", "acceptance", "out");
mkdirSync(OUT, { recursive: true });
const REPORT = path.join(OUT, "phase1-report.json");

const only = new Set(
  (process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "a,b,c,d,e")
    .split(",")
    .map((s) => s.trim())
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isRate = (err: unknown) =>
  classifyReplyError(err).code === "rate" ||
  /\b429\b|RESOURCE_EXHAUSTED/.test(String((err as Error)?.message ?? err));

/** Vertex quota (429) is shared; wait and retry instead of recording noise. */
async function with429Backoff<T>(
  label: string,
  fn: () => Promise<T>
): Promise<T> {
  const waits = [30_000, 60_000, 60_000, 90_000, 120_000, 120_000, 180_000];
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!isRate(err) || i >= waits.length) {
        throw err;
      }
      console.log(`[${label}] 429 from Vertex, waiting ${waits[i] / 1000}s`);
      await sleep(waits[i] ?? 60_000);
    }
  }
}

const sha256 = (s: string) =>
  createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

type Report = Record<string, unknown>;
function loadReport(): Report {
  try {
    return JSON.parse(readFileSync(REPORT, "utf8")) as Report;
  } catch {
    return {};
  }
}
function saveReport(r: Report) {
  writeFileSync(REPORT, `${JSON.stringify(r, null, 2)}\n`);
}

let cachedToken: { value: string; at: number } | null = null;
async function token(): Promise<string> {
  if (!cachedToken || Date.now() - cachedToken.at > 40 * 60_000) {
    cachedToken = { value: await getVertexWifAccessToken(), at: Date.now() };
  }
  return cachedToken.value;
}

function adapter(
  modelId: typeof HYDROGEN | typeof NEON,
  extra?: { timeoutMs?: number; idleTimeoutMs?: number }
): LanguageModelV4 {
  return createVertexGeminiAdapter(modelId, {
    getAccessToken: token,
    ...extra,
  });
}

const BAKERY_EN =
  "Build a single-file landing page for a fictional bakery: hero, three feature cards, pricing table, FAQ accordion, dark-mode toggle. At least 400 lines.";
const BAKERY_TR =
  "Hayali bir fırın için tek dosyalık bir açılış sayfası oluştur: kahraman (hero) bölümü, üç özellik kartı, fiyat tablosu, SSS akordeonu ve karanlık mod düğmesi. En az 400 satır olsun. Sayfanın tüm metni Türkçe olsun.";

function htmlChecks(html: string, lang: "en" | "tr") {
  const lines = html.split("\n").length;
  const bytes = Buffer.byteLength(html, "utf8");
  const trChars = ["ş", "ğ", "ı", "İ", "ö", "ü", "ç"];
  return {
    bytes,
    lines,
    sha256: sha256(html),
    endsWithHtml: /<\/html>\s*$/i.test(html),
    startsWithDoctype: /^<!doctype html>/i.test(html.trim()),
    langAttr: html.match(/<html[^>]*\blang="([^"]+)"/i)?.[1] ?? null,
    hasAccordion: /<details|accordion|aria-expanded/i.test(html),
    hasDarkToggle: /dark|karanl|tema|theme/i.test(html),
    hasPricing: /pric|fiyat/i.test(html),
    ...(lang === "tr"
      ? {
          turkishCharsPresent: Object.fromEntries(
            trChars.map((c) => [c, html.includes(c)])
          ),
        }
      : {}),
    pass:
      lines >= 400 &&
      bytes >= 25_000 &&
      /<\/html>\s*$/i.test(html) &&
      (lang === "en" ||
        (/<html[^>]*\blang="tr"/i.test(html) &&
          trChars.every((c) => html.includes(c)))),
  };
}

async function runHtml(
  key: "a" | "b",
  modelId: typeof HYDROGEN | typeof NEON,
  brief: string,
  title: string,
  lang: "en" | "tr",
  file: string
) {
  const attempts: unknown[] = [];
  let currentModel = modelId;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const started = Date.now();
    let deltas = 0;
    const useModel = currentModel;
    try {
      const result = await with429Backoff(key, () => {
        deltas = 0;
        return streamHtmlDocument({
          model: adapter(useModel),
          title,
          brief,
          onDelta: () => {
            deltas++;
          },
        });
      });
      const checks = htmlChecks(result.content, lang);
      writeFileSync(path.join(OUT, file), result.content);
      const row = {
        attempt,
        model: useModel,
        durationMs: result.durationMs,
        firstChunkMs: result.firstChunkMs,
        streamedLongerThanOldCut:
          result.durationMs > (useModel === NEON ? 55_000 : 35_000),
        deltas,
        finishReason: result.finishReason,
        file: path.join(OUT, file),
        ...checks,
      };
      attempts.push(row);
      console.log(`[${key}]`, JSON.stringify(row));
      if (checks.pass) {
        break;
      }
    } catch (err) {
      const row = {
        attempt,
        model: useModel,
        durationMs: Date.now() - started,
        error: safeModelError(err, brief, { locale: lang }),
      };
      attempts.push(row);
      console.log(`[${key}] error`, JSON.stringify(row));
      // Same order as the app's routing: Neon → Hydrogen when Neon is out of quota.
      if (isRate(err)) {
        currentModel = currentModel === NEON ? HYDROGEN : NEON;
      }
    }
  }
  return { prompt: brief, attempts };
}

async function runLongAnswer(modelId: typeof HYDROGEN | typeof NEON) {
  const started = Date.now();
  let firstChunkMs: number | null = null;
  let text = "";
  const result = streamText({
    model: adapter(modelId),
    instructions:
      "You are a helpful assistant. Answer fully in Markdown. Never stop early.",
    prompt: "Write a 3,000-word guide to sourdough, with headings.",
    maxOutputTokens: 65_536,
    maxRetries: 0,
    providerOptions: { openai: { reasoningEffort: "medium" } },
  });
  let finishReason: string | undefined;
  for await (const part of result.stream) {
    if (part.type === "text-delta") {
      firstChunkMs ??= Date.now() - started;
      text += part.text;
    }
    if (part.type === "finish") {
      finishReason = part.finishReason;
    }
    if (part.type === "error") {
      throw part.error;
    }
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  const durationMs = Date.now() - started;
  writeFileSync(path.join(OUT, `sourdough-${modelId}.md`), text);
  const row = {
    model: modelId,
    durationMs,
    firstChunkMs,
    words,
    headings: (text.match(/^#{1,3} /gm) ?? []).length,
    finishReason,
    streamedLongerThanOldCut: durationMs > (modelId === NEON ? 55_000 : 35_000),
    pass: words > 2500 && finishReason === "stop",
  };
  console.log("[c]", JSON.stringify(row));
  return row;
}

type Chunk = InferUIMessageChunk<ChatMessage>;

/** Same UI stream pipeline as the chat route: toUIMessageStream → safeUIStream. */
async function runThroughUiPipeline(opts: {
  model: LanguageModelV4;
  prompt: string;
  locale: "en" | "tr";
  messages?: { role: "user" | "assistant"; content: string }[];
  instructions?: string;
}) {
  const logged: ReplyErrorInfo[] = [];
  const errorsByText = new Map<string, unknown>();
  const started = Date.now();
  const result = streamText({
    model: opts.model,
    instructions: opts.instructions ?? "You are a helpful assistant.",
    ...(opts.messages ? { messages: opts.messages } : { prompt: opts.prompt }),
    maxOutputTokens: 65_536,
    maxRetries: 0,
    providerOptions: { openai: { reasoningEffort: "low" } },
  });
  const ui = toUIMessageStream<ToolSet, ChatMessage>({
    stream: result.stream,
    sendReasoning: false,
    onError: (error) => {
      const text = safeModelError(error, opts.prompt, { locale: opts.locale });
      errorsByText.set(text, error);
      return text;
    },
  }).pipeThrough(
    safeUIStream(opts.prompt, {
      locale: opts.locale,
      errorFor: (t) => errorsByText.get(t),
      onNamedError: (info) => {
        // Mirrors the route's server-side log line.
        console.error("[chat] named reply error", {
          code: info.code,
          ref: info.ref,
          partialKept: info.partialKept,
        });
        logged.push(info);
      },
    })
  );
  const chunks: Chunk[] = [];
  let text = "";
  for await (const c of ui as unknown as AsyncIterable<Chunk>) {
    chunks.push(c);
    if (c.type === "text-delta") {
      text += c.delta;
    }
  }
  const replyError = chunks.find((c) => c.type === "data-reply-error");
  const errorChunk = chunks.find((c) => c.type === "error");
  return {
    durationMs: Date.now() - started,
    text,
    replyError:
      replyError && replyError.type === "data-reply-error"
        ? replyError.data
        : null,
    errorText:
      errorChunk && errorChunk.type === "error" ? errorChunk.errorText : null,
    serverLogged: logged,
  };
}

async function runForcedFirstByte() {
  const out: Record<string, unknown> = {};
  for (const locale of ["en", "tr"] as const) {
    // Same as setting VERTEX_UPSTREAM_TIMEOUT_MS on the deployment.
    process.env.VERTEX_UPSTREAM_TIMEOUT_MS = "1500";
    const model = adapter(HYDROGEN);
    Reflect.deleteProperty(process.env, "VERTEX_UPSTREAM_TIMEOUT_MS");
    const r = await runThroughUiPipeline({
      model,
      locale,
      prompt:
        locale === "tr"
          ? "Bana ekşi maya hakkında ayrıntılı bir yazı yaz."
          : "Write me a detailed essay about sourdough.",
    });
    const ref = r.errorText ? parseReplyErrorRef(r.errorText) : null;
    out[locale] = {
      forcedFirstByteMs: 1500,
      durationMs: r.durationMs,
      code: r.replyError?.code ?? null,
      ref,
      refInServerLog: r.serverLogged.some((i) => i.ref === ref),
      partialKept: r.replyError?.partialKept ?? null,
      message: r.errorText,
      pass:
        r.replyError?.code === "timeout_first_byte" &&
        Boolean(ref) &&
        r.serverLogged.some((i) => i.ref === ref) &&
        (locale === "tr"
          ? /Referans:/.test(r.errorText ?? "")
          : /Ref:/.test(r.errorText ?? "")),
    };
    console.log(`[d:${locale}]`, JSON.stringify(out[locale]));
  }
  // Retry after the variable is removed succeeds.
  let retry = await runThroughUiPipeline({
    model: adapter(HYDROGEN),
    locale: "en",
    prompt: "Reply with one short sentence about bread.",
  });
  for (const wait of [20_000, 40_000, 60_000]) {
    if (retry.replyError?.code !== "rate") {
      break;
    }
    console.log(`[d:retry] 429 from Vertex, waiting ${wait / 1000}s`);
    await sleep(wait);
    retry = await runThroughUiPipeline({
      model: adapter(HYDROGEN),
      locale: "en",
      prompt: "Reply with one short sentence about bread.",
    });
  }
  out.retryAfterRemovingVariable = {
    durationMs: retry.durationMs,
    words: retry.text.split(/\s+/).filter(Boolean).length,
    error: retry.errorText,
    pass: !retry.errorText && retry.text.trim().length > 0,
  };
  console.log("[d:retry]", JSON.stringify(out.retryAfterRemovingVariable));
  return out;
}

async function runForcedIdleAndContinue() {
  const prompt =
    "Write a 1,500-word guide to baking baguettes at home, with headings.";
  // A tiny idle gap so the stream is cut after real text has arrived.
  const cut = await runThroughUiPipeline({
    model: adapter(HYDROGEN, { idleTimeoutMs: 250 }),
    locale: "en",
    prompt,
  });
  const result: Record<string, unknown> = {
    forcedIdleMs: 250,
    cut: {
      durationMs: cut.durationMs,
      code: cut.replyError?.code ?? null,
      partialKept: cut.replyError?.partialKept ?? null,
      partialWords: cut.text.split(/\s+/).filter(Boolean).length,
      message: cut.errorText,
    },
  };
  console.log("[e:cut]", JSON.stringify(result.cut));
  if (cut.replyError?.code !== "timeout_idle" || !cut.text.trim()) {
    result.note =
      "Idle cut did not occur with partial text (chunks arrived faster than 250 ms); Continue step skipped.";
    return result;
  }
  // Continue: same history + the route's continuation instruction.
  const cont = await runThroughUiPipeline({
    model: adapter(HYDROGEN),
    locale: "en",
    prompt: "Continue",
    instructions:
      "You are a helpful assistant.\n\nCONTINUATION: The user pressed Continue because your previous reply was cut off. Resume exactly where your previous assistant message ends, mid-sentence if needed, in the same language and format. Do not repeat, summarise or re-introduce anything already written. No preamble.",
    messages: [
      { role: "user", content: prompt },
      { role: "assistant", content: cut.text },
      { role: "user", content: "Continue" },
    ],
  });
  const paragraphs = (t: string) =>
    t
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p.length > 40);
  const before = new Set(paragraphs(cut.text));
  const duplicated = paragraphs(cont.text).filter((p) => before.has(p));
  const combined = `${cut.text}${cont.text}`;
  writeFileSync(path.join(OUT, "continue-combined.md"), combined);
  result.continue = {
    durationMs: cont.durationMs,
    words: cont.text.split(/\s+/).filter(Boolean).length,
    error: cont.errorText,
    duplicatedParagraphs: duplicated.length,
    combinedWords: combined.split(/\s+/).filter(Boolean).length,
    pass:
      !cont.errorText && duplicated.length === 0 && cont.text.trim().length > 0,
  };
  console.log("[e:continue]", JSON.stringify(result.continue));
  return result;
}

async function main() {
  if (!isVertexWifConfigured() || !getVertexProjectId()) {
    throw new Error(
      "Vertex WIF is not configured locally (pull Development env into .env.local)."
    );
  }
  await token(); // fail fast on auth
  const report = loadReport();
  report.generatedAt = new Date().toISOString();
  report.models = {
    html: NEON,
    longAnswer: [NEON, HYDROGEN],
    timeouts: HYDROGEN,
  };
  report.neverUsed = "gemini-3.8-flash";

  if (only.has("a")) {
    report.a_html_en = await runHtml(
      "a",
      NEON,
      BAKERY_EN,
      "Golden Crumb Bakery landing page",
      "en",
      "bakery-en.html"
    );
    saveReport(report);
  }
  if (only.has("b")) {
    report.b_html_tr = await runHtml(
      "b",
      NEON,
      BAKERY_TR,
      "Altın Kabuk Fırını açılış sayfası",
      "tr",
      "firin-tr.html"
    );
    saveReport(report);
  }
  if (only.has("c")) {
    const rows: unknown[] = [];
    for (const m of [NEON, HYDROGEN] as const) {
      try {
        rows.push(await with429Backoff("c", () => runLongAnswer(m)));
      } catch (err) {
        rows.push({
          model: m,
          error: safeModelError(err, "", { locale: "en" }),
        });
      }
      report.c_long_answer = rows;
      saveReport(report);
    }
  }
  if (only.has("d")) {
    report.d_forced_first_byte = await runForcedFirstByte();
    saveReport(report);
  }
  if (only.has("e")) {
    report.e_forced_idle_continue = await runForcedIdleAndContinue();
    saveReport(report);
  }
  console.log(`report: ${REPORT}`);
}

main().catch((err) => {
  console.error(
    "phase1-local failed:",
    err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  );
  process.exit(1);
});
