import assert from "node:assert/strict";
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { test } from "node:test";
import type { ModelMessage, ToolSet } from "ai";
import { createCalendarAndGithubTools } from "../../lib/ai/tools/calendar-github-connectors";
import { GITHUB_VAULT_SECRET_NAME } from "../../lib/connectors/calendar-and-github";
import {
  applyOwnerPoliciesToToolSet,
  createInMemoryExecutionJournalStore,
} from "../../lib/safety/approval-preferences";
import { answerApproval } from "../../lib/safety/approval-service";
import { createInMemoryApprovalStore } from "../../lib/safety/approvals";
import { toPublicTask } from "../../lib/tasks/checkpoint";
import { type RunModelStep, runTaskSlice } from "../../lib/tasks/executor";
import { deliverTaskResult } from "../../lib/tasks/results";
import { createInMemoryTaskStore } from "../../lib/tasks/runner";
import { createVaultGrantService } from "../../lib/vault/grants";
import {
  createInMemoryVaultUseLog,
  resolveVaultUseLog,
  scrubSecret,
  withVaultSecret,
} from "../../lib/vault/secret-use";
import {
  createInMemoryVaultStore,
  decryptSecretPayload,
  encryptSecretPayload,
  getVaultKeyring,
  isVaultConfigured,
  LEGACY_KEY_VERSION,
  openStaged,
  VaultError,
  vaultStatus,
} from "../../lib/vault/secret-vault";
import { revealSiteLogin, stageSiteLogin } from "../../lib/vault/site-login";

const OWNER = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";
const KEY_A = "phase4-synthetic-vault-key-A-0123456789abcdef";
const KEY_B = "phase4-synthetic-vault-key-B-fedcba9876543210";
const AUTH = "phase4-synthetic-auth-secret-0123456789abcdef";

