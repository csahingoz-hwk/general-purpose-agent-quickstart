import { z } from "zod";
import { requireOwnerSession } from "@/lib/auth/require-owner";
import { resolveVaultUseLog } from "@/lib/vault/secret-use";
import {
  createPostgresVaultStore,
  vaultStatus,
} from "@/lib/vault/secret-vault";
import { revealSiteLogin } from "@/lib/vault/site-login";

const noStore = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

/**
 * Owner-only reveal of a website login: an explicit POST from a click,
 * owner identity checked, logged in VaultUseLog as `owner_reveal`, never
 * cached. Only `site_login` rows can be revealed (never tokens or keys).
 */
export async function POST(request: Request) {
  const owner = await requireOwnerSession();
  if (!owner.ok) {
    return owner.response;
  }
  if (vaultStatus().status !== "ready") {
    return Response.json(
      { error: "not_configured" },
      { status: 503, headers: noStore }
    );
  }
  let name: string;
  try {
    name = z
      .object({
        name: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9_-]{2,60}$/),
      })
      .parse(await request.json()).name;
  } catch {
    return Response.json(
      { error: "Invalid name" },
      { status: 400, headers: noStore }
    );
  }
  try {
    const value = await revealSiteLogin({
      vault: createPostgresVaultStore(),
      useLog: resolveVaultUseLog(),
      userId: owner.userId,
      name,
    });
    if (!value) {
      return Response.json(
        { error: "Not found" },
        { status: 404, headers: noStore }
      );
    }
    return Response.json({ login: value }, { headers: noStore });
  } catch {
    return Response.json(
      { error: "Secret vault is currently unavailable" },
      { status: 503, headers: noStore }
    );
  }
}
