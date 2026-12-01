import { z } from "zod";
import { requireOwnerSession } from "@/lib/auth/require-owner";
import { resolveApprovalStore } from "@/lib/safety/approvals";
import { resolveVaultUseLog } from "@/lib/vault/secret-use";
import {
  createPostgresVaultStore,
  VaultError,
  vaultStatus,
} from "@/lib/vault/secret-vault";
import { SITE_LOGIN_NAME_RE, stageSiteLogin } from "@/lib/vault/site-login";

const noStore = { "Cache-Control": "no-store" };

/**
 * Only website logins are entered here (§6.2). Provider and platform API
 * keys live in the hosting settings and are never accepted by any screen;
 * connector and OAuth tokens arrive only through Connect.
 */
const siteLoginSchema = z.object({
  kind: z.literal("site_login"),
  name: z.string().trim().regex(SITE_LOGIN_NAME_RE),
  site: z.string().trim().min(3).max(300),
  username: z.string().trim().min(1).max(300),
  password: z.string().min(1).max(1000),
});

export async function GET() {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  const status = vaultStatus();
  if (status.status !== "ready") {
    // A4.8: without SECRET_VAULT_KEY (AUTH_SECRET alone does not count).
    return Response.json(
      { status: "not_configured", secrets: [], recentUses: [] },
      { headers: noStore }
    );
  }
  try {
    const [secrets, recentUses] = await Promise.all([
      createPostgresVaultStore().listSecrets(owner.userId),
      resolveVaultUseLog()
        .list({ userId: owner.userId, limit: 20 })
        .catch(() => []),
    ]);
    return Response.json(
      {
        status: "ready",
        keyVersion: status.keyVersion,
        rotationPending: status.rotationPending,
        secrets,
        recentUses,
      },
      { headers: noStore }
    );
  } catch (error) {
    if (error instanceof VaultError && error.code === "vault_unavailable") {
      return Response.json(
        { status: "setup_required", secrets: [], recentUses: [] },
        { headers: noStore }
      );
    }
    return Response.json(
      { error: "Secret vault is currently unavailable" },
      { status: 503, headers: noStore }
    );
  }
}

/**
 * Add or replace a website login. Storing a credential is a hard-floor
 * action: this only stages the value and returns the approval card (202);
 * the login is stored when the owner presses Allow once.
 */
export async function POST(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  if (vaultStatus().status !== "ready") {
    return Response.json(
      { error: "SECRET_VAULT_KEY is not configured" },
      { status: 503, headers: noStore }
    );
  }
  let parsed: z.infer<typeof siteLoginSchema>;
  try {
    parsed = siteLoginSchema.parse(await request.json());
  } catch {
    return Response.json(
      {
        error:
          "Only website logins can be added here. API keys are set in the hosting settings; accounts are linked with Connect.",
      },
      { status: 400, headers: noStore }
    );
  }
  try {
    const approval = await stageSiteLogin({
      approvals: resolveApprovalStore(),
      userId: owner.userId,
      input: parsed,
    });
    return Response.json({ approval }, { status: 202, headers: noStore });
  } catch {
    return Response.json(
      { error: "Could not prepare the login" },
      { status: 503, headers: noStore }
    );
  }
}

export async function DELETE(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  const name = new URL(request.url).searchParams.get("name")?.trim() ?? "";
  if (!/^[A-Za-z0-9._-]{2,120}$/.test(name)) {
    return Response.json({ error: "Invalid name" }, { status: 400 });
  }
  try {
    const deleted = await createPostgresVaultStore().deleteSecret({
      userId: owner.userId,
      name,
    });
    return Response.json({ deleted }, { headers: noStore });
  } catch {
    return Response.json(
      { error: "Secret vault is currently unavailable" },
      { status: 503 }
    );
  }
}
