import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { encode } from "next-auth/jwt";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ApprovalsInboxView,
  type InboxRow,
} from "../../components/approvals/approvals-inbox";
import { ApprovalCard } from "../../components/chat/approval-card";
import { VaultPanelView } from "../../components/setup/vault-panel";
import { isOwnerSession } from "../../lib/auth/owner-session";
import { classWarnings } from "../../lib/safety/action-class-table";
import {
  getCopy,
  uiCopy,
  validateBilingualDictionary,
} from "../../lib/ui-copy";
import { proxy } from "../../proxy";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const decodeHtml = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

const SEND = {
  to: "second@example.test",
  subject: "Test",
  body: "Hello from the assistant.",
};

function card(props: Record<string, unknown>) {
  return decodeHtml(
    renderToStaticMarkup(
      createElement(ApprovalCard, {
        addToolApprovalResponse: () => Promise.resolve(),
        approvalId: "approval-1",
        state: "approval-requested",
        title: "Card",
        ...props,
      } as never)
    )
  );
}

const PHASE4_KEY =
  /^(approval[A-Z_]|approvals|vault|rules|setupRow_google_send|setupReconnectForSending|setupOpenVault|telegramApproval|telegramAlreadyDecided|taskApproval(Expired|Refused|Edited))/;

test("EN/TR: every Phase 4 key exists in both languages, is not empty, keeps its placeholders, and the Turkish has its letters", () => {
  const keys = Object.keys(uiCopy.en).filter((k) => PHASE4_KEY.test(k));
  assert.ok(keys.length > 150, `found ${keys.length} Phase 4 keys`);
  const placeholders = (s: string) =>
    [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  let turkishLetters = 0;
  for (const key of keys) {
    const en = (uiCopy.en as Record<string, unknown>)[key];
    const tr = (uiCopy.tr as Record<string, unknown>)[key];
    assert.equal(typeof en, "string", key);
    assert.equal(typeof tr, "string", key);
    assert.ok(String(en).trim() && String(tr).trim(), key);
    assert.deepEqual(placeholders(String(tr)), placeholders(String(en)), key);
    assert.doesNotMatch(String(tr), /Ã|Ä±|Å|�/, `${key}: mojibake`);
    if (/[çğıöşüÇĞİÖŞÜ]/.test(String(tr))) {
      turkishLetters += 1;
    }
  }
  assert.ok(turkishLetters > 80, `Turkish letters in ${turkishLetters} keys`);
  const report = validateBilingualDictionary(
    uiCopy.en as unknown as Record<string, unknown>,
    uiCopy.tr as unknown as Record<string, unknown>
  );
  assert.deepEqual(report.missingInTr, []);
  assert.deepEqual(report.missingInEn, []);
});

test("A4.9 Turkish card: send card in Turkish — exact preview, warning, Allow once / Deny, and no Always allow (hard floor)", () => {
  const tr = getCopy("tr");
  const html = card({
    toolName: "gmailSendMessage",
    title: tr.approvalTitle_gmailSendMessage,
    input: SEND,
    locale: "tr",
    approvalRow: {
      id: "row-1",
      status: "pending",
      actionDigest: "ab12cd34".padEnd(64, "0"),
      actionClass: "send",
      decidedVia: null,
      preview: {
        fields: [
          { key: "to", value: SEND.to },
          { key: "subject", value: SEND.subject },
          { key: "body", value: SEND.body },
        ],
        warnings: classWarnings("send"),
        hardFloor: true,
        canAlwaysAllow: false,
        untrustedSources: [],
      },
    },
  });
  assert.match(html, /Bu e-postayı gönder/);
  assert.match(html, /Kime/);
  assert.match(html, /second@example\.test/);
  assert.match(html, /Hello from the assistant\./);
  assert.match(html, /Bu işlem verilerini bu sohbetin dışına gönderir\./);
  assert.match(html, /Bir kez izin ver/);
  assert.match(html, /Reddet/);
  assert.match(html, /Kontrol kodu: ab12cd34/);
  assert.match(html, /Her zaman izin ver.* seçeneği yoktur/);
  assert.doesNotMatch(html, /data-testid="approval-always-allow-button"/);
  assert.doesNotMatch(html, /Allow once|Deny</);
});

test("A4.5 UI: no Always allow on send / delete / purchase / credential cards; present on a reversible draft", () => {
  for (const toolName of [
    "gmailSendMessage",
    "calendarSendInvite",
    "githubSubmitReview",
    "driveTrashFile",
    "vaultStoreSiteLogin",
  ]) {
    const html = card({ toolName, input: {}, locale: "en" });
    assert.doesNotMatch(html, /approval-always-allow-button/, toolName);
    assert.match(html, /approval-hard-floor-note/, toolName);
  }
  const draft = card({
    toolName: "gmailCreateDraft",
    input: { recipient: "a@example.test", subject: "s", body: "b" },
    locale: "en",
  });
  assert.match(draft, /approval-always-allow-button/);
  assert.match(draft, />Always allow</);
  assert.match(draft, />Allow once</);
  assert.match(draft, />Deny</);
  assert.doesNotMatch(draft, /Never allow/);
});

test("A4.10: the delete card says it can't be undone (EN and TR)", () => {
  const en = card({
    toolName: "driveTrashFile",
    input: { fileId: "f123", fileName: "test-delete-me" },
    locale: "en",
  });
  assert.match(en, /This can't be undone\./);
  const tr = card({
    toolName: "driveTrashFile",
    input: { fileId: "f123" },
    locale: "tr",
  });
  assert.match(tr, /Bu işlem geri alınamaz\./);
});

test("untrusted source is named on the card; a card answered elsewhere says so", () => {
  const html = card({
    toolName: "gmailSendMessage",
    input: SEND,
    locale: "en",
    approvalRow: {
      id: "r",
      status: "denied",
      actionDigest: "f".repeat(64),
      actionClass: "send",
      decidedVia: "telegram",
      preview: {
        fields: [],
        warnings: classWarnings("send", ["web"]),
        hardFloor: true,
        canAlwaysAllow: false,
        untrustedSources: ["web"],
      },
    },
  });
  assert.match(html, /Suggested after reading a web page/);
  assert.match(html, /Answered elsewhere: Denied/);
  assert.doesNotMatch(html, /approval-allow-button/);
});

const ROW = (over: Partial<InboxRow>): InboxRow => ({
  id: crypto.randomUUID(),
  actionClass: "send",
  toolName: "gmailSendMessage",
  actionDigest: "1234abcd".padEnd(64, "e"),
  summary: "Send email to second@example.test: Test",
  origin: "routine",
  originId: crypto.randomUUID(),
  toolCallId: "t1",
  status: "pending",
  expiresAt: new Date(Date.now() + 25 * 60_000).toISOString(),
  decidedVia: null,
  decidedAt: null,
  executedAt: null,
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  preview: {
    fields: [
      { key: "to", value: "second@example.test" },
      { key: "body", value: "Hi" },
    ],
    editable: ["to", "subject", "body"],
    warnings: classWarnings("send"),
    hardFloor: true,
    taskTitle: "Weekly summary",
  },
  ...over,
});

test("Approvals inbox: one list across origins with Allow once / Deny / Edit, expiry, and a decided audit trail (EN + TR)", () => {
  const now = Date.now();
  for (const locale of ["en", "tr"] as const) {
    const copy = getCopy(locale);
    const html = decodeHtml(
      renderToStaticMarkup(
        createElement(ApprovalsInboxView, {
          pending: [
            ROW({ origin: "routine" }),
            ROW({
              origin: "chat",
              expiresAt: null,
              toolName: "driveTrashFile",
              actionClass: "destructive",
              preview: {
                fields: [{ key: "fileName", value: "x" }],
                editable: [],
                warnings: classWarnings("destructive"),
                hardFloor: true,
              },
            }),
            ROW({ origin: "telegram" }),
            ROW({ origin: "webhook" }),
            ROW({ origin: "task" }),
          ],
          decided: [
            ROW({
              status: "executed",
              decidedVia: "telegram",
              decidedAt: new Date(now).toISOString(),
              executedAt: new Date(now).toISOString(),
            }),
            ROW({ status: "expired" }),
          ],
          copy,
          locale,
          now,
          onDecide: () => undefined,
          onEdit: () => Promise.resolve(true),
        })
      )
    );
    for (const origin of ["routine", "chat", "telegram", "webhook", "task"]) {
      assert.ok(
        html.includes(
          (copy as unknown as Record<string, string>)[
            `approvalOrigin_${origin}`
          ]
        ),
        `${locale} ${origin}`
      );
    }
    assert.ok(html.includes(copy.approvalAllowOnce));
    assert.ok(html.includes(copy.approvalDeny));
    assert.equal(
      (html.match(/data-testid="approval-row-edit"/g) ?? []).length,
      4,
      "Edit on task-born rows only (chat cards edit in chat)"
    );
    assert.ok(html.includes(copy.approvalsOpenChat));
    assert.ok(html.includes(copy.approvalWaitsForYou));
    assert.match(html, /approval-row-expiry/);
    assert.ok(html.includes(copy.approvalsExecutedYes));
    assert.ok(html.includes(copy.approvalsExecutedNo));
    assert.ok(html.includes(copy.approvalsVia_telegram));
    assert.ok(html.includes(copy.approvalWarnIrreversible));
  }
});

test("Vault page: 'not configured' without SECRET_VAULT_KEY; list shows name/type/last use/key version and never a value", () => {
  const en = getCopy("en");
  const notConfigured = renderToStaticMarkup(
    createElement(VaultPanelView, {
      status: "not_configured",
      secrets: [],
      pendingCard: null,
      revealed: null,
      copy: en,
      locale: "en",
      onSubmitLogin: () => undefined,
      onDecidePending: () => undefined,
      onDelete: () => undefined,
      onReveal: () => undefined,
      onHide: () => undefined,
    })
  );
  assert.match(notConfigured, /SECRET_VAULT_KEY is missing/);
  const tr = getCopy("tr");
  const ready = renderToStaticMarkup(
    createElement(VaultPanelView, {
      status: "ready",
      secrets: [
        {
          id: "1",
          name: "BANK_LOGIN",
          kind: "site_login",
          keyVersion: "k2-0123456789",
          lastUsedAt: null,
          updatedAt: new Date().toISOString(),
        },
        {
          id: "2",
          name: "GOOGLE_CONNECTOR_REFRESH_TOKEN",
          kind: "oauth",
          keyVersion: "legacy",
          lastUsedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      currentKeyVersion: "k2-0123456789",
      pendingCard: null,
      revealed: null,
      copy: tr,
      locale: "tr",
      onSubmitLogin: () => undefined,
      onDecidePending: () => undefined,
      onDelete: () => undefined,
      onReveal: () => undefined,
      onHide: () => undefined,
    })
  );
  assert.match(ready, /BANK_LOGIN/);
  assert.match(ready, /Web sitesi girişi/);
  assert.match(ready, /Bağlı hesap/);
  assert.match(ready, /Eski anahtar/);
  assert.match(ready, /Göster/);
  assert.match(ready, /API anahtarları buraya girilmez/);
  assert.doesNotMatch(ready, /type="password"[^>]*value="[^"]+"/);
});

// ---------------------------------------------------------------------------
// Owner identity on every owner route
// ---------------------------------------------------------------------------

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...routeFiles(full));
    } else if (name === "route.ts") {
      out.push(path.relative(ROOT, full));
    }
  }
  return out;
}