function withEnv(
  vars: Record<string, string | undefined>,
  fn: () => void | Promise<void>
) {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) {
      Reflect.deleteProperty(process.env, k);
    } else {
      process.env[k] = vars[k];
    }
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) {
        Reflect.deleteProperty(process.env, k);
      } else {
        process.env[k] = v;
      }
    }
  };
  try {
    const out = fn();
    if (out instanceof Promise) {
      return out.finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

/** What the pre-Phase-4 vault wrote (v1 derivation, `${userId}:${NAME}` AAD). */
function legacySeal(
  raw: string,
  userId: string,
  name: string,
  plaintext: string
) {
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(raw, "utf8"),
      Buffer.from("assistant-parity-vault-v1", "utf8"),
      Buffer.from("aes-256-gcm", "utf8"),
      32
    )
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${userId}:${name}`, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ct.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

test("A4.8: with only AUTH_SECRET set the vault is 'not configured'; SECRET_VAULT_KEY is required", async () => {
  await withEnv(
    {
      SECRET_VAULT_KEY: undefined,
      SECRET_VAULT_KEY_PREVIOUS: undefined,
      AUTH_SECRET: AUTH,
    },
    () => {
      assert.equal(isVaultConfigured(), false);
      assert.equal(vaultStatus().status, "not_configured");
      assert.equal(getVaultKeyring(), null);
      assert.throws(
        () =>
          encryptSecretPayload({
            userId: OWNER,
            name: "X",
            plaintext: "value-123456",
          }),
        (e: unknown) =>
          e instanceof VaultError && e.code === "vault_key_missing"
      );
    }
  );
  await withEnv({ SECRET_VAULT_KEY: KEY_A, AUTH_SECRET: AUTH }, () => {
    assert.equal(isVaultConfigured(), true);
    assert.equal(vaultStatus().status, "ready");
    assert.match(vaultStatus().keyVersion ?? "", /^k2-[0-9a-f]{10}$/);
  });
});

test("vault v2: round trip, tamper fails, binding to user and name (moved or renamed rows fail)", async () => {
  const store = createInMemoryVaultStore(KEY_A);
  await store.upsertSecret({
    userId: OWNER,
    name: "github_connector_pat",
    provider: "github",
    plaintext: "ghp_synthetic_ROUNDTRIP_0001",
  });
  assert.equal(
    await store.resolveSecret({
      userId: OWNER,
      name: GITHUB_VAULT_SECRET_NAME,
    }),
    "ghp_synthetic_ROUNDTRIP_0001"
  );
  const [meta] = await store.listSecrets(OWNER);
  assert.equal(meta.kind, "connector");
  assert.match(meta.keyVersion ?? "", /^k2-/);
  assert.ok(meta.lastUsedAt, "last use recorded");
  assert.equal(JSON.stringify(meta).includes("ROUNDTRIP"), false);

  const row = store._rows.get(`${OWNER}:${GITHUB_VAULT_SECRET_NAME}`);
  assert.ok(row);
  // Tamper: flip one ciphertext byte.
  const ct = Buffer.from(row.ciphertext, "base64");
  ct[0] ^= 0xff;
  const tampered = { ...row, ciphertext: ct.toString("base64") };
  store._rows.set(`${OWNER}:TAMPERED`, { ...tampered, name: "TAMPERED" });
  await assert.rejects(
    () => store.resolveSecret({ userId: OWNER, name: "TAMPERED" }),
    (e: unknown) =>
      e instanceof VaultError && e.code === "vault_integrity_failed"
  );
  // Moved to another user: fails.
  store._rows.set(`${OTHER}:${GITHUB_VAULT_SECRET_NAME}`, {
    ...row,
    userId: OTHER,
  });
  await assert.rejects(
    () =>
      store.resolveSecret({ userId: OTHER, name: GITHUB_VAULT_SECRET_NAME }),
    (e: unknown) => e instanceof VaultError
  );
  // Renamed: fails.
  store._rows.set(`${OWNER}:RENAMED_PAT`, { ...row, name: "RENAMED_PAT" });
  await assert.rejects(
    () => store.resolveSecret({ userId: OWNER, name: "RENAMED_PAT" }),
    (e: unknown) => e instanceof VaultError
  );
  // Wrong key: fails.
  assert.throws(() =>
    decryptSecretPayload({
      userId: OWNER,
      name: GITHUB_VAULT_SECRET_NAME,
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
      keyVersion: row.keyVersion,
      masterKey: KEY_B,
    })
  );
});

test("A4.8 rotation: new key + previous key → the job re-seals every row (legacy ones too); removing the previous key breaks nothing", async () => {
  await withEnv(
    {
      SECRET_VAULT_KEY: undefined,
      SECRET_VAULT_KEY_PREVIOUS: undefined,
      AUTH_SECRET: AUTH,
    },
    async () => {
      const a = createInMemoryVaultStore(KEY_A);
      await a.upsertSecret({
        userId: OWNER,
        name: "SITE_ONE",
        kind: "site_login",
        plaintext: '{"site":"s","username":"u","password":"p1-synthetic"}',
      });
      await a.upsertSecret({
        userId: OWNER,
        name: "TOKEN_TWO",
        plaintext: "token-two-synthetic-value",
      });
      await a.upsertSecret({
        userId: OTHER,
        name: "TOKEN_THREE",
        plaintext: "token-three-synthetic-value",
      });
      // A legacy row sealed by the old vault under AUTH_SECRET.
      const legacy = legacySeal(
        AUTH,
        OWNER,
        "LEGACY_FOUR",
        "legacy-four-synthetic-value"
      );
      const now = new Date().toISOString();
      a._rows.set(`${OWNER}:LEGACY_FOUR`, {
        id: crypto.randomUUID(),
        userId: OWNER,
        name: "LEGACY_FOUR",
        provider: "custom",
        kind: "connector",
        ...legacy,
        keyHint: "••••",
        keyVersion: LEGACY_KEY_VERSION,
        lastUsedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      // Rotate: B current, A previous — same rows ("same database").
      const b = createInMemoryVaultStore(KEY_B, { previousKey: KEY_A });
      for (const [k, v] of a._rows) {
        b._rows.set(k, { ...v });
      }
      const result = await b.rotateAll();
      assert.equal(result.total, 4);
      assert.equal(result.rotated, 4);
      assert.equal(result.failed, 0);
      const versionB = getVaultKeyring({ masterKey: KEY_B })?.current.version;
      for (const row of b._rows.values()) {
        assert.equal(row.keyVersion, versionB, row.name);
      }
      // Idempotent.
      assert.equal((await b.rotateAll()).rotated, 0);

      // Previous key removed (and AUTH_SECRET irrelevant): everything still opens.
      const c = createInMemoryVaultStore(KEY_B);
      for (const [k, v] of b._rows) {
        c._rows.set(k, { ...v });
      }
      await withEnv({ AUTH_SECRET: undefined }, async () => {
        assert.equal(
          await c.resolveSecret({ userId: OWNER, name: "TOKEN_TWO" }),
          "token-two-synthetic-value"
        );
        assert.equal(
          await c.resolveSecret({ userId: OTHER, name: "TOKEN_THREE" }),
          "token-three-synthetic-value"
        );
        assert.equal(
          await c.resolveSecret({ userId: OWNER, name: "LEGACY_FOUR" }),
          "legacy-four-synthetic-value"
        );
      });

      // Legacy rows are NOT readable as a normal key: without SECRET_VAULT_KEY
      // there is no keyring at all.
      const noKey = createInMemoryVaultStore(undefined);
      const legacyRow = a._rows.get(`${OWNER}:LEGACY_FOUR`);
      assert.ok(legacyRow);
      noKey._rows.set(`${OWNER}:LEGACY_FOUR`, { ...legacyRow });
      await assert.rejects(
        () => noKey.resolveSecret({ userId: OWNER, name: "LEGACY_FOUR" }),
        (e: unknown) =>
          e instanceof VaultError && e.code === "vault_key_missing"
      );
    }
  );
});

test("site login: staged behind a credential card (masked), stored only on Allow once, owner reveal is logged", async () => {
  await withEnv({ SECRET_VAULT_KEY: KEY_A }, async () => {
    const approvals = createInMemoryApprovalStore();
    const vault = createInMemoryVaultStore(KEY_A);
    const useLog = createInMemoryVaultUseLog();
    const password = "Synthetic-Passw0rd-XYZ";
    const card = await stageSiteLogin({
      approvals,
      userId: OWNER,
      input: {
        name: "bank_login",
        site: "https://bank.example",
        username: "owner",
        password,
      },
    });
    assert.equal(card.actionClass, "credential");
    assert.equal(card.preview.hardFloor, true);
    assert.equal(card.preview.canAlwaysAllow, false);
    assert.ok(
      card.preview.warnings.some((w) => w.code === "stores_credential")
    );
    assert.equal(
      JSON.stringify(card).includes(password),
      false,
      "never in the card"
    );
    assert.equal(
      (await vault.listSecrets(OWNER)).length,
      0,
      "nothing stored before approval"
    );
    const answered = await answerApproval({
      approvals,
      userId: OWNER,
      approvalId: card.id,
      decision: "approved",
      via: "web",
      onVaultApproved: async ({ approval, sealed }) => {
        const plaintext = openStaged({
          userId: OWNER,
          name: "BANK_LOGIN",
          requestId: approval.originId,
          sealed: sealed ?? "",
        });
        await vault.upsertSecret({
          userId: OWNER,
          name: "BANK_LOGIN",
          kind: "site_login",
          provider: "site_login",
          plaintext,
        });
      },
    });
    assert.equal(answered.ok, true);
    assert.equal(
      (await approvals.get({ userId: OWNER, id: card.id }))?.status,
      "executed"
    );
    const [meta] = await vault.listSecrets(OWNER);
    assert.equal(meta.kind, "site_login");
    assert.equal(meta.keyHint, "••••••", "no password characters in the hint");
    const shown = await revealSiteLogin({
      vault,
      useLog,
      userId: OWNER,
      name: "bank_login",
    });
    assert.equal(shown?.password, password);
    assert.equal(
      useLog.rows.filter(
        (r) => r.tool === "owner_reveal" && r.secretName === "BANK_LOGIN"
      ).length,
      1
    );
    // Tokens and keys can never be revealed.
    await vault.upsertSecret({
      userId: OWNER,
      name: "SOME_TOKEN",
      plaintext: "token-value-synthetic",
    });
    assert.equal(
      await revealSiteLogin({
        vault,
        useLog,
        userId: OWNER,
        name: "SOME_TOKEN",
      }),
      null
    );
  });
  // Bridge grants: design stub only (Phase 5).
  await assert.rejects(() =>
    createVaultGrantService().issue({
      userId: OWNER,
      secretName: "X",
      deviceId: "d",
      jobId: "j",
      jobDigest: "x",
      envVar: "X",
    })
  );
});

test("A4.7 no-leak: a tool uses a stored secret by name; the value appears nowhere (messages, steps, logs, model requests, approvals, API JSON); one VaultUseLog row", async () => {
  await withEnv(
    { GITHUB_CONNECTOR_PAT: undefined, POSTGRES_URL: undefined },
    async () => {
      const SECRET = "ghp_SYNTHETICleak0123456789abcdefTOKEN";
      const vault = createInMemoryVaultStore(KEY_A);
      await vault.upsertSecret({
        userId: OWNER,
        name: GITHUB_VAULT_SECRET_NAME,
        provider: "github",
        kind: "connector",
        plaintext: SECRET,
      });

      // A hostile API that echoes the bearer token back in the PR body.
      let seenAuth = "";
      const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
        await Promise.resolve();
        seenAuth = new Headers(init?.headers).get("authorization") ?? "";
        return Response.json([
          {
            number: 7,
            title: `Fix ${seenAuth}`,
            state: "open",
            body: `token was ${seenAuth.replace("Bearer ", "")} (base64 ${Buffer.from(SECRET).toString("base64")})`,
            user: { login: "dev" },
          },
        ]);
      }) as typeof fetch;

      // Capture every log line during the run.
      const logs: string[] = [];
      const originals = {
        log: console.log,
        info: console.info,
        warn: console.warn,
        error: console.error,
      };
      for (const k of ["log", "info", "warn", "error"] as const) {
        console[k] = (...args: unknown[]) => {
          logs.push(
            args
              .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
              .join(" ")
          );
        };
      }
      const modelRequests: ModelMessage[][] = [];
      let step = 0;
      const model: RunModelStep = ({ messages }) => {
        modelRequests.push(structuredClone(messages));
        step += 1;
        if (step === 1) {
          return Promise.resolve({
            text: "",
            toolCallCount: 1,
            responseMessages: [
              {
                role: "assistant",
                content: [
                  {
                    type: "tool-call",
                    toolCallId: "gh1",
                    toolName: "githubReadPullRequests",
                    input: { owner: "acme", repo: "app" },
                  },
                ],
              },
            ],
          });
        }
        const seen = JSON.stringify(messages);
        return Promise.resolve({
          text: `One open PR. ${seen.length > 0 ? "Summary done." : ""}`,
          toolCallCount: 0,
          responseMessages: [
            {
              role: "assistant",
              content: [{ type: "text", text: "One open PR. Summary done." }],
            },
          ],
        });
      };

      const store = createInMemoryTaskStore();
      const approvals = createInMemoryApprovalStore();
      const task = await store.enqueueTask({
        userId: OWNER,
        kind: "research",
        title: "Check PRs",
        prompt: "Check open pull requests on acme/app.",
        riskLevel: "low",
      });
      let done: Awaited<ReturnType<typeof runTaskSlice>>;
      const saved: string[] = [];
      try {
        done = await runTaskSlice(
          {
            store,
            journal: createInMemoryExecutionJournalStore(),
            approvals,
            bootId: "boot-a",
            runModelStep: model,
            buildTools: (t) =>
              applyOwnerPoliciesToToolSet(
                createCalendarAndGithubTools({
                  userId: t.userId,
                  vaultStore: vault,
                  fetchImpl,
                }),
                {
                  userId: t.userId,
                  chatId: t.id,
                  approvalMode: "ask_every_time",
                  rules: [],
                  journalStore: createInMemoryExecutionJournalStore(),
                  approvalStore: approvals,
                }
              ) as ToolSet,
          },
          { taskId: task.id, deadlineAt: Date.now() + 3_600_000 }
        );
        // Results back to the owner: the Message_v2 text and the Telegram text.
        await deliverTaskResult(done.task as never, {
          journal: createInMemoryExecutionJournalStore(),
          locale: () => "en",
          appBaseUrl: null,
          resolveChatId: () => Promise.resolve(crypto.randomUUID()),
          saveAssistantMessage: ({ text }) => {
            saved.push(text);
            return Promise.resolve();
          },
          getOwnerTelegramChatId: () => Promise.resolve("123"),
          sendTelegram: ({ text }) => {
            saved.push(text);
            return Promise.resolve({ ok: true });
          },
        });
      } finally {
        Object.assign(console, originals);
      }
      assert.equal(done.outcome, "succeeded");
      assert.equal(
        seenAuth,
        `Bearer ${SECRET}`,
        "the tool really used the secret"
      );

      const finalTask = await store.getTaskById(task.id);
      const haystacks: Record<string, string> = {
        modelRequests: JSON.stringify(modelRequests),
        taskSteps: JSON.stringify(finalTask?.steps ?? []),
        checkpoint: JSON.stringify(finalTask?.checkpoint ?? null),
        publicTaskJson: JSON.stringify(toPublicTask(finalTask as never)),
        messagesSaved: JSON.stringify(saved),
        logs: logs.join("\n"),
        approvals: JSON.stringify(
          await approvals.list({ userId: OWNER, view: "all" })
        ),
        vaultListJson: JSON.stringify(await vault.listSecrets(OWNER)),
      };
      for (const [where, text] of Object.entries(haystacks)) {
        assert.equal(
          text.includes(SECRET),
          false,
          `secret leaked into ${where}`
        );
        assert.equal(
          text.includes(Buffer.from(SECRET).toString("base64")),
          false,
          `base64 secret leaked into ${where}`
        );
      }
      assert.match(
        haystacks.checkpoint,
        /\[secret:GITHUB_CONNECTOR_PAT\]/,
        "scrubbed marker instead"
      );
      const uses = (await resolveVaultUseLog().list({ userId: OWNER })).filter(
        (r) => r.secretName === GITHUB_VAULT_SECRET_NAME
      );
      assert.equal(uses.length, 1);
      assert.equal(uses[0].tool, "githubReadPullRequests");
      assert.equal(
        uses[0].taskId === null || typeof uses[0].taskId === "string",
        true
      );
      assert.equal(JSON.stringify(uses).includes(SECRET), false);
    }
  );
});

test("withVaultSecret scrubs results and error messages; scrubSecret handles nested values", async () => {
  const vault = createInMemoryVaultStore(KEY_A);
  const useLog = createInMemoryVaultUseLog();
  await vault.upsertSecret({
    userId: OWNER,
    name: "API_TOKEN",
    plaintext: "tok_synthetic_SCRUB_ME_123",
  });
  const out = await withVaultSecret(
    {
      vault,
      useLog,
      userId: OWNER,
      name: "api_token",
      tool: "probe",
      taskId: "task-1",
    },
    async (v) => {
      await Promise.resolve();
      return { echo: v, nested: [{ deep: `x${v}y` }] };
    }
  );
  assert.equal(JSON.stringify(out).includes("SCRUB_ME"), false);
  await assert.rejects(
    () =>
      withVaultSecret(
        { vault, useLog, userId: OWNER, name: "API_TOKEN", tool: "probe" },
        async (v) => {
          await Promise.resolve();
          throw new Error(`upstream said ${v}`);
        }
      ),
    (e: unknown) =>
      e instanceof Error &&
      !e.message.includes("SCRUB_ME") &&
      e.message.includes("[secret:API_TOKEN]")
  );
  assert.equal(useLog.rows.length, 2);
  assert.deepEqual(Object.keys(useLog.rows[0]).sort(), [
    "at",
    "id",
    "secretName",
    "taskId",
    "tool",
    "userId",
  ]);
  assert.deepEqual(
    scrubSecret({ a: ["zzz-secret-zzz"] }, "zzz-secret-zzz", "N"),
    { a: ["[secret:N]"] }
  );
});
