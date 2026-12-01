import { randomUUID } from "node:crypto";
import type { ApprovalRecord, ApprovalStore } from "@/lib/safety/approvals";
import { computeActionDigest } from "@/lib/safety/digest";
import {
  buildApprovalPreview,
  decideAction,
  summarizeAction,
} from "@/lib/safety/pipeline";
import type { VaultUseLogStore } from "./secret-use";
import {
  normalizeSecretName,
  type SecretVaultStore,
  sealStaged,
  secretFingerprint,
  VaultError,
} from "./secret-vault";

/**
 * Website logins (REDESIGN_PLAN §6.2): the only secrets the owner types, on
 * a dedicated masked form. Storing or replacing one is a `credential` action
 * (hard floor): the form only STAGES the value — sealed under the vault key
 * and bound to this request — and raises an approval card. The login is
 * stored only when that card is allowed (approval-runtime.ts). The password
 * is never shown on the card and never returned by any API except the
 * owner's explicit reveal.
 */
export type SiteLoginInput = {
  name: string;
  site: string;
  username: string;
  password: string;
};

export type SiteLoginValue = {
  site: string;
  username: string;
  password: string;
};

export const SITE_LOGIN_NAME_RE = /^[A-Za-z0-9_-]{2,60}$/;

export function parseSiteLoginValue(plaintext: string): SiteLoginValue | null {
  try {
    const v = JSON.parse(plaintext) as Partial<SiteLoginValue>;
    if (
      typeof v.site === "string" &&
      typeof v.username === "string" &&
      typeof v.password === "string"
    ) {
      return { site: v.site, username: v.username, password: v.password };
    }
  } catch {
    /* not a site login */
  }
  return null;
}

export async function stageSiteLogin(opts: {
  approvals: ApprovalStore;
  userId: string;
  input: SiteLoginInput;
  masterKey?: string;
  now?: Date;
}): Promise<ApprovalRecord> {
  const name = normalizeSecretName(opts.input.name);
  if (!SITE_LOGIN_NAME_RE.test(name)) {
    throw new VaultError("vault_invalid_input", "Invalid login name");
  }
  const requestId = randomUUID();
  const value: SiteLoginValue = {
    site: opts.input.site.trim(),
    username: opts.input.username.trim(),
    password: opts.input.password,
  };
  const sealed = sealStaged({
    userId: opts.userId,
    name,
    requestId,
    plaintext: JSON.stringify(value),
    masterKey: opts.masterKey,
  });
  // What the card shows (password masked) and what the digest binds (a keyed
  // fingerprint of the password, never the password itself).
  const shown = {
    name,
    site: value.site,
    username: value.username,
    password: "set",
  };
  const decision = await decideAction({
    toolName: "vaultStoreSiteLogin",
    input: shown,
  });
  const digest = computeActionDigest("vaultStoreSiteLogin", {
    name,
    site: value.site,
    username: value.username,
    passwordFingerprint: secretFingerprint(value.password, opts.masterKey),
    requestId,
  });
  return await opts.approvals.create({
    userId: opts.userId,
    actionClass: decision.actionClass,
    toolName: "vaultStoreSiteLogin",
    actionDigest: digest,
    summary: summarizeAction("vaultStoreSiteLogin", shown),
    preview: { ...buildApprovalPreview(decision, shown), editable: [] },
    origin: "vault",
    originId: requestId,
    toolCallId: "vault-store",
    expiresAt: null,
    sealed,
    now: opts.now,
  });
}

/** Owner-only reveal of a site login: logged as `owner_reveal`. */
export async function revealSiteLogin(opts: {
  vault: SecretVaultStore;
  useLog: VaultUseLogStore;
  userId: string;
  name: string;
}): Promise<SiteLoginValue | null> {
  const secrets = await opts.vault.listSecrets(opts.userId);
  const meta = secrets.find((s) => s.name === normalizeSecretName(opts.name));
  if (!meta || meta.kind !== "site_login") {
    return null;
  }
  const plaintext = await opts.vault.resolveSecret({
    userId: opts.userId,
    name: meta.name,
  });
  if (!plaintext) {
    return null;
  }
  await opts.useLog.record({
    userId: opts.userId,
    secretName: meta.name,
    tool: "owner_reveal",
  });
  return parseSiteLoginValue(plaintext);
}
