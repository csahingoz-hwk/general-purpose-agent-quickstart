import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { isTurkishMessage } from "../context/errors";

/**
 * "Does this turn need app tools?" — used by the routing layer to decide
 * whether the text-only Mac mini lane can answer honestly (Phase 5 Layer 3).
 *
 * Signals:
 * - intent in the newest user text (TR + EN patterns below), and
 * - the tools offered on this call: only a SMALL offered set is treated as an
 *   intent signal (the chat route ranks intent-matched tools; a background task
 *   always offers its full ~30-tool set, which says nothing about intent).
 *
 * The categories are the app tools the Mac mini bridge cannot run.
 */
export type ToolNeedCategory =
  | "html_document"
  | "browse"
  | "image_video"
  | "google_workspace"
  | "scheduling"
  | "web_search";

const CATEGORY_ORDER: readonly ToolNeedCategory[] = [
  "html_document",
  "browse",
  "image_video",
  "google_workspace",
  "scheduling",
  "web_search",
];

const INTENT: Record<ToolNeedCategory, RegExp> = {
  html_document:
    /\b(html|dashboard|landing\s+page|web\s*page|single[- ]file|artifact|document|spreadsheet|infographic|diagram)\b|(?<![\p{L}])(?:dashboard\p{L}*|tek\s+dosya\p{L}*|html\s+\p{L}+|belge\p{L}*|doküman\p{L}*|dosya\s+(?:oluştur|yarat|hazırla)\p{L}*|sayfa\p{L}*\s+(?:yap|oluştur|hazırla)\p{L}*|gösterge\s+paneli\p{L}*|infografik\p{L}*|diyagram\p{L}*)(?![\p{L}])/iu,
  browse:
    /\b(open|browse|visit|scrape|read)\s+(?:this\s+|the\s+)?(?:site|page|url|link|website|https?:\/\/)|https?:\/\/\S+|\bcloud\s+browser\b|(?<![\p{L}])(?:siteyi\s+aç\p{L}*|sayfayı\s+aç\p{L}*|sayfay[ıi]\s+oku\p{L}*|linki\s+aç\p{L}*|bulut\s+tarayıcı\p{L}*|siteye\s+gir\p{L}*)(?![\p{L}])/iu,
  image_video:
    /\b(image|picture|illustration|poster|logo|cover\s+art|cover\s+image|video|clip|render)\b|(?<![\p{L}])(?:görsel\p{L}*|resim\p{L}*|illüstrasyon\p{L}*|kapak\p{L}*|video\p{L}*|klip\p{L}*)(?![\p{L}])/iu,
  google_workspace:
    /\b(gmail|e-?mails?|inbox|google\s+drive|drive|calendar|google\s+docs?)\b|(?<![\p{L}])(?:e-?posta\p{L}*|mail\p{L}*|drive\p{L}*|takvim\p{L}*|gelen\s+kutu\p{L}*)(?![\p{L}])/iu,
  scheduling:
    /\b(every\s+(?:day|morning|evening|week|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|schedule|routine|remind\s+me|daily\s+at)\b|(?<![\p{L}])(?:her\s+(?:sabah|akşam|gün|hafta\p{L}*|pazartesi|salı|çarşamba|perşembe|cuma|cumartesi|pazar)|rutin\p{L}*|hatırlat\p{L}*|zamanla\p{L}*)(?![\p{L}])/iu,
  web_search:
    /\b(search|research|latest|current|today'?s|news|sources?|price|prices|compare)\b|(?<![\p{L}])(?:araştır\p{L}*|ara(?:\s|$)|güncel\p{L}*|kaynak\p{L}*|haber\p{L}*|fiyat\p{L}*|karşılaştır\p{L}*)(?![\p{L}])/iu,
};

const TOOL_CATEGORY: Record<string, ToolNeedCategory> = {
  createDocument: "html_document",
  editDocument: "html_document",
  updateDocument: "html_document",
  buildHtmlPageOrDashboard: "html_document",
  createExcalidrawDiagram: "html_document",
  generateInfographic: "html_document",
  cloudBrowseUrl: "browse",
  firecrawlScrape: "browse",
  firecrawlCrawlMap: "browse",
  generateImageAsset: "image_video",
  generateVideoClip: "image_video",
  gmailReadMessages: "google_workspace",
  gmailCreateDraft: "google_workspace",
  gmailSendMessage: "google_workspace",
  driveReadFiles: "google_workspace",
  driveCreateDraftDoc: "google_workspace",
  driveTrashFile: "google_workspace",
  calendarReadEvents: "google_workspace",
  calendarCreateDraftEvent: "google_workspace",
  calendarSendInvite: "google_workspace",
  scheduleTask: "scheduling",
  cancelSchedule: "scheduling",
  webSearch: "web_search",
  firecrawlSearch: "web_search",
};

/** Offered sets larger than this are "everything", not an intent signal. */
const INTENT_SIZED_TOOL_SET = 4;

export type ToolNeed = {
  requiresTools: boolean;
  categories: ToolNeedCategory[];
};

export function detectTurnToolNeed(input: {
  userText: string;
  offeredTools?: readonly string[];
}): ToolNeed {
  const found = new Set<ToolNeedCategory>();
  const text = input.userText.normalize("NFC");
  for (const category of CATEGORY_ORDER) {
    if (INTENT[category].test(text)) {
      found.add(category);
    }
  }
  const offered = (input.offeredTools ?? []).filter((n) => n in TOOL_CATEGORY);
  if (offered.length > 0 && offered.length <= INTENT_SIZED_TOOL_SET) {
    for (const name of offered) {
      found.add(TOOL_CATEGORY[name] as ToolNeedCategory);
    }
  }
  const categories = CATEGORY_ORDER.filter((c) => found.has(c));
  return { requiresTools: categories.length > 0, categories };
}

/** Newest user text in a provider prompt (what the owner just asked). */
export function latestUserText(
  prompt: LanguageModelV4CallOptions["prompt"]
): string {
  for (let i = prompt.length - 1; i >= 0; i -= 1) {
    const msg = prompt[i];
    if (msg?.role !== "user") {
      continue;
    }
    const text = msg.content
      .filter((p) => p.type === "text")
      .map((p) => (p as { text: string }).text)
      .join(" ")
      .trim();
    if (text) {
      return text;
    }
  }
  return "";
}

export function detectCallToolNeed(
  params: Pick<LanguageModelV4CallOptions, "prompt" | "tools">
): ToolNeed {
  return detectTurnToolNeed({
    userText: latestUserText(params.prompt),
    offeredTools: (params.tools ?? [])
      .filter((t) => t.type === "function")
      .map((t) => t.name),
  });
}

const LABELS: Record<"tr" | "en", Record<ToolNeedCategory, string>> = {
  tr: {
    html_document: "HTML dosyası / belge oluşturma",
    browse: "sayfa açma",
    image_video: "görsel / video üretme",
    google_workspace: "Drive / Gmail / Takvim erişimi",
    scheduling: "rutin kurma",
    web_search: "web araması",
  },
  en: {
    html_document: "creating HTML files / documents",
    browse: "opening web pages",
    image_video: "generating images / video",
    google_workspace: "Drive / Gmail / Calendar access",
    scheduling: "setting up routines",
    web_search: "web search",
  },
};

/**
 * Deterministic, localized note shown before a Mac mini (text-only) backup
 * answer on a turn that needs app tools. It names what could NOT run, so the
 * reply never implies a tool ran.
 */
export function macBridgeLimitationNote(
  categories: readonly ToolNeedCategory[],
  locale: "tr" | "en"
): string {
  const list = (categories.length > 0 ? categories : CATEGORY_ORDER)
    .map((c) => LABELS[locale][c])
    .join(", ");
  return locale === "tr"
    ? `Not: Şu an yalnızca Mac mini yedeği (metin-only) yanıt veriyor; ${list} araçlarını çalıştıramıyor. Aşağıdaki yanıt bu araçlar çalıştırılmadan yazıldı.\n\n`
    : `Note: only the Mac mini backup (text-only) is answering right now; it can't run ${list}. The reply below was written without running those tools.\n\n`;
}

export function localeForText(text: string): "tr" | "en" {
  return isTurkishMessage(text) ? "tr" : "en";
}