/** Routes that are not owner-session routes, and what protects them. */
const NON_SESSION_ROUTES: Record<string, string> = {
  "app/(auth)/api/auth/[...nextauth]/route.ts":
    "Auth.js handlers (sign-in restricted to APP_OWNER_EMAIL in auth.ts)",
  "app/(auth)/api/auth/guest/route.ts":
    "guest entry: redirects to /login (proxy)",
  "app/api/cron/tick/route.ts": "CRON_SECRET / OIDC (authorizeInternalCall)",
  "app/api/tasks/run/route.ts": "internal call auth (authorizeInternalCall)",
  "app/api/telegram-webhook/route.ts":
    "webhook secret + linked chat + isOwnerIdentity",
  "app/api/webhooks/[source]/route.ts": "per-source HMAC",
  "app/api/internal/routing-selftest/route.ts":
    "404 outside preview/local dev + MAC_BRIDGE_SECRET HMAC (path-bound, 60 s skew, nonce)",
  "app/memory-demo/api/chat/route.ts": "disabled (503)",
};

test("every route file is either an owner-checked route (APP_OWNER_EMAIL identity) or a listed non-session route", () => {
  const files = routeFiles(path.join(ROOT, "app"));
  assert.ok(files.length >= 45, `found ${files.length} routes`);
  const unchecked: string[] = [];
  for (const file of files) {
    if (file in NON_SESSION_ROUTES) {
      continue;
    }
    const src = read(file);
    if (!/\b(requireOwnerSession|isOwnerSession|isOwnerIdentity)\(/.test(src)) {
      unchecked.push(file);
    }
    // "Not a guest" alone is never the gate.
    assert.doesNotMatch(
      src,
      /if \(!session\?\.user(\?\.id)? \|\| session\.user\.type === "guest"\)/,
      file
    );
    assert.doesNotMatch(src, /if \(!session\?\.user\) \{/, file);
  }
  assert.deepEqual(unchecked, []);
  for (const file of Object.keys(NON_SESSION_ROUTES)) {
    assert.ok(files.includes(file), `allow-list entry still exists: ${file}`);
  }
  for (const file of [
    "app/api/approvals/route.ts",
    "app/api/approvals/[id]/route.ts",
    "app/api/vault/route.ts",
    "app/api/vault/reveal/route.ts",
    "app/api/settings/approvals/route.ts",
  ]) {
    assert.match(read(file), /requireOwnerSession\(\)/, file);
  }
  assert.match(
    read("app/api/vault/rotate/route.ts"),
    /isOwnerSession\(session\) \|\|\s*\(await authorizeInternalCall\(request\)\)\.ok/
  );
  assert.match(read("app/api/vault/reveal/route.ts"), /no-store/);
});

test("owner-only routes reject a signed-in non-owner (session check and proxy)", async () => {
  const saved = {
    owner: process.env.APP_OWNER_EMAIL,
    secret: process.env.AUTH_SECRET,
  };
  const secret = "test-only-secret-with-at-least-32-characters";
  process.env.AUTH_SECRET = secret;
  process.env.APP_OWNER_EMAIL = "owner@example.test";
  try {
    assert.equal(
      isOwnerSession({
        user: { id: "u1", email: "owner@example.test", type: "regular" },
        expires: "",
      } as never),
      true
    );
    assert.equal(
      isOwnerSession({
        user: { id: "u2", email: "other@example.test", type: "regular" },
        expires: "",
      } as never),
      false
    );
    assert.equal(
      isOwnerSession({
        user: { id: "u3", email: "owner@example.test", type: "guest" },
        expires: "",
      } as never),
      false
    );
    assert.equal(isOwnerSession(null), false);
    for (const route of [
      "/api/approvals",
      "/api/vault",
      "/api/vault/reveal",
      "/api/settings/approvals",
    ]) {
      for (const [email, expected] of [
        ["other@example.test", 401],
        ["owner@example.test", 200],
      ] as const) {
        const cookie = await encode({
          secret,
          salt: "authjs.session-token",
          token: { email, type: "regular", id: "x" },
        });
        const res = await proxy(
          new NextRequest(`http://localhost${route}`, {
            headers: { cookie: `authjs.session-token=${cookie}` },
          })
        );
        assert.equal(res.status, expected, `${route} as ${email}`);
      }
    }
  } finally {
    for (const [k, v] of [
      ["APP_OWNER_EMAIL", saved.owner],
      ["AUTH_SECRET", saved.secret],
    ] as const) {
      if (v === undefined) {
        Reflect.deleteProperty(process.env, k);
      } else {
        process.env[k] = v;
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Migration, configuration, models
// ---------------------------------------------------------------------------

test("migration 0011 is idempotent by construction and registered", () => {
  const sql = read("lib/db/migrations/0011_phase4_approvals_vault.sql");
  const statements = sql.split("--> statement-breakpoint");
  for (const stmt of statements) {
    const body = stmt.replace(/--[^\n]*\n/g, "").trim();
    if (/^CREATE TABLE/i.test(body)) {
      assert.match(body, /^CREATE TABLE IF NOT EXISTS/i);
    }
    if (/^CREATE (UNIQUE )?INDEX/i.test(body)) {
      assert.match(body, /IF NOT EXISTS/i);
    }
    if (/^ALTER TABLE .* ADD COLUMN/i.test(body)) {
      assert.match(body, /ADD COLUMN IF NOT EXISTS/i);
    }
    if (/^ALTER TABLE .* ADD CONSTRAINT/i.test(body)) {
      assert.fail(`unguarded constraint: ${body.slice(0, 80)}`);
    }
  }
  for (const needle of [
    `CREATE TABLE IF NOT EXISTS "Approval"`,
    `CREATE TABLE IF NOT EXISTS "VaultUseLog"`,
    `ADD COLUMN IF NOT EXISTS "keyVersion"`,
    `ADD COLUMN IF NOT EXISTS "kind"`,
    `ADD COLUMN IF NOT EXISTS "lastUsedAt"`,
    `ADD COLUMN IF NOT EXISTS "scope"`,
    `SET "decision" = 'allow_automatically' WHERE "decision" = 'always_allow'`,
    `SET "decision" = 'ask_first' WHERE "decision" = 'never_allow'`,
  ]) {
    assert.ok(sql.includes(needle), needle);
  }
  assert.doesNotMatch(
    sql,
    /"value"|plaintext/i,
    "VaultUseLog never stores a value"
  );
  const journal = JSON.parse(read("lib/db/migrations/meta/_journal.json"));
  assert.equal(journal.entries.at(-1).tag, "0011_phase4_approvals_vault");
  const snap = JSON.parse(read("lib/db/migrations/meta/0011_snapshot.json"));
  assert.ok(snap.tables["public.Approval"]);
  assert.ok(snap.tables["public.VaultUseLog"]);
});

test("configuration: Google connector test users come from env (no addresses in code); vault never falls back to AUTH_SECRET; reviewer never gemini-3.8-flash", () => {
  const auth = read("lib/connectors/google-vault-auth.ts");
  assert.doesNotMatch(auth, /@gmail\.com/);
  assert.match(auth, /GOOGLE_CONNECTOR_TEST_USER_EMAILS/);
  const vault = read("lib/vault/secret-vault.ts");
  assert.doesNotMatch(
    vault,
    /SECRET_VAULT_KEY \?\?\s*process\.env\.AUTH_SECRET/
  );
  assert.doesNotMatch(vault, /\?\? env\.AUTH_SECRET/);
  for (const file of [
    "lib/safety/auto-review.ts",
    "lib/safety/auto-review-model.ts",
    "lib/safety/pipeline.ts",
  ]) {
    assert.doesNotMatch(read(file), /["'`]gemini-3\.8-flash["'`]/, file);
  }
  assert.match(read("lib/safety/auto-review-model.ts"), /HYDROGEN_ID/);
  const env = read(".env.example");
  for (const name of [
    "SECRET_VAULT_KEY_PREVIOUS",
    "GOOGLE_CONNECTOR_TEST_USER_EMAILS",
    "CONNECTOR_SENDS_ENABLED",
  ]) {
    assert.match(env, new RegExp(`^${name}=`, "m"), name);
  }
});
