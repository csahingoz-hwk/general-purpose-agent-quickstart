import { auth } from "@/app/(auth)/auth";
import { isOwnerSession } from "@/lib/auth/require-owner";
import { authorizeInternalCall } from "@/lib/tasks/internal-auth";
import {
  createPostgresVaultStore,
  vaultStatus,
} from "@/lib/vault/secret-vault";

/**
 * Key rotation job (A4.8). Caller: the signed-in owner, or the scheduler
 * (CRON_SECRET / OIDC — the same check as the tick). Re-seals every
 * VaultSecret row under SECRET_VAULT_KEY, reading older rows with
 * SECRET_VAULT_KEY_PREVIOUS (or the one-time legacy upgrade). Idempotent:
 * rows already on the current key are skipped. Returns counts only.
 */
export async function POST(request: Request) {
  const session = await auth();
  const allowed =
    isOwnerSession(session) || (await authorizeInternalCall(request)).ok;
  if (!allowed) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const status = vaultStatus();
  if (status.status !== "ready") {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  try {
    const result = await createPostgresVaultStore().rotateAll?.();
    return Response.json(
      { ...result, previousKeyStillSet: status.rotationPending },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json({ error: "rotation_failed" }, { status: 503 });
  }
}
