import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/app/(auth)/auth";
import { isOwnerSession } from "@/lib/auth/require-owner";
import { createPostgresApprovalPreferencesStore } from "@/lib/safety/approval-preferences";
import { runWorktreeCoderTask } from "@/lib/subagents/worktree-coder";
import {
  createPostgresTaskStore,
  TaskStoreUnavailableError,
} from "@/lib/tasks/runner";

async function ownerUiLocale(userId: string): Promise<"en" | "tr" | null> {
  const settings = await createPostgresApprovalPreferencesStore()
    .getSettings(userId)
    .catch(() => null);
  return settings?.uiLocale === "en" || settings?.uiLocale === "tr"
    ? settings.uiLocale
    : null;
}

const coderTaskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  prompt: z.string().trim().min(4).max(4000),
  targetBranch: z.string().trim().min(4).max(80),
  baseRef: z.string().trim().max(80).default("HEAD"),
  requestPush: z.boolean().default(true),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const parsed = coderTaskSchema.parse(await request.json());
    // No browser / worktree runner is attached here: the subagent fails fast
    // with an EN/TR reason (never `succeeded` without real work).
    const task = await runWorktreeCoderTask({
      store: createPostgresTaskStore(),
      userId: session.user.id,
      locale: await ownerUiLocale(session.user.id),
      title: parsed.title,
      prompt: parsed.prompt,
      targetBranch: parsed.targetBranch,
      baseRef: parsed.baseRef,
      requestPush: parsed.requestPush,
    });
    if (task.status === "failed") {
      return NextResponse.json(
        { task, error: task.error ?? "Task failed" },
        { status: 503 }
      );
    }
    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    if (err instanceof TaskStoreUnavailableError) {
      return NextResponse.json(
        { error: "BackgroundTask table requires parity-schema.sql setup" },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Invalid coding subagent request",
      },
      { status: 400 }
    );
  }
}
