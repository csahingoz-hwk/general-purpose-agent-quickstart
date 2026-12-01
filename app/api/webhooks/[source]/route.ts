import { NextResponse } from "next/server";
import { resolveEventRoutineStore } from "@/lib/routines/event-routines";
import { dispatchTask } from "@/lib/tasks/executor-runtime";
import { createPostgresTaskStore } from "@/lib/tasks/runner";
import {
  isWebhooksEnabled,
  processSignedWebhookEvent,
} from "@/lib/webhooks/event-triggers";

export async function POST(
  request: Request,
  context: { params: Promise<{ source: string }> }
) {
  if (!isWebhooksEnabled()) {
    return NextResponse.json(
      { error: "Inbound webhook triggers are disabled" },
      { status: 503 }
    );
  }

  const ownerUserId = (process.env.WEBHOOK_OWNER_USER_ID ?? "").trim();
  const webhookSecret = process.env.WEBHOOK_HMAC_SECRET ?? "";
  if (!ownerUserId || !webhookSecret) {
    return NextResponse.json(
      { error: "Webhook secret or owner binding is not configured" },
      { status: 503 }
    );
  }

  const { source } = await context.params;
  const rawBody = await request.text();
  if (rawBody.length > 256 * 1024) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  const signatureHeader =
    request.headers.get("x-hub-signature-256") ??
    request.headers.get("x-webhook-signature-256");
  const eventType =
    request.headers.get("x-github-event") ??
    request.headers.get("x-webhook-event") ??
    "event";
  const externalEventId =
    request.headers.get("x-github-delivery") ??
    request.headers.get("x-webhook-event-id") ??
    request.headers.get("x-webhook-delivery") ??
    null;

  // The owner's own RoutineTrigger rows decide what runs (no catch-all rule).
  const eventStore = resolveEventRoutineStore();
  const rules = await eventStore
    .listTriggers(ownerUserId)
    .catch(() => [] as Awaited<ReturnType<typeof eventStore.listTriggers>>);
  const taskStore = createPostgresTaskStore();

  const result = await processSignedWebhookEvent({
    source,
    eventType,
    rawBody,
    signatureHeader,
    secret: webhookSecret,
    ownerUserId,
    rules,
    taskStore,
    externalEventId,
    claimEventOnce: (o) => eventStore.claimEventOnce(o),
  });

  if (result.status === "unauthorized") {
    return NextResponse.json(
      { error: "Invalid HMAC signature" },
      { status: 401 }
    );
  }

  if (result.status === "enqueued") {
    // Event routines fire now; they don't wait for the minute tick.
    await Promise.all(
      result.tasks.map((task) => dispatchTask(task).catch(() => null))
    );
  }

  return NextResponse.json(result, { status: 200 });
}
