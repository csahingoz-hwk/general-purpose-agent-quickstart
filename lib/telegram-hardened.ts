import { createHmac, timingSafeEqual } from "node:crypto";
import { computeActionDigest } from "@/lib/safety/action-review";
import { fenceUntrustedContent } from "@/lib/safety/untrusted-content";
import type {
  BackgroundTaskRecord,
  BackgroundTaskStore,
} from "@/lib/tasks/runner";

export function isTelegramWebhookEnabled(): boolean {
  return process.env.TELEGRAM_WEBHOOK_ENABLED === "true";
}

export function verifyTelegramSecretHeader(
  providedHeader: string | null,
  configuredSecret: string | null | undefined
): boolean {
  const secret = (configuredSecret ?? "").trim();
  const provided = (providedHeader ?? "").trim();
  if (secret.length < 16 || secret === "****" || !provided) {
    return false;
  }
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function compactUuid(uuid: string): string {
  return uuid.replace(/-/g, "").toLowerCase();
}

function expandUuid(hex32: string): string {
  if (!/^[0-9a-f]{32}$/i.test(hex32)) {
    return hex32;
  }
  const h = hex32.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * Produces a <= 60-byte Telegram `callback_data` token signed with HMAC-SHA256
 * binding the owner's decision (`a` = approve, `d` = deny), `taskId`, and
 * the first 8 hex chars of the canonical action SHA-256 digest.
 */
export function signTelegramApprovalCallback(opts: {
  decision: "approve" | "deny";
  taskId: string;
  actionDigest: string;
  secret: string;
}): string {
  const flag = opts.decision === "approve" ? "a" : "d";
  const compactId = compactUuid(opts.taskId);
  const digest8 = opts.actionDigest.slice(0, 8).toLowerCase();
  const base = `${flag}:${compactId}:${digest8}`;
  const sig16 = createHmac("sha256", Buffer.from(opts.secret, "utf8"))
    .update(`tg-approval-v1:${base}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  return `${base}:${sig16}`;
}

export function verifyTelegramApprovalCallback(opts: {
  callbackData: string;
  secret: string;
}):
  | {
      valid: true;
      decision: "approve" | "deny";
      taskId: string;
      digestPrefix: string;
    }
  | { valid: false } {
  const secret = opts.secret.trim();
  if (secret.length < 16 || secret === "****") {
    return { valid: false };
  }
  const parts = opts.callbackData.split(":");
  if (parts.length !== 4) {
    return { valid: false };
  }
  const [flag, compactId, digest8, sig16] = parts;
  if (
    (flag !== "a" && flag !== "d") ||
    !/^[0-9a-f]{32}$/.test(compactId ?? "") ||
    !/^[0-9a-f]{8}$/.test(digest8 ?? "") ||
    !/^[0-9a-f]{16}$/.test(sig16 ?? "")
  ) {
    return { valid: false };
  }
  const base = `${flag}:${compactId}:${digest8}`;
  const expectedSig = createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(`tg-approval-v1:${base}`, "utf8")
    .digest("hex")
    .slice(0, 16);

  if (
    !timingSafeEqual(
      Buffer.from(sig16, "utf8"),
      Buffer.from(expectedSig, "utf8")
    )
  ) {
    return { valid: false };
  }

  return {
    valid: true,
    decision: flag === "a" ? "approve" : "deny",
    taskId: expandUuid(compactId),
    digestPrefix: digest8,
  };
}

/**
 * Phase 4: buttons bound to the `Approval` row (not only to a task). Format
 * `v2:<a|d>:<approval id, 32 hex>:<first 8 hex of the action digest>:<sig16>`
 * = 63 bytes (Telegram allows 64). HMAC-SHA256 with the webhook secret.
 */
export function signApprovalRowCallback(opts: {
  decision: "approve" | "deny";
  approvalId: string;
  actionDigest: string;
  secret: string;
}): string {
  const flag = opts.decision === "approve" ? "a" : "d";
  const base = `v2:${flag}:${compactUuid(opts.approvalId)}:${opts.actionDigest
    .slice(0, 8)
    .toLowerCase()}`;
  const sig16 = createHmac("sha256", Buffer.from(opts.secret, "utf8"))
    .update(`tg-approval-v2:${base}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  return `${base}:${sig16}`;
}

export function verifyApprovalRowCallback(opts: {
  callbackData: string;
  secret: string;
}):
  | {
      valid: true;
      decision: "approve" | "deny";
      approvalId: string;
      digestPrefix: string;
    }
  | { valid: false } {
  const secret = opts.secret.trim();
  if (secret.length < 16 || secret === "****") {
    return { valid: false };
  }
  const parts = opts.callbackData.split(":");
  if (parts.length !== 5 || parts[0] !== "v2") {
    return { valid: false };
  }
  const [, flag, compactId, digest8, sig16] = parts;
  if (
    (flag !== "a" && flag !== "d") ||
    !/^[0-9a-f]{32}$/.test(compactId ?? "") ||
    !/^[0-9a-f]{8}$/.test(digest8 ?? "") ||
    !/^[0-9a-f]{16}$/.test(sig16 ?? "")
  ) {
    return { valid: false };
  }
  const base = `v2:${flag}:${compactId}:${digest8}`;
  const expected = createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(`tg-approval-v2:${base}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  if (
    !timingSafeEqual(
      Buffer.from(sig16 ?? "", "utf8"),
      Buffer.from(expected, "utf8")
    )
  ) {
    return { valid: false };
  }
  return {
    valid: true,
    decision: flag === "a" ? "approve" : "deny",
    approvalId: expandUuid(compactId ?? ""),
    digestPrefix: digest8 ?? "",
  };
}

/** Allow once / Deny buttons for one `Approval` row. */
export function buildApprovalRowButtons(opts: {
  approval: { id: string; actionDigest: string };
  secret: string | null | undefined;
  labels: { approve: string; deny: string };
}): TelegramInlineButton[][] | undefined {
  const secret = (opts.secret ?? "").trim();
  if (secret.length < 16 || secret === "****") {
    return undefined;
  }
  return [
    [
      {
        text: opts.labels.approve,
        callbackData: signApprovalRowCallback({
          decision: "approve",
          approvalId: opts.approval.id,
          actionDigest: opts.approval.actionDigest,
          secret,
        }),
      },
      {
        text: opts.labels.deny,
        callbackData: signApprovalRowCallback({
          decision: "deny",
          approvalId: opts.approval.id,
          actionDigest: opts.approval.actionDigest,
          secret,
        }),
      },
    ],
  ];
}

export function computeTaskApprovalDigest(
  task: Pick<BackgroundTaskRecord, "kind" | "title" | "prompt">
): string {
  return computeActionDigest("telegramTaskApproval", {
    kind: task.kind,
    title: task.title,
    prompt: task.prompt,
  });
}

// ---------------------------------------------------------------------------
// Outbound sender (Bot API sendMessage), chunked to Telegram's 4,096 limit.
// Plain text only (no parse_mode): model output must not break on Markdown.
// The bot token never leaves the server and is never logged.
// ---------------------------------------------------------------------------

export const TELEGRAM_MAX_MESSAGE_CHARS = 4096;

/**
 * Split text into Telegram-sized chunks, preferring paragraph, then line,
 * then word boundaries. Never cuts a UTF-16 surrogate pair (Turkish letters
 * and emoji stay intact).
 */
export function chunkTelegramText(
  text: string,
  max: number = TELEGRAM_MAX_MESSAGE_CHARS
): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) {
    return [];
  }
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(
      window.lastIndexOf("\n\n"),
      window.lastIndexOf("\n"),
      window.lastIndexOf(" ")
    );
    if (cut < max * 0.5) {
      cut = max;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd8_00 && code <= 0xdb_ff) {
        cut -= 1; // keep the surrogate pair together
      }
    }
    const piece = rest.slice(0, cut).trimEnd();
    if (piece) {
      chunks.push(piece);
    }
    rest = rest.slice(cut).trimStart();
  }
  if (rest) {
    chunks.push(rest);
  }
  return chunks;
}

export type TelegramInlineButton = { text: string; callbackData: string };

export type TelegramSendResult =
  | { ok: true; sent: number }
  | { ok: false; sent: number; error: string };

export async function sendTelegramText(opts: {
  chatId: string;
  text: string;
  /** Inline keyboard rows, attached to the last chunk. */
  buttons?: TelegramInlineButton[][];
  token?: string;
  fetchImpl?: typeof fetch;
  apiBase?: string;
}): Promise<TelegramSendResult> {
  const token = (opts.token ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!token) {
    return { ok: false, sent: 0, error: "telegram_not_configured" };
  }
  const chunks = chunkTelegramText(opts.text);
  if (chunks.length === 0) {
    return { ok: true, sent: 0 };
  }
  const fetchFn = opts.fetchImpl ?? fetch;
  const url = `${opts.apiBase ?? "https://api.telegram.org"}/bot${token}/sendMessage`;
  let sent = 0;
  for (const [index, chunk] of chunks.entries()) {
    const isLast = index === chunks.length - 1;
    const body: Record<string, unknown> = {
      chat_id: opts.chatId,
      text: chunk,
      disable_web_page_preview: true,
    };
    if (isLast && opts.buttons?.length) {
      body.reply_markup = {
        inline_keyboard: opts.buttons.map((row) =>
          row.map((b) => ({ text: b.text, callback_data: b.callbackData }))
        ),
      };
    }
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      return {
        ok: false,
        sent,
        error: err instanceof Error ? err.name : "network_error",
      };
    }
    if (!response.ok) {
      return { ok: false, sent, error: `telegram_http_${response.status}` };
    }
    sent += 1;
  }
  return { ok: true, sent };
}

/** Signed approve / deny buttons for a paused task (callback_data ≤ 64 bytes). */
export function buildTaskApprovalButtons(opts: {
  task: Pick<BackgroundTaskRecord, "id" | "kind" | "title" | "prompt">;
  secret: string | null | undefined;
  labels: { approve: string; deny: string };
}): TelegramInlineButton[][] | undefined {
  const secret = (opts.secret ?? "").trim();
  if (secret.length < 16 || secret === "****") {
    return undefined;
  }
  const digest = computeTaskApprovalDigest(opts.task);
  return [
    [
      {
        text: opts.labels.approve,
        callbackData: signTelegramApprovalCallback({
          decision: "approve",
          taskId: opts.task.id,
          actionDigest: digest,
          secret,
        }),
      },
      {
        text: opts.labels.deny,
        callbackData: signTelegramApprovalCallback({
          decision: "deny",
          taskId: opts.task.id,
          actionDigest: digest,
          secret,
        }),
      },
    ],
  ];
}

export type TelegramUpdatePayload = {
  update_id?: number;
  message?: {
    chat?: { id?: number | string };
    text?: string;
  };
  callback_query?: {
    id?: string;
    data?: string;
    message?: { chat?: { id?: number | string } };
  };
};

export async function handleHardenedTelegramUpdate(opts: {
  secretHeader: string | null;
  webhookSecret: string | null | undefined;
  update: TelegramUpdatePayload;
  resolveOwnerByChatId: (
    chatId: string
  ) => Promise<{ id: string; email: string } | null>;
  checkMonthlyBudgetOk?: (userId: string) => Promise<boolean>;
  taskStore: BackgroundTaskStore;
  /**
   * Replay protection: claim `update_id` once per owner (atomic insert).
   * Telegram re-delivers an update until it gets a 2xx, so a duplicate is
   * acknowledged and ignored.
   */
  claimUpdateOnce?: (opts: {
    userId: string;
    updateId: string;
  }) => Promise<boolean>;
  /**
   * Owner decision on a paused task (resume from the checkpoint and
   * dispatch, or record the denial). Absent: legacy status flip.
   */
  decideApproval?: (opts: {
    userId: string;
    taskId: string;
    decision: "approved" | "denied";
    telegramChatId: string;
  }) => Promise<BackgroundTaskRecord | null>;
  /**
   * Phase 4: answer an `Approval` row (first answer wins; the row must
   * belong to the linked owner and its digest must start with the signed
   * prefix). Used for v2 buttons and — via `taskApprovalId` — for older
   * task-bound buttons, so there is one decision path.
   */
  answerApprovalRow?: (opts: {
    userId: string;
    approvalId: string;
    decision: "approved" | "denied";
    digestPrefix?: string;
    telegramChatId: string;
  }) => Promise<{
    ok: boolean;
    reason?: string;
    taskId?: string | null;
  }>;
  /** The `Approval` row a paused task waits on (created when missing). */
  taskApprovalId?: (opts: {
    userId: string;
    task: BackgroundTaskRecord;
  }) => Promise<string | null>;
  /**
   * Run a normal assistant turn for owner text (the route schedules it after
   * the response). Absent: legacy behaviour (enqueue a background task).
   */
  startConversation?: (opts: {
    owner: { id: string; email: string };
    telegramChatId: string;
    text: string;
    updateId: string | null;
  }) => void | Promise<void>;
}): Promise<
  | { httpStatus: 401; body: { error: string } }
  | {
      httpStatus: 200;
      body: {
        ok: true;
        ignored?: boolean;
        duplicate?: boolean;
        action?:
          | "enqueued"
          | "approved"
          | "denied"
          | "budget_exhausted"
          | "conversation"
          | "already_decided"
          | "expired";
        taskId?: string;
        approvalId?: string;
      };
    }
> {
  if (!verifyTelegramSecretHeader(opts.secretHeader, opts.webhookSecret)) {
    return { httpStatus: 401, body: { error: "Invalid webhook secret" } };
  }

  const rawChatId =
    opts.update.callback_query?.message?.chat?.id ??
    opts.update.message?.chat?.id;
  if (rawChatId === undefined || rawChatId === null) {
    return { httpStatus: 200, body: { ok: true, ignored: true } };
  }

  const chatId = String(rawChatId);
  const linkedOwner = await opts.resolveOwnerByChatId(chatId);
  if (!linkedOwner) {
    // Unlinked Telegram chat IDs are ignored with zero DB writes or model spend.
    return { httpStatus: 200, body: { ok: true, ignored: true } };
  }

  const updateId =
    typeof opts.update.update_id === "number" &&
    Number.isFinite(opts.update.update_id)
      ? String(opts.update.update_id)
      : null;
  if (updateId && opts.claimUpdateOnce) {
    const fresh = await opts.claimUpdateOnce({
      userId: linkedOwner.id,
      updateId,
    });
    if (!fresh) {
      return {
        httpStatus: 200,
        body: { ok: true, ignored: true, duplicate: true },
      };
    }
  }

  if (opts.update.callback_query?.data?.startsWith("v2:")) {
    const v2 = verifyApprovalRowCallback({
      callbackData: opts.update.callback_query.data,
      secret: String(opts.webhookSecret),
    });
    if (!v2.valid || !opts.answerApprovalRow) {
      return { httpStatus: 401, body: { error: "Invalid callback signature" } };
    }
    const answered = await opts.answerApprovalRow({
      userId: linkedOwner.id,
      approvalId: v2.approvalId,
      decision: v2.decision === "approve" ? "approved" : "denied",
      digestPrefix: v2.digestPrefix,
      telegramChatId: chatId,
    });
    if (!answered.ok && answered.reason === "digest_mismatch") {
      return { httpStatus: 401, body: { error: "Action digest mismatch" } };
    }
    if (!answered.ok) {
      return {
        httpStatus: 200,
        body:
          answered.reason === "already_decided" || answered.reason === "expired"
            ? {
                ok: true,
                action: answered.reason,
                approvalId: v2.approvalId,
              }
            : { ok: true, ignored: true },
      };
    }
    return {
      httpStatus: 200,
      body: {
        ok: true,
        action: v2.decision === "approve" ? "approved" : "denied",
        approvalId: v2.approvalId,
        ...(answered.taskId ? { taskId: answered.taskId } : {}),
      },
    };
  }

  if (opts.update.callback_query?.data) {
    const verified = verifyTelegramApprovalCallback({
      callbackData: opts.update.callback_query.data,
      secret: String(opts.webhookSecret),
    });
    if (!verified.valid) {
      return { httpStatus: 401, body: { error: "Invalid callback signature" } };
    }

    const existing = await opts.taskStore.getTask({
      userId: linkedOwner.id,
      id: verified.taskId,
    });
    if (!existing || existing.status !== "awaiting_approval") {
      return { httpStatus: 200, body: { ok: true, ignored: true } };
    }

    const expectedDigest = computeTaskApprovalDigest(existing);
    if (!expectedDigest.startsWith(verified.digestPrefix)) {
      return { httpStatus: 401, body: { error: "Action digest mismatch" } };
    }

    // Older task-bound button: answer the task's `Approval` row (one path).
    if (opts.answerApprovalRow && opts.taskApprovalId) {
      const approvalId = await opts.taskApprovalId({
        userId: linkedOwner.id,
        task: existing,
      });
      if (approvalId) {
        const answered = await opts.answerApprovalRow({
          userId: linkedOwner.id,
          approvalId,
          decision: verified.decision === "approve" ? "approved" : "denied",
          telegramChatId: chatId,
        });
        return {
          httpStatus: 200,
          body: answered.ok
            ? {
                ok: true,
                action: verified.decision === "approve" ? "approved" : "denied",
                taskId: existing.id,
                approvalId,
              }
            : answered.reason === "already_decided" ||
                answered.reason === "expired"
              ? { ok: true, action: answered.reason, approvalId }
              : { ok: true, ignored: true },
        };
      }
    }

    if (opts.decideApproval) {
      const decided = await opts.decideApproval({
        userId: linkedOwner.id,
        taskId: existing.id,
        decision: verified.decision === "approve" ? "approved" : "denied",
        telegramChatId: chatId,
      });
      return {
        httpStatus: 200,
        body: decided
          ? {
              ok: true,
              action: verified.decision === "approve" ? "approved" : "denied",
              taskId: existing.id,
            }
          : { ok: true, ignored: true },
      };
    }

    if (verified.decision === "approve") {
      await opts.taskStore.transitionTask({
        userId: linkedOwner.id,
        id: existing.id,
        status: "queued",
        stepMessage: `Approved by owner via signed Telegram inline button (digest ${verified.digestPrefix})`,
      });
      return {
        httpStatus: 200,
        body: { ok: true, action: "approved", taskId: existing.id },
      };
    }

    await opts.taskStore.cancelTask({
      userId: linkedOwner.id,
      id: existing.id,
    });
    return {
      httpStatus: 200,
      body: { ok: true, action: "denied", taskId: existing.id },
    };
  }

  const text = opts.update.message?.text?.trim() ?? "";
  if (!text) {
    return { httpStatus: 200, body: { ok: true, ignored: true } };
  }

  if (opts.checkMonthlyBudgetOk) {
    const budgetOk = await opts.checkMonthlyBudgetOk(linkedOwner.id);
    if (!budgetOk) {
      return {
        httpStatus: 200,
        body: { ok: true, action: "budget_exhausted" },
      };
    }
  }

  if (opts.startConversation) {
    await opts.startConversation({
      owner: linkedOwner,
      telegramChatId: chatId,
      text: text.slice(0, 8000),
      updateId,
    });
    return { httpStatus: 200, body: { ok: true, action: "conversation" } };
  }

  const fenced = fenceUntrustedContent({
    text,
    source: `telegram:chat:${chatId}`,
    maxChars: 2000,
  });

  const task = await opts.taskStore.enqueueTask({
    userId: linkedOwner.id,
    kind: "executor",
    title: `[Telegram] ${text.slice(0, 80)}`,
    prompt: fenced.fencedText,
    riskLevel: fenced.suspicious ? "high" : "low",
  });

  return {
    httpStatus: 200,
    body: { ok: true, action: "enqueued", taskId: task.id },
  };
}
