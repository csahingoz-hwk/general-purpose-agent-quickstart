/** Page-fetch tools (cloudBrowseUrl, firecrawlScrape) run at most this often per model step. */
export const MAX_PAGE_FETCHES_PER_STEP = 2;

export const PAGE_CAP_MESSAGE = `Skipped: max ${MAX_PAGE_FETCHES_PER_STEP} pages per step — pick the most relevant`;

/** Short description suffix so the model knows about the cap up front. */
export const PAGE_CAP_DESCRIPTION = ` At most ${MAX_PAGE_FETCHES_PER_STEP} pages per step: extra calls in the same step are skipped without fetching, so pick the ${MAX_PAGE_FETCHES_PER_STEP} most relevant URLs.`;

/**
 * Counts executions per model step. The AI SDK passes every tool call of
 * one step the same `messages` array (a new array each step), so that array
 * is the step key. Calls without it (direct calls, tests) share one key, i.e.
 * the cap then applies per tool-set instance (one chat turn).
 */
export function createPerStepLimiter(max = MAX_PAGE_FETCHES_PER_STEP) {
  const counts = new WeakMap<object, number>();
  const fallbackKey = {};
  return {
    /** Synchronous: call before the first `await` so parallel calls count. */
    tryAcquire(options?: { messages?: unknown } | null): boolean {
      const messages = options?.messages;
      const key =
        messages && typeof messages === "object" ? messages : fallbackKey;
      const used = counts.get(key) ?? 0;
      if (used >= max) {
        return false;
      }
      counts.set(key, used + 1);
      return true;
    },
  };
}

export type PageCapSkippedResult = {
  status: "skipped";
  code: "page_cap";
  url: string;
  message: string;
};

export function pageCapSkipped(url: string): PageCapSkippedResult {
  return {
    status: "skipped",
    code: "page_cap",
    url,
    message: PAGE_CAP_MESSAGE,
  };
}
