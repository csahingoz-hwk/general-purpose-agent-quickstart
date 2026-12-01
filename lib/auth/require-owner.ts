import { auth } from "@/app/(auth)/auth";
import { isOwnerSession, type OwnerSession } from "./owner-session";

export { isOwnerSession, type OwnerSession } from "./owner-session";

/**
 * Owner routes (REDESIGN_PLAN §6.1): signed in AND the account is
 * `APP_OWNER_EMAIL`. "Not a guest" is not enough. Every owner route calls
 * this (or `isOwnerIdentity` directly); tests/security/phase4-owner-routes
 * enumerates the route files to keep it that way.
 */
export async function requireOwnerSession(): Promise<
  | { ok: true; session: OwnerSession; userId: string }
  | { ok: false; response: Response }
> {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return {
      ok: false,
      response: Response.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true, session, userId: session.user.id };
}
