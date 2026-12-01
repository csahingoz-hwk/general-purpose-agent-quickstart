/**
 * Scoped, single-use secret grants for Mac bridge jobs (REDESIGN_PLAN §6.2).
 *
 * DESIGN STUB — Phase 5 implements it. Nothing here issues a grant yet; the
 * types and the function signatures are fixed now so the bridge job format
 * (BRIDGE_AND_DESKTOP_SPEC.md §3) can carry them.
 *
 * Shape of a grant:
 * - bound to one owner, one secret name, one paired device and one job id;
 * - delivered inside the server-signed job, sealed to the device's public
 *   key (never in plain text on the wire or in the job row);
 * - injected by the bridge as one environment variable (`envVar`) for that
 *   one process, then discarded;
 * - single use: the first `redeem` flips `usedAt`; a second redeem, an
 *   expired grant, a revoked device or a job digest mismatch is refused;
 * - every issue and redeem writes a `VaultUseLog` row (`tool` =
 *   `bridge:<jobKind>`, `taskId` = the job's task), never the value.
 */

export type VaultGrant = {
  id: string;
  userId: string;
  secretName: string;
  deviceId: string;
  jobId: string;
  /** Digest of the signed job the grant belongs to. */
  jobDigest: string;
  /** e.g. `SITE_LOGIN_PASSWORD`; uppercase, [A-Z0-9_]. */
  envVar: string;
  issuedAt: string;
  expiresAt: string;
  usedAt: string | null;
};

export type IssueGrantRequest = {
  userId: string;
  secretName: string;
  deviceId: string;
  jobId: string;
  jobDigest: string;
  envVar: string;
  /** At most 10 minutes. */
  ttlSeconds?: number;
};

export type SealedGrant = {
  grant: Omit<VaultGrant, "usedAt">;
  /** Value sealed to the device's Ed25519→X25519 key (Phase 5). */
  sealedValue: string;
};

export interface VaultGrantService {
  issue: (request: IssueGrantRequest) => Promise<SealedGrant>;
  redeem: (opts: {
    grantId: string;
    deviceId: string;
    jobDigest: string;
  }) => Promise<{ ok: true } | { ok: false; reason: string }>;
  revokeForDevice: (deviceId: string) => Promise<number>;
}

export class VaultGrantsNotAvailableError extends Error {
  readonly code = "vault_grants_phase5" as const;
  constructor() {
    super("Secret grants for Mac jobs arrive with the Mac bridge (Phase 5).");
  }
}

export const MAX_GRANT_TTL_SECONDS = 600;

/** Phase 4 stub: every call is refused. */
export function createVaultGrantService(): VaultGrantService {
  return {
    issue: () => Promise.reject(new VaultGrantsNotAvailableError()),
    redeem: () =>
      Promise.resolve({ ok: false as const, reason: "not_available" }),
    revokeForDevice: () => Promise.resolve(0),
  };
}
