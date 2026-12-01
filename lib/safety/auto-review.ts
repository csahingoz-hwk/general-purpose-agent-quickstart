import type { ClassifiedAction } from "./action-classes";
import { detectPromptInjection } from "./untrusted-content";

/**
 * Step 5 of the approval pipeline (REDESIGN_PLAN §6.3): auto review.
 *
 * It decides only the middle ground — reversible writes that stay inside the
 * owner's own accounts (a draft, a calendar hold, a memory note, a workspace
 * file). Everything else never reaches it (hard floor / owner rules decide).
 *
 * 1. A deterministic score first (no model): class, reversibility, unknown
 *    tool, injection signals in the action itself, whether the owner's own
 *    words asked for this kind of thing.
 * 2. Only when the score is in the uncertain band, and only for a reversible
 *    own-account write, a small model is asked "did the owner ask for this,
 *    in their own words?". Tool output is passed as data, never as
 *    instructions. No reviewer, a timeout or any doubt ⇒ ASK.
 * 3. A turn that contains untrusted content (web pages, mail, files, webhook
 *    payloads, tool output) raises the result one level: ALLOW ⇒ ASK.
 */

export type AutoReviewVerdict = "allow" | "ask";

export type ModelReviewRequest = {
  /** The owner's own messages on this turn (never tool output). */
  ownerMessages: string[];
  toolName: string;
  actionClass: string;
  /** JSON of the proposed input, shown to the reviewer as data. */
  actionJson: string;
};

/**
 * Small-model reviewer. Must answer "yes" only when the owner clearly asked
 * for this action. Production wiring: lib/safety/auto-review-model.ts
 * (Gemini 4 Hydrogen, low effort — never gemini-3.8-flash).
 */
export type ModelReviewer = (
  request: ModelReviewRequest
) => Promise<"yes" | "no" | "unsure">;

export type AutoReviewResult = {
  verdict: AutoReviewVerdict;
  /** 0 (safe) … 100 (risky). */
  score: number;
  reasons: string[];
  usedModel: boolean;
  /** True when untrusted content moved ALLOW to ASK. */
  raised: boolean;
};

/** At or below: allow without a model. */
export const AUTO_ALLOW_MAX_SCORE = 20;
/** At or above: ask without a model. */
export const AUTO_ASK_MIN_SCORE = 50;

const CLASS_BASE: Record<string, number> = {
  read: 0,
  write: 30,
  "local-control": 60,
  spend: 70,
};

/** Words that show the owner asked for this kind of action, per tool. */
const OWNER_INTENT: Record<string, RegExp> = {
  gmailCreateDraft: /\b(draft|e-?mail|mail|taslak|e-?posta)\b/i,
  draftOutboundMessage: /\b(draft|message|reply|taslak|mesaj|yanıt)\b/i,
  calendarCreateDraftEvent:
    /\b(calendar|hold|meeting|event|takvim|toplantı|etkinlik)\b/i,
  driveCreateDraftDoc: /\b(doc|document|drive|belge|doküman)\b/i,
  githubCreateDraftReview: /\b(review|pr|pull request|inceleme)\b/i,
  saveProfileFact: /\b(remember|note|save|hatırla|kaydet|not al)\b/i,
  addJournalEntry: /\b(journal|log|note|günlük|not)\b/i,
  scheduleTask:
    /\b(every|daily|weekly|remind|schedule|routine|her gün|hatırlat|rutin|zamanla)\b/i,
  cancelSchedule: /\b(cancel|stop|delete|iptal|durdur)\b/i,
  delegateTask: /\b(background|research|later|arka ?planda|araştır)\b/i,
  cloudWriteFile: /\b(file|write|save|dosya|kaydet|yaz)\b/i,
  createDocument: /\b(document|page|write|belge|sayfa|yaz)\b/i,
  setHomeLocation: /\b(home|live|ev|yaşıyorum)\b/i,
};

