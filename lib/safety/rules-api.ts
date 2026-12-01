import { z } from "zod";
import {
  type ApprovalPreferencesStore,
  normalizeRuleDecision,
  normalizeRuleScope,
  RuleRejectedError,
} from "./approval-preferences";

const upsertRuleSchema = z.object({
  toolName: z.string().trim().min(2).max(80),
  scope: z.enum(["tool", "class"]).optional(),
  // Old clients still send always_allow / never_allow: mapped below.
  decision: z.enum([
    "allow_automatically",
    "ask_first",
    "always_allow",
    "never_allow",
  ]),
});

/**
 * POST /api/settings/approvals, minus the session check (the route does
 * that). 400 for "Allow automatically" on any hard-floor class — send,
 * destructive, purchase, install, credential (A4.5) — and for a 21st rule of
 * the same kind (A4.6). Old `always_allow` input gets the same checks.
 */
export async function upsertRuleRequest(opts: {
  store: ApprovalPreferencesStore;
  userId: string;
  body: unknown;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const parsed = upsertRuleSchema.safeParse(opts.body);
  if (!parsed.success) {
    return { status: 400, body: { error: "Invalid rule" } };
  }
  const decision = normalizeRuleDecision(parsed.data.decision);
  if (!decision) {
    return { status: 400, body: { error: "Invalid rule" } };
  }
  try {
    const rule = await opts.store.setToolRule({
      userId: opts.userId,
      toolName: parsed.data.toolName,
      scope: normalizeRuleScope(parsed.data.scope),
      decision,
    });
    return { status: 201, body: { rule } };
  } catch (err) {
    if (err instanceof RuleRejectedError) {
      return { status: 400, body: { error: err.message, code: err.code } };
    }
    throw err;
  }
}
