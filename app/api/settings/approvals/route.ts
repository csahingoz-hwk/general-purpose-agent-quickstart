import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnerSession } from "@/lib/auth/require-owner";
import {
  normalizeRuleScope,
  resolveApprovalPreferencesStore,
} from "@/lib/safety/approval-preferences";
import { upsertRuleRequest } from "@/lib/safety/rules-api";

const updateSettingsSchema = z.object({
  approvalMode: z.enum(["ask_every_time", "draft_without_asking"]).optional(),
  uiLocale: z.enum(["auto", "en", "tr"]).optional(),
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

/** Create or change one rule (400 on hard floor / 21st rule: rules-api.ts). */
export async function POST(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid rule" }, { status: 400 });
  }
  const result = await upsertRuleRequest({
    store: resolveApprovalPreferencesStore(),
    userId: owner.userId,
    body,
  });
  return NextResponse.json(result.body, { status: result.status });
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
