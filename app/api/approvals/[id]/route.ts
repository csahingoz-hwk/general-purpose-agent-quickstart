import { z } from "zod";
import { requireOwnerSession } from "@/lib/auth/require-owner";
import { editApproval } from "@/lib/safety/approval-service";
import { resolveApprovalStore } from "@/lib/safety/approvals";
import { createPostgresTaskStore } from "@/lib/tasks/runner";

const decideSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  /** The digest the owner saw; must still match (edits invalidate). */
  digest: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});

const editSchema = z.object({
  fields: z.record(z.string().min(1).max(40), z.string().max(20_000)),
});

/** Allow once / Deny from the web. First answer wins (409 otherwise). */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "Invalid approval id" }, { status: 400 });
  }
  let body: z.infer<typeof decideSchema>;
  try {
    body = decideSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Invalid decision" }, { status: 400 });
  }
  const { answerApprovalInProduction } = await import(
    "@/lib/safety/approval-runtime"
  );
  const answered = await answerApprovalInProduction({
    userId: owner.userId,
    approvalId: id,
    decision: body.decision === "approve" ? "approved" : "denied",
    via: "web",
    expectedDigest: body.digest,
  });
  if (!answered.ok) {
    const status = answered.reason === "not_found" ? 404 : 409;
    return Response.json(
      { error: answered.reason, approval: answered.approval },
      { status }
    );
  }
  return Response.json({ approval: answered.approval });
}

/**
 * Edit (A4.2): change the editable fields of a waiting background-task
 * action. The old row is superseded and a new pending row (new digest) must
 * be approved. Chat cards are edited in the chat itself.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "Invalid approval id" }, { status: 400 });
  }
  let body: z.infer<typeof editSchema>;
  try {
    body = editSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Invalid edit" }, { status: 400 });
  }
  const result = await editApproval({
    approvals: resolveApprovalStore(),
    taskStore: createPostgresTaskStore(),
    userId: owner.userId,
    approvalId: id,
    fields: body.fields,
  });
  if (!result.ok) {
    const status =
      result.reason === "not_found"
        ? 404
        : result.reason === "already_decided"
          ? 409
          : 400;
    return Response.json(
      { error: result.reason, message: result.message ?? null },
      { status }
    );
  }
  return Response.json({
    previous: result.previous,
    approval: result.approval,
  });
}
