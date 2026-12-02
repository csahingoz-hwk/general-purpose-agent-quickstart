import type { UiLocale } from "../ui-copy";

/**
 * Deterministic, localized lines the server adds to a chat turn when the
 * model produced no text of its own (Phase 5 fixes for the 2 Dec live run):
 *
 * - an approval-only turn (e.g. `scheduleTask` → approval card, zero text)
 *   gets one sentence saying what will happen and where to approve it;
 * - a turn that fails after tools already ran (e.g. Vertex 429 after four
 *   `cloudBrowseUrl` pages) keeps a short summary of the finished steps.
 */

const TOOL_LABELS: Record<string, { tr: string; en: string }> = {
  scheduleTask: { tr: "rutin kurma", en: "setting up a routine" },
  cancelSchedule: { tr: "rutini iptal etme", en: "cancelling a routine" },
  gmailSendMessage: { tr: "e-posta gönderme", en: "sending an email" },
  calendarSendInvite: {
    tr: "takvim daveti gönderme",
    en: "sending a calendar invite",
  },
  driveTrashFile: { tr: "Drive dosyasını silme", en: "deleting a Drive file" },
  githubSubmitReview: {
    tr: "GitHub incelemesi gönderme",
    en: "submitting a GitHub review",
  },
  delegateTask: {
    tr: "arka plan görevi başlatma",
    en: "starting a background task",
  },
  cloudExec: {
    tr: "bulut bilgisayarda komut çalıştırma",
    en: "running a command on the cloud computer",
  },
  macExec: {
    tr: "Mac mini'de komut çalıştırma",
    en: "running a command on the Mac mini",
  },
  saveProfileFact: { tr: "belleğe kaydetme", en: "saving to memory" },
};

function clip(value: unknown, max: number): string {
  const s = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** "0 8 * * *" → "her gün 08:00" / "every day at 08:00"; otherwise the cron. */
export function describeCron(cron: string, locale: UiLocale): string {
  const m = cron.trim().match(/^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+(\*|1-5)$/);
  if (!m) {
    return locale === "tr" ? `zamanlama: ${cron}` : `schedule: ${cron}`;
  }
  const hhmm = `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`;
  if (m[3] === "1-5") {
    return locale === "tr"
      ? `hafta içi her gün ${hhmm}`
      : `every weekday at ${hhmm}`;
  }
  return locale === "tr" ? `her gün ${hhmm}` : `every day at ${hhmm}`;
}

export function approvalOnlyLine(
  calls: readonly { toolName: string; input: unknown }[],
  locale: UiLocale
): string {
  const first = calls[0];
  if (first?.toolName === "scheduleTask") {
    const input = (first.input ?? {}) as {
      cronExpression?: unknown;
      prompt?: unknown;
      timezone?: unknown;
    };
    const what = clip(input.prompt, 160);
    const when =
      typeof input.cronExpression === "string"
        ? describeCron(input.cronExpression, locale)
        : "";
    const tz = clip(input.timezone, 40);
    const schedule = [when, tz].filter(Boolean).join(", ");
    return locale === "tr"
      ? `Rutini hazırladım${schedule ? ` (${schedule})` : ""}${what ? `: “${what}”` : ""}. Kurulması için aşağıdaki onay kartından onayla; onay vermeden hiçbir şey kurulmaz.`
      : `I've prepared the routine${schedule ? ` (${schedule})` : ""}${what ? `: “${what}”` : ""}. Approve it on the card below to set it up; nothing is set up without your approval.`;
  }
  const labels = [
    ...new Set(
      calls.map((c) => TOOL_LABELS[c.toolName]?.[locale] ?? c.toolName)
    ),
  ].join(", ");
  return locale === "tr"
    ? `Bu adım için onayın gerekiyor (${labels}). Aşağıdaki onay kartından onayla ya da reddet; onay vermeden hiçbir şey yapılmaz.`
    : `This step needs your approval (${labels}). Approve or deny it on the card below; nothing happens without your approval.`;
}

function outputSummary(
  name: string,
  output: unknown,
  locale: UiLocale
): string | null {
  const o = (output && typeof output === "object" ? output : {}) as Record<
    string,
    unknown
  >;
  if (
    o.status === "error" ||
    o.status === "skipped" ||
    typeof o.error === "string" ||
    o.ok === false
  ) {
    return null;
  }
  if (name === "cloudBrowseUrl" || name === "firecrawlScrape") {
    const title = clip(o.title, 90);
    const url = clip(o.url, 200);
    const label = locale === "tr" ? "Sayfa açıldı" : "Opened page";
    if (url && /^https?:\/\//.test(url)) {
      return `${label}: [${title || url}](${url})`;
    }
    return title ? `${label}: ${title}` : label;
  }
  if (name === "webSearch" || name === "firecrawlSearch") {
    return locale === "tr" ? "Web araması yapıldı" : "Web search done";
  }
  return locale === "tr" ? `${name} çalıştı` : `${name} ran`;
}

/**
 * Summary of the tool steps that finished before the turn failed, or null
 * when nothing useful completed. Only tool data is listed (no model text).
 */
export function partialToolSummary(
  outputs: readonly { toolName: string; output: unknown }[],
  locale: UiLocale
): string | null {
  const lines = outputs
    .map((o) => outputSummary(o.toolName, o.output, locale))
    .filter((l): l is string => Boolean(l))
    .slice(0, 8);
  if (lines.length === 0) {
    return null;
  }
  const head =
    locale === "tr"
      ? "Yanıt tamamlanamadı; yarıda kalmadan önce şu adımlar tamamlandı:"
      : "The reply could not be finished; these steps completed before it stopped:";
  return `${head}\n${lines.map((l) => `- ${l}`).join("\n")}`;
}