function ownerAskedFor(toolName: string, ownerMessages: string[]): boolean {
  const pattern = OWNER_INTENT[toolName];
  if (!pattern) {
    return false;
  }
  return ownerMessages.some((m) => pattern.test(m));
}

export function deterministicScore(opts: {
  action: ClassifiedAction;
  input: unknown;
  ownerMessages: string[];
  /** The tool's own static flag: false = built to run without a card. */
  toolDefaultAsk?: boolean;
}): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = CLASS_BASE[opts.action.actionClass] ?? 100;
  if (
    opts.action.actionClass === "write" &&
    opts.action.known &&
    opts.action.reversible &&
    opts.action.ownAccount &&
    opts.toolDefaultAsk === false
  ) {
    // A known private write the tool runs without a card (memory note,
    // document, chart): safe unless untrusted content raises it.
    score = 5;
    reasons.push("Private, reversible change inside the owner's account.");
  }
  if (!opts.action.reversible) {
    score += 15;
    reasons.push("Not easy to undo.");
  }
  if (!opts.action.ownAccount) {
    score += 30;
    reasons.push("Leaves the owner's own accounts.");
  }
  if (!opts.action.known) {
    score += 25;
    reasons.push("Unknown tool.");
  }
  let serialized = "";
  try {
    serialized = JSON.stringify(opts.input ?? {});
  } catch {
    serialized = "";
  }
  const injection = detectPromptInjection(serialized);
  if (injection.suspicious) {
    score += 50;
    reasons.push(
      `Suspicious instructions inside the action (${injection.signals.join(", ")}).`
    );
  }
  if (ownerAskedFor(opts.action.toolName, opts.ownerMessages)) {
    score -= 15;
    reasons.push("The owner asked for this in their own words.");
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export async function autoReview(opts: {
  action: ClassifiedAction;
  input: unknown;
  ownerMessages: string[];
  untrustedSources: readonly string[];
  reviewer?: ModelReviewer | null;
  reviewerTimeoutMs?: number;
  toolDefaultAsk?: boolean;
}): Promise<AutoReviewResult> {
  const { score, reasons } = deterministicScore(opts);
  let verdict: AutoReviewVerdict;
  let usedModel = false;

  if (score <= AUTO_ALLOW_MAX_SCORE) {
    verdict = "allow";
  } else if (score >= AUTO_ASK_MIN_SCORE) {
    verdict = "ask";
  } else if (
    opts.action.actionClass === "write" &&
    opts.action.reversible &&
    opts.action.ownAccount &&
    opts.reviewer
  ) {
    usedModel = true;
    let answer: "yes" | "no" | "unsure" = "unsure";
    try {
      let actionJson = "";
      try {
        actionJson = JSON.stringify(opts.input ?? {}).slice(0, 4000);
      } catch {
        actionJson = "{}";
      }
      answer = await Promise.race([
        opts.reviewer({
          ownerMessages: opts.ownerMessages
            .slice(-6)
            .map((m) => m.slice(0, 2000)),
          toolName: opts.action.toolName,
          actionClass: opts.action.actionClass,
          actionJson,
        }),
        new Promise<"unsure">((resolve) =>
          setTimeout(() => resolve("unsure"), opts.reviewerTimeoutMs ?? 6000)
        ),
      ]);
    } catch {
      answer = "unsure";
    }
    verdict = answer === "yes" ? "allow" : "ask";
    reasons.push(
      answer === "yes"
        ? "Review: the owner asked for this."
        : "Review: not clearly asked for by the owner."
    );
  } else {
    verdict = "ask";
    reasons.push("Uncertain: asking the owner.");
  }

  let raised = false;
  if (opts.untrustedSources.length > 0) {
    reasons.push(
      `This turn contains untrusted content (${opts.untrustedSources.join(", ")}).`
    );
    if (verdict === "allow") {
      verdict = "ask";
      raised = true;
    }
  }
  return { verdict, score, reasons, usedModel, raised };
}
