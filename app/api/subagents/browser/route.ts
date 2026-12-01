import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/app/(auth)/auth";
import { isOwnerSession } from "@/lib/auth/require-owner";
import { createPostgresApprovalPreferencesStore } from "@/lib/safety/approval-preferences";
import { runBrowserSubagentTask } from "@/lib/subagents/browser-agent";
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

const browserTaskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  allowedDomains: z.array(z.string().trim().min(3).max(120)).min(1).max(10),
  steps: z
    .array(
      z.object({
        url: z.string().url().max(1024),
        action: z.enum([
          "navigate",
          "click",
          "type",
          "submit",
          "scroll",
          "extract",
        ]),
        selector: z.string().max(240).optional(),
        inputValue: z.string().max(500).optional(),
        domContextSnippet: z.string().max(1000).optional(),
      })
    )
    .min(1)
    .max(15),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const parsed = browserTaskSchema.parse(await request.json());
    // No browser / worktree runner is attached here: the subagent fails fast
    // with an EN/TR reason (never `succeeded` without real work).
    const task = await runBrowserSubagentTask({
      store: createPostgresTaskStore(),
      userId: session.user.id,
      locale: await ownerUiLocale(session.user.id),
      title: parsed.title,
      allowedDomains: parsed.allowedDomains,
      steps: parsed.steps,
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
            : "Invalid browser subagent request",
      },
      { status: 400 }
    );
  }
}
