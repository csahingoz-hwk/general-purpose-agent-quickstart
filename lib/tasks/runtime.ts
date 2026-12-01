import { AUTO_MODEL_ID, getCatalogEntry, HYDROGEN_ID } from "@/lib/ai/catalog";
import { isTurkishMessage } from "@/lib/ai/context/errors";
import { getCopy, type UiLocale } from "@/lib/ui-copy";
import type { BackgroundTaskKind, TaskRuntime } from "./runner";

/**
 * Where a task has to run. Only `cloud` (the executor's model loop on Cloud
 * Run, with the chat tool set) and `cloud-computer` (same loop; the Linux VM
 * is reached through its tools) exist today. The Mac bridge arrives in
 * Phase 5 and the cloud browser in Phase 8: tasks that need them fail fast
 * with a clear reason instead of pretending to run (A2.8).
 */
const BROWSER_TASK_PATTERN =
  /\b(?:in\s+(?:a|the|my)\s+(?:web\s+)?browser|open\s+(?:my\s+)?[\w\s'’-]{0,40}?(?:site|website|portal|page)\b.*\b(?:log\s*in|sign\s*in|click|fill|book|buy|pay)|browser\s+agent|log\s*in\s+to\s+my|sign\s*in\s+to\s+my|my\s+bank(?:'s)?\s+(?:site|website|app|portal))|(?<![\p{L}])(?:tarayıcıda|tarayıcıyı\s+aç|bankamın\s+sitesi)(?![\p{L}])/iu;

const MAC_TASK_PATTERN =
  /\b(mac\s*mini|on\s+my\s+mac|local\s+repo|claude\s+code|codex\b|agy\b|t3\b|tmux\b|worktree)\b/i;

const CLOUD_COMPUTER_PATTERN =
  /\b(cloud\s+(?:vm|computer)|linux\s+vm|clone\s+repo|python\s+script|\/workspace)\b/i;

export function resolveTaskRuntime(opts: {
  kind: BackgroundTaskKind;
  prompt: string;
  target?: "auto" | "cloud" | "mac";
  /** Phase 3: a task picked onto a Mac lane (Claude, GPT, agy) runs there. */
  modelId?: string | null;
}): TaskRuntime {
  if (
    opts.target === "mac" ||
    opts.kind === "coding_worktree" ||
    getCatalogEntry(opts.modelId)?.runsOn === "mac"
  ) {
    return "mac";
  }
  if (opts.kind === "browser_agent" || BROWSER_TASK_PATTERN.test(opts.prompt)) {
    return "cloud-browser";
  }
  if (opts.target === "cloud" || CLOUD_COMPUTER_PATTERN.test(opts.prompt)) {
    return "cloud-computer";
  }
  if (MAC_TASK_PATTERN.test(opts.prompt)) {
    return "mac";
  }
  return "cloud";
}

/**
 * The model id the executor calls for a task's stored choice (A3.2):
 * Auto / none → Hydrogen; a catalogue entry → its runtime id.
 */
export function resolveTaskRuntimeModel(modelId: string | null | undefined) {
  if (!modelId || modelId === AUTO_MODEL_ID) {
    return HYDROGEN_ID;
  }
  return getCatalogEntry(modelId)?.runtimeModelId ?? modelId;
}

export type RuntimeAvailability =
  | { available: true }
  | {
      available: false;
      code: "needs_mac_bridge" | "needs_cloud_browser";
    };

export function runtimeAvailability(
  runtime: TaskRuntime,
  env: Record<string, string | undefined> = process.env
): RuntimeAvailability {
  if (runtime === "mac") {
    // Phase 5 sets this once the signed bridge exists; nothing sets it today.
    return env.MAC_BRIDGE_RUNTIME_ENABLED === "true"
      ? { available: true }
      : { available: false, code: "needs_mac_bridge" };
  }
  if (runtime === "cloud-browser") {
    return env.CLOUD_BROWSER_RUNTIME_ENABLED === "true"
      ? { available: true }
      : { available: false, code: "needs_cloud_browser" };
  }
  return { available: true };
}

export function taskLocale(
  prompt: string,
  uiLocale?: UiLocale | null
): UiLocale {
  if (uiLocale === "en" || uiLocale === "tr") {
    return uiLocale;
  }
  return isTurkishMessage(prompt) ? "tr" : "en";
}

export function runtimeUnavailableMessage(
  code: "needs_mac_bridge" | "needs_cloud_browser",
  locale: UiLocale
): string {
  const copy = getCopy(locale);
  return code === "needs_mac_bridge"
    ? copy.taskNeedsMacBridge
    : copy.taskNeedsCloudBrowser;
}
