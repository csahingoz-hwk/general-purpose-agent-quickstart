/**
 * Two-timer guard for streaming upstream calls (Phase 1).
 *
 * - First byte: how long we wait for the first body chunk after sending the
 *   request. A hung upstream still fails fast.
 * - Idle: the longest gap allowed between two body chunks once streaming has
 *   started. A reply that keeps streaming is never cut, however long it runs.
 *
 * This replaces a total-time `AbortSignal.timeout()` that stayed attached to
 * the response body and cut long replies mid-stream.
 */

export type StreamTimeoutPhase = "first_byte" | "idle";

export class StreamTimeoutError extends Error {
  readonly code: string;
  readonly statusCode = 504;
  readonly phase: StreamTimeoutPhase;
  readonly timeoutMs: number;

  constructor(phase: StreamTimeoutPhase, timeoutMs: number, prefix = "vertex") {
    const code = `${prefix}_timeout_${phase}`;
    super(code);
    // Keeps `failureKind()` classifying it as transient (fallback-eligible
    // before any output is shown).
    this.name = "VertexTimeoutError";
    this.code = code;
    this.phase = phase;
    this.timeoutMs = timeoutMs;
  }
}

export const DEFAULT_IDLE_TIMEOUT_MS = 30_000;

function parsePositiveMs(raw: string | undefined): number | null {
  if (!raw?.trim()) {
    return null;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** `VERTEX_UPSTREAM_TIMEOUT_MS` now means time to first byte. */
export function resolveFirstByteTimeoutMs(
  defaultMs: number,
  override?: number,
  env: Record<string, string | undefined> = process.env
): number {
  return Math.max(
    250,
    override ?? parsePositiveMs(env.VERTEX_UPSTREAM_TIMEOUT_MS) ?? defaultMs
  );
}

export function resolveIdleTimeoutMs(
  override?: number,
  env: Record<string, string | undefined> = process.env
): number {
  return Math.max(
    250,
    override ??
      parsePositiveMs(env.VERTEX_IDLE_TIMEOUT_MS) ??
      DEFAULT_IDLE_TIMEOUT_MS
  );
}

/**
 * Runs `fetcher` with a first-byte timer and wraps the response body so the
 * idle timer is enforced on every read. Errors thrown are `StreamTimeoutError`
 * when one of our timers fired, otherwise the original error. A caller abort
 * is passed through untouched.
 */
export async function fetchWithStreamTimers(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  opts: {
    firstByteMs: number;
    idleMs: number;
    callerSignal?: AbortSignal;
    errorPrefix?: string;
    /**
     * Optional shorter deadline for the response HEADERS only (quick location
     * failover). Once headers arrive the normal first-byte timer restarts for
     * the body, so a slow-thinking but healthy reply is not cut.
     */
    headerTimeoutMs?: number;
  }
): Promise<Response> {
  const controller = new AbortController();
  const signal = opts.callerSignal
    ? AbortSignal.any([opts.callerSignal, controller.signal])
    : controller.signal;
  let fired: StreamTimeoutError | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const arm = (phase: StreamTimeoutPhase, ms: number) => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      fired = new StreamTimeoutError(phase, ms, opts.errorPrefix);
      controller.abort(fired);
    }, ms);
  };
  const disarm = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const translate = (err: unknown): unknown => {
    if (opts.callerSignal?.aborted) {
      return err;
    }
    return fired ?? err;
  };

  arm(
    "first_byte",
    opts.headerTimeoutMs === undefined
      ? opts.firstByteMs
      : Math.min(opts.headerTimeoutMs, opts.firstByteMs)
  );
  let res: Response;
  try {
    res = await fetcher(url, { ...init, signal });
  } catch (err) {
    disarm();
    throw translate(err);
  }
  if (opts.headerTimeoutMs !== undefined && res.ok) {
    arm("first_byte", opts.firstByteMs);
  }

  if (!res.ok || !res.body) {
    disarm();
    return res;
  }

  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      try {
        // A timer can fire between reads; surface it instead of a bare abort.
        if (fired) {
          throw fired;
        }
        const { done, value } = await reader.read();
        if (fired) {
          throw fired;
        }
        if (done) {
          disarm();
          ctrl.close();
          return;
        }
        // Zero-length chunks do not count as a first byte or as progress.
        if (value && value.byteLength > 0) {
          arm("idle", opts.idleMs);
        }
        ctrl.enqueue(value);
      } catch (err) {
        disarm();
        ctrl.error(translate(err));
      }
    },
    cancel(reason) {
      disarm();
      return reader.cancel(reason).catch(() => undefined);
    },
  });

  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/** Seconds kept free after the turn deadline to save the reply and close the stream. */
export const TURN_DEADLINE_SAFETY_MARGIN_S = 20;

/**
 * Turn deadline derived from the route's `maxDuration` (seconds) instead of a
 * fixed number, so raising the platform limit raises the deadline with it.
 */
export function turnDeadlineMs(
  maxDurationSeconds: number,
  marginSeconds = TURN_DEADLINE_SAFETY_MARGIN_S
): number {
  return Math.max(30, maxDurationSeconds - marginSeconds) * 1000;
}
