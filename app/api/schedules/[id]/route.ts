import { z } from "zod";
import { auth } from "@/app/(auth)/auth";
import { isOwnerIdentity } from "@/lib/access-policy";
import { isPickable, normalizeEffort } from "@/lib/ai/catalog";
import { computeNextRunAt } from "@/lib/cron/cron-utils";
import {
  deleteCronJob,
  getCronJobByIdAndUser,
  setCronJobEnabled,
  setCronJobModel,
} from "@/lib/db/queries";
import { dispatchTask } from "@/lib/tasks/executor-runtime";
import {
  createPostgresTaskStore,
  TaskStoreUnavailableError,
} from "@/lib/tasks/runner";
import { resolveTaskRuntime } from "@/lib/tasks/runtime";

const toggleSchema = z
  .object({
    enabled: z.boolean().optional(),
    /** Phase 3 (A3.2): the routine's model and effort for its next runs. */
    modelId: z.string().max(64).nullable().optional(),
    effort: z.enum(["low", "medium", "high", "xhigh"]).nullable().optional(),
  })
  .refine(
    (b) =>
      b.enabled !== undefined ||
      b.modelId !== undefined ||
      b.effort !== undefined,
    { message: "Nothing to change" }
  );

const uuidSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || !isOwnerIdentity(session.user)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof toggleSchema>;
  try {
    body = toggleSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return Response.json({ error: "Invalid schedule id" }, { status: 400 });
  }
  const existing = await getCronJobByIdAndUser({
    id,
    userId: session.user.id,
  });
  if (!existing) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  if (body.modelId !== undefined || body.effort !== undefined) {
    const modelId = body.modelId ?? null;
    if (modelId !== null && !isPickable(modelId, "task")) {
      return Response.json({ error: "Unknown model" }, { status: 400 });
    }
    await setCronJobModel({
      id,
      userId: session.user.id,
      modelId,
      effort: modelId ? normalizeEffort(modelId, body.effort) : null,
    });
  }

  let updated = existing;
  if (body.enabled !== undefined) {
    const nextRunAt = body.enabled
      ? computeNextRunAt(existing.cronExpression, existing.timezone)
      : undefined;
    updated =
      (await setCronJobEnabled({
        id,
        userId: session.user.id,
        enabled: body.enabled,
        nextRunAt,
      })) ?? existing;
  }
  const fresh =
    (await getCronJobByIdAndUser({ id, userId: session.user.id })) ?? updated;

  return Response.json({
    schedule: fresh
      ? {
          id: fresh.id,
          enabled: fresh.enabled,
          nextRunAt: fresh.nextRunAt.toISOString(),
          modelId: fresh.modelId ?? null,
          effort: fresh.effort ?? null,
        }
      : null,
  });
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || !isOwnerIdentity(session.user)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return Response.json({ error: "Invalid schedule id" }, { status: 400 });
  }
  const job = await getCronJobByIdAndUser({ id, userId: session.user.id });
  if (!job) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const store = createPostgresTaskStore();
    // "Run now" goes through the same durable executor as scheduled runs:
    // the result is recorded on the routine when the task finishes.
    const task = await store.enqueueTask({
      userId: session.user.id,
      kind: "routine",
      title: `Routine (${job.cronExpression})`,
      prompt: job.prompt,
      riskLevel: "medium",
      scheduleId: job.id,
      origin: "routine",
      runtime: resolveTaskRuntime({ kind: "routine", prompt: job.prompt }),
    });
    const dispatched = await dispatchTask(task).catch(() => null);
    return Response.json(
      { task, dispatch: dispatched?.mode ?? "none" },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof TaskStoreUnavailableError) {
      return Response.json(
        {
          error:
            "BackgroundTask table requires applying lib/db/parity-schema.sql first.",
        },
        { status: 503 }
      );
    }
    return Response.json(
      { error: "Could not enqueue routine preview" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || !isOwnerIdentity(session.user)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return new Response("Invalid schedule id", { status: 400 });
  }
  const deleted = await deleteCronJob({ id, userId: session.user.id });
  if (!deleted) {
    return new Response("Not found", { status: 404 });
  }
  return Response.json({ id, deleted: true });
}
