// biome-ignore-all lint/suspicious/noMisplacedAssertion: standalone check script, not a test file
/**
 * Phase 4: run every migration (0000 → 0011) against a THROWAWAY in-memory
 * Postgres (PGlite over a local socket — same setup as the Phase 2/3 checks;
 * no project database is touched), then prove:
 * - 0011 applies on a fresh database and re-applies twice (idempotent);
 * - legacy run-time tables are upgraded: ToolApprovalRule values rewritten
 *   (always_allow → allow_automatically, never_allow → ask_first), scope
 *   added, old CHECK/UNIQUE replaced; VaultSecret gets keyVersion 'legacy';
 * - an Approval row: created → decided twice concurrently (exactly one
 *   wins) → consumed once (a second consume and a changed digest refused)
 *   → expired path (idempotent) → supersede on edit;
 * - vault rows sealed under key A (plus one legacy row) are rotated to key B
 *   and stay readable with only key B; VaultUseLog stores names, not values;
 * - the Postgres rules store honours the new unique key and refuses
 *   allow_automatically for a send tool.
 *
 *   node /tmp/pglite-check/server.mjs &   # fresh in-memory DB on 127.0.0.1:54329
 *   pnpm exec tsx scripts/acceptance/phase4-pglite-check.ts
 */
import assert from "node:assert/strict";
import { createCipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const R = process.cwd();
const { drizzle } = await import(
  `${R}/node_modules/drizzle-orm/postgres-js/index.js`
);
const { migrate } = await import(
  `${R}/node_modules/drizzle-orm/postgres-js/migrator.js`
);
const postgres = (await import(`${R}/node_modules/postgres/src/index.js`))
  .default;
process.env.POSTGRES_URL = `postgres://postgres:postgres@127.0.0.1:${process.env.PGLITE_PORT ?? "54329"}/postgres`;
const KEY_A = "pglite-synthetic-vault-key-A-0123456789abcdef";
const KEY_B = "pglite-synthetic-vault-key-B-fedcba9876543210";
const AUTH = "pglite-synthetic-auth-secret-0123456789abcdef";
process.env.AUTH_SECRET = AUTH;
Reflect.deleteProperty(process.env, "SECRET_VAULT_KEY");
Reflect.deleteProperty(process.env, "SECRET_VAULT_KEY_PREVIOUS");

const { user } = await import(`${R}/lib/db/schema.ts`);
const { createPostgresApprovalStore } = await import(
  `${R}/lib/safety/approvals.ts`
);
const { computeActionDigest } = await import(`${R}/lib/safety/digest.ts`);
const { createPostgresVaultStore, getVaultKeyring } = await import(
  `${R}/lib/vault/secret-vault.ts`
);
const { createPostgresVaultUseLog } = await import(
  `${R}/lib/vault/secret-use.ts`
);
const { createPostgresApprovalPreferencesStore, RuleRejectedError } =
  await import(`${R}/lib/safety/approval-preferences.ts`);

const sql = postgres(process.env.POSTGRES_URL, { max: 2, prepare: false });
const db = drizzle(sql);
await migrate(db, { migrationsFolder: `${R}/lib/db/migrations` });
console.log("migrations 0000-0011 ok on a fresh database");

const userId = randomUUID();
await db.insert(user).values({ id: userId, email: "owner@example.test" });

const m11 = readFileSync(
  `${R}/lib/db/migrations/0011_phase4_approvals_vault.sql`,
  "utf8"
);
const applyM11 = async () => {
  for (const stmt of m11.split("--> statement-breakpoint")) {
    await sql.unsafe(stmt);
  }
};

// --- Legacy run-time tables (as parity-schema.sql created them before 4) ---
await sql`DROP TABLE "ToolApprovalRule"`;
await sql.unsafe(`CREATE TABLE "ToolApprovalRule" (
  "id" uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "toolName" varchar(80) NOT NULL,
  "decision" varchar(16) NOT NULL CHECK ("decision" IN ('always_allow', 'never_allow')),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", "toolName")
)`);
await sql`INSERT INTO "ToolApprovalRule" ("id","userId","toolName","decision") VALUES (${randomUUID()}, ${userId}, 'gmailCreateDraft', 'always_allow'), (${randomUUID()}, ${userId}, 'scheduleTask', 'never_allow')`;
await sql`DROP TABLE "VaultSecret"`;
await sql.unsafe(`CREATE TABLE "VaultSecret" (
  "id" uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "provider" varchar(64) NOT NULL DEFAULT 'custom',
  "ciphertext" text NOT NULL,
  "iv" varchar(64) NOT NULL,
  "authTag" varchar(64) NOT NULL,
  "keyHint" varchar(16) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", "name")
)`);
// A row sealed by the pre-Phase-4 vault (v1 derivation over AUTH_SECRET).
const legacyKey = Buffer.from(
  hkdfSync(
    "sha256",
    Buffer.from(AUTH, "utf8"),
    Buffer.from("assistant-parity-vault-v1", "utf8"),
    Buffer.from("aes-256-gcm", "utf8"),
    32
  )
);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", legacyKey, iv);
cipher.setAAD(Buffer.from(`${userId}:GOOGLE_CONNECTOR_REFRESH_TOKEN`, "utf8"));
const ct = Buffer.concat([
  cipher.update("legacy-refresh-synthetic", "utf8"),
  cipher.final(),
]);
await sql`INSERT INTO "VaultSecret" ("id","userId","name","provider","ciphertext","iv","authTag","keyHint") VALUES (${randomUUID()}, ${userId}, 'GOOGLE_CONNECTOR_REFRESH_TOKEN', 'google', ${ct.toString("base64")}, ${iv.toString("base64")}, ${cipher.getAuthTag().toString("base64")}, '••••')`;

await applyM11();
await applyM11();
console.log("0011 re-applied twice ok (on top of legacy run-time tables)");

const rules =
  await sql`SELECT "toolName", "decision", "scope" FROM "ToolApprovalRule" ORDER BY "toolName"`;
assert.deepEqual(
  rules.map(
    (r: Record<string, string>) => `${r.toolName}:${r.decision}:${r.scope}`
  ),
  ["gmailCreateDraft:allow_automatically:tool", "scheduleTask:ask_first:tool"]
);
await assert.rejects(
  () =>
    sql`INSERT INTO "ToolApprovalRule" ("id","userId","toolName","decision") VALUES (${randomUUID()}, ${userId}, 'x', 'always_allow')`,
  "old values are refused after 0011"
);
const [legacyRow] =
  await sql`SELECT "keyVersion", "kind" FROM "VaultSecret" WHERE "name" = 'GOOGLE_CONNECTOR_REFRESH_TOKEN'`;
assert.equal(legacyRow.keyVersion, "legacy");
assert.equal(legacyRow.kind, "oauth");
console.log(
  "legacy rule values rewritten; legacy vault row marked 'legacy' / 'oauth'"
);

// --- Approval: create → concurrent decide → consume once → expiry -------
const approvals = createPostgresApprovalStore({ sql });
const input = { to: "second@example.test", subject: "Test", body: "Hello" };
const digest = computeActionDigest("gmailSendMessage", input);
const preview = {
  toolName: "gmailSendMessage",
  fields: [{ key: "to", value: input.to }],
  editable: ["to", "subject", "body"],
  warnings: [{ code: "shares_outside" }],
  hardFloor: true,
  canAlwaysAllow: false,
  riskLevel: "high",
  untrustedSources: [],
};
const base = {
  userId,
  actionClass: "send",
  toolName: "gmailSendMessage",
  actionDigest: digest,
  summary: "Send email",
  preview,
  origin: "routine",
  originId: randomUUID(),
  toolCallId: "call-1",
  expiresAt: new Date(Date.now() + 30 * 60_000),
};
const [c1, c2] = await Promise.all([
  approvals.create(base),
  approvals.create(base),
]);
assert.equal(c1.id, c2.id, "one live row per (call, digest)");
const [web, telegram] = await Promise.all([
  approvals.decide({ userId, id: c1.id, decision: "approved", via: "web" }),
  approvals.decide({ userId, id: c1.id, decision: "denied", via: "telegram" }),
]);
assert.equal(
  [web, telegram].filter((r: { ok: boolean }) => r.ok).length,
  1,
  "exactly one answer wins"
);
const loser = web.ok ? telegram : web;
assert.equal(loser.reason, "already_decided");
const winnerStatus = web.ok ? "approved" : "denied";
const after = await approvals.get({ userId, id: c1.id });
assert.equal(after.status, winnerStatus);
console.log(
  `concurrent web + Telegram answers: one wins (${winnerStatus}), the other 'already decided'`
);

// Make sure the consume path is exercised on an approved row.
const r2 = await approvals.create({ ...base, toolCallId: "call-2" });
await approvals.decide({ userId, id: r2.id, decision: "approved", via: "web" });
const changed = computeActionDigest("gmailSendMessage", {
  ...input,
  body: "changed",
});
assert.equal(
  (await approvals.consume({ userId, id: r2.id, actionDigest: changed }))
    .reason,
  "digest_mismatch"
);
const once = await approvals.consume({
  userId,
  id: r2.id,
  actionDigest: digest,
});
assert.equal(once.ok, true);
assert.equal(once.approval.status, "executed");
const twice = await approvals.consume({
  userId,
  id: r2.id,
  actionDigest: digest,
});
assert.equal(twice.reason, "already_executed");
console.log("consumed once; a changed digest and a second consume are refused");

const stale = await approvals.create({
  ...base,
  toolCallId: "call-3",
  expiresAt: new Date(Date.now() - 60_000),
});
const chatCard = await approvals.create({
  ...base,
  origin: "chat",
  toolCallId: "call-4",
  expiresAt: null,
});
const expired = await approvals.expireDue({});
assert.deepEqual(
  expired.map((r: { id: string }) => r.id),
  [stale.id]
);
assert.equal((await approvals.expireDue({})).length, 0, "idempotent");
assert.equal(
  (await approvals.get({ userId, id: chatCard.id })).status,
  "pending",
  "chat cards wait"
);
const late = await approvals.decide({
  userId,
  id: stale.id,
  decision: "approved",
  via: "telegram",
});
assert.equal(late.ok, false);
console.log(
  "expiry: unattended row expired once; chat card still pending; late answer refused"
);

const editable = await approvals.create({ ...base, toolCallId: "call-5" });
const editedDigest = computeActionDigest("gmailSendMessage", {
  ...input,
  body: "edited",
});
const sup = await approvals.supersede({
  userId,
  id: editable.id,
  replacement: { ...base, toolCallId: "call-5", actionDigest: editedDigest },
});
assert.equal(sup.ok, true);
assert.equal(sup.previous.status, "superseded");
assert.equal(sup.approval.status, "pending");
assert.equal(
  (
    await approvals.decide({
      userId,
      id: editable.id,
      decision: "approved",
      via: "web",
    })
  ).reason,
  "already_decided"
);
console.log("edit supersedes the old row; the old id can't be approved");
assert.equal(await approvals.countPending(userId), 2);

// --- Vault rotation -------------------------------------------------------
const vaultA = createPostgresVaultStore(KEY_A, { sql });
await vaultA.upsertSecret({
  userId,
  name: "SITE_ONE",
  kind: "site_login",
  plaintext: '{"site":"s","username":"u","password":"p"}',
});
await vaultA.upsertSecret({
  userId,
  name: "TOKEN_TWO",
  plaintext: "token-two-synthetic",
});
await vaultA.upsertSecret({
  userId,
  name: "TOKEN_THREE",
  plaintext: "token-three-synthetic",
});
const vaultB = createPostgresVaultStore(KEY_B, { sql, previousKey: KEY_A });
const rotated = await vaultB.rotateAll();
assert.equal(rotated.total, 4);
assert.equal(rotated.rotated, 4);
assert.equal(rotated.failed, 0);
const versionB = getVaultKeyring({ masterKey: KEY_B }).current.version;
const versions = await sql`SELECT DISTINCT "keyVersion" FROM "VaultSecret"`;
assert.deepEqual(
  versions.map((v: { keyVersion: string }) => v.keyVersion),
  [versionB]
);
assert.equal((await vaultB.rotateAll()).rotated, 0, "idempotent");
Reflect.deleteProperty(process.env, "AUTH_SECRET");
const vaultOnlyB = createPostgresVaultStore(KEY_B, { sql });
assert.equal(
  await vaultOnlyB.resolveSecret({ userId, name: "TOKEN_TWO" }),
  "token-two-synthetic"
);
assert.equal(
  await vaultOnlyB.resolveSecret({
    userId,
    name: "GOOGLE_CONNECTOR_REFRESH_TOKEN",
  }),
  "legacy-refresh-synthetic"
);
console.log(
  `vault: 4 rows rotated to ${versionB}; readable with only the new key (previous key and AUTH_SECRET removed)`
);

const useLog = createPostgresVaultUseLog({ sql });
await useLog.record({
  userId,
  secretName: "TOKEN_TWO",
  tool: "githubReadPullRequests",
  taskId: randomUUID(),
});
const uses = await useLog.list({ userId });
assert.equal(uses.length, 1);
const cols =
  await sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'VaultUseLog' ORDER BY column_name`;
assert.deepEqual(
  cols.map((c: { column_name: string }) => c.column_name),
  ["at", "id", "secretName", "taskId", "tool", "userId"]
);
console.log("VaultUseLog: one row, no value column");

// --- Rules store against the upgraded table -------------------------------
const prefs = createPostgresApprovalPreferencesStore();
const rule = await prefs.setToolRule({
  userId,
  toolName: "write",
  scope: "class",
  decision: "ask_first",
});
assert.equal(rule.scope, "class");
const again = await prefs.setToolRule({
  userId,
  toolName: "write",
  scope: "class",
  decision: "allow_automatically",
});
assert.equal(again.id, rule.id, "upsert on (userId, scope, toolName)");
await assert.rejects(
  () =>
    prefs.setToolRule({
      userId,
      toolName: "gmailSendMessage",
      decision: "allow_automatically",
    }),
  (e: unknown) => e instanceof RuleRejectedError
);
console.log(
  "rules store: scope upsert works; allow_automatically on a send is refused"
);

await sql.end();
console.log("phase4 pglite check: PASS");
process.exit(0);
