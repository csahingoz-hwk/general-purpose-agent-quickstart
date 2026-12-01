import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnerSession } from "@/lib/auth/require-owner";
import {
  normalizeRuleDecision,
  normalizeRuleScope,
  RuleRejectedError,
  resolveApprovalPreferencesStore,
} from "@/lib/safety/approval-preferences";

const updateSettingsSchema = z.object({
  approvalMode: z.enum(["ask_every_time", "draft_without_asking"]).optional(),
  uiLocale: z.enum(["auto", "en", "tr"]).optional(),
});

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

export async function GET() {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  const { userId } = owner;
  const store = resolveApprovalPreferencesStore();
  const [settings, rules] = await Promise.all([
    store.getSettings(userId).catch(() => ({
      userId,
      approvalMode: "ask_every_time" as const,
      uiLocale: "auto" as const,
      updatedAt: new Date(0).toISOString(),
    })),
    store.listToolRules(userId).catch(() => []),
  ]);

  return NextResponse.json(
    {
      approvalMode: settings.approvalMode,
      uiLocale: settings.uiLocale,
      rules,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }

  let parsed: z.infer<typeof updateSettingsSchema>;
  try {
    parsed = updateSettingsSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid settings" }, { status: 400 });
  }

  const store = resolveApprovalPreferencesStore();
  const updated = await store.updateSettings({
    userId: owner.userId,
    approvalMode: parsed.approvalMode,
    uiLocale: parsed.uiLocale,
  });

  return NextResponse.json({
    approvalMode: updated.approvalMode,
    uiLocale: updated.uiLocale,
  });
}

/**
 * Create or change one rule. 400 for "Allow automatically" on any hard-floor
 * class — send, destructive, purchase, install, credential (A4.5) — and for
 * a 21st rule of the same kind (A4.6).
 */
export async function POST(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }

  let parsed: z.infer<typeof upsertRuleSchema>;
  try {
    parsed = upsertRuleSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid rule" }, { status: 400 });
  }
  const decision = normalizeRuleDecision(parsed.decision);
  if (!decision) {
    return NextResponse.json({ error: "Invalid rule" }, { status: 400 });
  }

  const store = resolveApprovalPreferencesStore();
  try {
    const rule = await store.setToolRule({
      userId: owner.userId,
      toolName: parsed.toolName,
      scope: normalizeRuleScope(parsed.scope),
      decision,
    });
    return NextResponse.json({ rule }, { status: 201 });
  } catch (err) {
    if (err instanceof RuleRejectedError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400 }
      );
    }
    throw err;
  }
}

export async function DELETE(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }

  const { searchParams } = new URL(request.url);
  const toolName = searchParams.get("toolName")?.trim();
  if (!toolName) {
    return NextResponse.json({ error: "toolName required" }, { status: 400 });
  }
  const scopeParam = searchParams.get("scope");

  const store = resolveApprovalPreferencesStore();
  const deleted = await store.deleteToolRule({
    userId: owner.userId,
    toolName,
    ...(scopeParam ? { scope: normalizeRuleScope(scopeParam) } : {}),
  });

  return NextResponse.json({ deleted, toolName });
}
