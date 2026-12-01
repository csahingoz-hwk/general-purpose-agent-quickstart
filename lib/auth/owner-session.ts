import type { Session } from "next-auth";
import { isOwnerIdentity } from "@/lib/access-policy";

/**
 * Pure owner check (no Auth.js import, so tests and non-route code can use
 * it): signed in AND the account is APP_OWNER_EMAIL ("not a guest" is not
 * enough). Routes call it through lib/auth/require-owner.ts.
 */
export type OwnerSession = Session & {
  user: NonNullable<Session["user"]> & { id: string };
};

export function isOwnerSession(
  session: Session | null | undefined
): session is OwnerSession {
  return Boolean(
    session?.user?.id &&
      isOwnerIdentity(session.user as { email?: unknown; type?: unknown })
  );
}
