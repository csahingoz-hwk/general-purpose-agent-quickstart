import {
  collectErrorChain,
  failureKind,
  ModelFailure,
} from "@/lib/ai/routing/policy";
import { getCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";

/** Never pass raw upstream error JSON, API URLs or organisation IDs to the UI. */
export function classifyModelError(
  error: unknown
): "size" | "rate" | "unavailable" {
  const kind = failureKind(error);
  if (kind === "context") {
    return "size";
  }
  if (kind === "rate") {
    return "rate";
  }
  for (const link of collectErrorChain(error)) {
    const status =
      link && typeof link === "object" && "statusCode" in link
        ? Number(link.statusCode)
        : null;
    const text =
      link instanceof Error
        ? link.message
        : typeof link === "string"
          ? link
          : "";
    if (
      status === 413 ||
      /request too large|tokens per minute.*requested|context.length|chat_context_budget|model's size limit|geçerli istek sınırını aştı/i.test(
        text
      )
    ) {
      return "size";
    }
    if (
      status === 429 ||
      /rate.limit|tokens per minute|quota exceeded|resource_exhausted|current usage limit was reached|kullanım sınırına ulaşıldı/i.test(
        text
      )
    ) {
      return "rate";
    }
  }
  return "unavailable";
}

export function isTurkishMessage(text: string): boolean {
  if (/[çğıöşüÇĞİÖŞÜ]/.test(text)) {
    return true;
  }
  return /\b(merhaba|nasıl|neden|nedir|nelerdir|şu anda|istiyorum|lütfen|göster|cevap|mısın|misin|hakkında)\b/i.test(
    text
  );
}

/**
 * Named reply errors (Phase 1). Every failed turn maps to exactly one of these;
 * the generic "couldn't finish" sentence is used only for `unknown`.
 */
export const REPLY_ERROR_CODES = [
  "timeout_first_byte",
  "timeout_idle",
  "deadline",
  "provider_unavailable",
  "tool_failed",
  "truncated",
  "empty_reply",
  "bridge_offline",
  "work_boundary",
  "billing",
  "auth",
  "context",
  "rate",
  "unknown",
] as const;
export type ReplyErrorCode = (typeof REPLY_ERROR_CODES)[number];

export type ReplyErrorInfo = {
  code: ReplyErrorCode;
  /** Short reference id shown to the user and logged server-side. */
  ref: string;
  /** True when streamed text was kept in the message above the error. */
  partialKept: boolean;
  toolName?: string;
};

/** Codes where a kept partial answer can be resumed with Continue. */
const CONTINUABLE: ReadonlySet<ReplyErrorCode> = new Set([
  "truncated",
  "deadline",
  "timeout_idle",
]);

export function replyErrorAllowsContinue(
  info: Pick<ReplyErrorInfo, "code" | "partialKept"> | null | undefined
): boolean {
  return Boolean(info?.partialKept && CONTINUABLE.has(info.code));
}

export function isReplyErrorCode(value: unknown): value is ReplyErrorCode {
  return (
    typeof value === "string" &&
    (REPLY_ERROR_CODES as readonly string[]).includes(value)
  );
}

// Crockford-style alphabet: no 0/O, 1/I/L confusion when read aloud.
const REF_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 8-character reference id, e.g. `K7Q2M9XA`. */
export function newReplyErrorRef(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += REF_ALPHABET[b % REF_ALPHABET.length];
  }
  return out;
}

const REF_RE = /\b(?:Ref|Referans): ([2-9A-HJKMNP-TV-Z]{8})\b/;

/** Reads the reference id back out of an already formatted error sentence. */
export function parseReplyErrorRef(text: string): string | null {
  return REF_RE.exec(text)?.[1] ?? null;
}

function chainText(error: unknown): string {
  return collectErrorChain(error)
    .map((link) => {
      if (typeof link === "string") {
        return link;
      }
      if (!link || typeof link !== "object") {
        return "";
      }
      const rec = link as {
        message?: unknown;
        code?: unknown;
        name?: unknown;
        upstreamCode?: unknown;
        upstreamName?: unknown;
      };
      return [
        rec.message,
        rec.code,
        rec.name,
        rec.upstreamCode,
        rec.upstreamName,
      ]
        .filter((v): v is string => typeof v === "string")
        .join(" ");
    })
    .filter(Boolean)
    .join(" ");
}

function findToolName(error: unknown): string | undefined {
  for (const link of collectErrorChain(error)) {
    if (link && typeof link === "object" && "toolName" in link) {
      const name = (link as { toolName?: unknown }).toolName;
      if (typeof name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(name)) {
        return name;
      }
    }
  }
  return undefined;
}

function firstStatusCode(error: unknown): number | null {
  for (const link of collectErrorChain(error)) {
    if (link && typeof link === "object" && "statusCode" in link) {
      const n = Number((link as { statusCode?: unknown }).statusCode);
      if (Number.isInteger(n) && n >= 100 && n <= 599) {
        return n;
      }
    }
  }
  return null;
}

/** Maps any failure (Error, ModelFailure chain or stream error text) to a named code. */
export function classifyReplyError(error: unknown): {
  code: ReplyErrorCode;
  toolName?: string;
} {
  const raw = chainText(error);
  const mf = collectErrorChain(error).find(
    (link): link is ModelFailure => link instanceof ModelFailure
  );
  const mfCode = mf?.code;

  if (
    mfCode === "work_boundary" ||
    /model_work_boundary|Korn Ferry/i.test(raw)
  ) {
    return { code: "work_boundary" };
  }
  if (
    mfCode === "billing" ||
    /model_billing|spending allowance or account credit limit|Sağlayıcı kredi sınırına|credit limit reached|kredi sınırına ulaşıldı/.test(
      raw
    )
  ) {
    return { code: "billing" };
  }
  if (
    mfCode === "auth" ||
    /model_auth|account connection needs attention|Sohbet bağlantısının hesap ayarları/.test(
      raw
    )
  ) {
    return { code: "auth" };
  }
  // Specific transport/stream codes first: a ModelFailure("transient") that
  // wraps a first-byte timeout must still say "first byte".
  if (/timeout_first_byte/.test(raw)) {
    return { code: "timeout_first_byte" };
  }
  if (/timeout_idle/.test(raw)) {
    return { code: "timeout_idle" };
  }
  if (/turn_deadline/.test(raw)) {
    return { code: "deadline" };
  }
  if (/finish_length|reply_truncated/.test(raw)) {
    return { code: "truncated" };
  }
  if (/bridge_offline|mac_bridge_(?:offline|unreachable)/.test(raw)) {
    return { code: "bridge_offline" };
  }
  const toolName = findToolName(error);
  if (
    toolName &&
    /ToolExecutionError|tool_failed|AI_ToolExecution/i.test(raw)
  ) {
    return { code: "tool_failed", toolName };
  }
  if (
    mfCode === "context" ||
    /model_context|needs a shorter context|Bu istek mevcut bağlama/.test(raw)
  ) {
    return { code: "context" };
  }
  if (
    mfCode === "rate" ||
    /model_rate|account.s current rate limit|Hesabın şu anki kullanım sınırına/.test(
      raw
    )
  ) {
    return { code: "rate" };
  }
  const legacy = classifyModelError(error);
  if (legacy === "size") {
    return { code: "context" };
  }
  if (legacy === "rate") {
    return { code: "rate" };
  }
  if (/empty_stream|empty_reply|Empty artifact response/.test(raw)) {
    return { code: "empty_reply" };
  }
  // Legacy whole-call timeout code: it could only fire before or during the stream.
  if (/\bvertex_timeout\b/.test(raw)) {
    return { code: "timeout_first_byte" };
  }
  // A rejected request (4xx other than timeout) is not "provider unavailable".
  const status = firstStatusCode(error);
  if (status !== null && status >= 400 && status < 500 && status !== 408) {
    return { code: "unknown" };
  }
  const kind = failureKind(error);
  if (
    mfCode === "transient" ||
    mfCode === "unavailable" ||
    kind === "transient" ||
    /stream_incomplete|vertex_http_5\d\d|vertex_empty_stream|model_transient|model_unavailable|ECONNRESET|fetch failed/.test(
      raw
    )
  ) {
    return { code: "provider_unavailable" };
  }
  return { code: "unknown" };
}

const BASE_KEY: Record<ReplyErrorCode, keyof UiCopy> = {
  timeout_first_byte: "replyErrorTimeoutFirstByte",
  timeout_idle: "replyErrorTimeoutIdle",
  deadline: "replyErrorDeadline",
  provider_unavailable: "replyErrorProviderUnavailable",
  tool_failed: "replyErrorToolFailed",
  truncated: "replyErrorTruncated",
  empty_reply: "replyErrorEmptyReply",
  bridge_offline: "replyErrorBridgeOffline",
  work_boundary: "replyErrorWorkBoundary",
  billing: "replyErrorBilling",
  auth: "replyErrorAuth",
  context: "replyErrorContext",
  rate: "replyErrorRate",
  unknown: "replyErrorUnknown",
};

/** Localised sentence for a named error: what happened, partial status, reference id. */
export function formatReplyError(
  info: ReplyErrorInfo,
  locale: UiLocale
): string {
  const copy = getCopy(locale);
  const base = String(copy[BASE_KEY[info.code]]).replace(
    "{tool}",
    info.toolName ?? "tool"
  );
  if (info.code === "unknown") {
    // The generic sentence already says the message is saved.
    return `${base} ${copy.replyErrorRefLabel}: ${info.ref}`;
  }
  const partial = info.partialKept
    ? copy.replyErrorPartialKept
    : copy.replyErrorPartialNone;
  return `${base} ${partial} ${copy.replyErrorRefLabel}: ${info.ref}`;
}

export function resolveErrorLocale(
  uiLocale: UiLocale | null | undefined,
  userText: string
): UiLocale {
  if (uiLocale === "tr" || uiLocale === "en") {
    return uiLocale;
  }
  return isTurkishMessage(userText) ? "tr" : "en";
}

/**
 * Builds the named error for a failure: code, fresh reference id, and whether
 * partial text was kept. Callers log `{ code, ref }` server-side.
 */
export function describeReplyError(
  error: unknown,
  opts: { partialKept: boolean; ref?: string }
): ReplyErrorInfo {
  const { code, toolName } = classifyReplyError(error);
  return {
    code,
    ref: opts.ref ?? newReplyErrorRef(),
    partialKept: opts.partialKept,
    ...(toolName ? { toolName } : {}),
  };
}

/**
 * Safe, localised error sentence for the UI. Already formatted sentences
 * (they carry a reference id) pass through unchanged, so re-wrapping a stream
 * error never replaces a named error with the generic one.
 */
export function safeModelError(
  error: unknown,
  userText: string,
  opts?: { locale?: UiLocale | null; partialKept?: boolean; ref?: string }
): string {
  const asText =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : "";
  if (asText && parseReplyErrorRef(asText)) {
    return asText;
  }
  const info = describeReplyError(error, {
    partialKept: opts?.partialKept ?? false,
    ref: opts?.ref,
  });
  return formatReplyError(info, resolveErrorLocale(opts?.locale, userText));
}
