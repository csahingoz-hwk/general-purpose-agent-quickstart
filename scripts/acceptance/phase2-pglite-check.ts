// biome-ignore-all lint/suspicious/noMisplacedAssertion: standalone check script, not a test file
/**
 * Phase 2: run the migrations and the Postgres task store / routine claim SQL
 * against a THROWAWAY in-memory Postgres (PGlite over a local socket) — no
 * project database is touched.
 *
 * One-time, outside the repo (PGlite is not a project dependency):
 *   mkdir -p /tmp/pglite-check && cd /tmp/pglite-check && npm init -y \
 *     && npm install @electric-sql/pglite @electric-sql/pglite-socket
 *   cat > server.mjs <<'JS'
 *   import { PGlite } from "@electric-sql/pglite";
 *   import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
 *   const db = await PGlite.create();
 *   await new PGLiteSocketServer({ db, port: 54329, host: "127.0.0.1", maxConnections: 10 }).start();
 *   JS
 *   node server.mjs &
 * Then, from the repo root:
 *   pnpm exec tsx scripts/acceptance/phase2-pglite-check.ts
 *
 * Limits: PGlite runs queries one at a time, so "concurrent" claims and
 * leases are interleaved, not truly parallel; row locking is proven by the
 * single-statement compare-and-set, not by this script.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const R = process.cwd();
const { drizzle } = await import(
  `${R}/node_modules/drizzle-orm/postgres-js/index.js`
);
const { migrate } = await import(
  `${R}/node_modules/drizzle-orm/postgres-js/migrator.js`
);
const postgres = (await import(`${R}/node_modules/postgres/src/index.js`))
  .default;
process.env.POSTGRES_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";

const { ensureParitySchema } = await import(
  `${R}/lib/db/ensure-parity-schema.ts`
);
const { createPostgresTaskStore } = await import(`${R}/lib/tasks/runner.ts`);
const { claimDueRoutinesAndEnqueue, recordRoutineOutcome } = await import(
  `${R}/lib/cron/claim.ts`
);
const { createPostgresCheckInStateStore } = await import(
  `${R}/lib/cron/smart-checkin.ts`
);

const sql = postgres(process.env.POSTGRES_URL, { max: 1, prepare: false });
await migrate(drizzle(sql), { migrationsFolder: `${R}/lib/db/migrations` });
await ensureParitySchema(sql);
// Re-run 0009 by hand: must be idempotent.
const m9 = (await import("node:fs")).readFileSync(
  `${R}/lib/db/migrations/0009_phase2_background_task.sql`,
  "utf8"
);
for (const stmt of m9.split("--> statement-breakpoint")) {
  await sql.unsafe(stmt);
}
console.log("migrations ok (0009 re-applied idempotently)");

const userId = randomUUID();
await sql`INSERT INTO "User" ("id", "email") VALUES (${userId}, 'owner@example.test')`;
const store = createPostgresTaskStore();

const t = await store.enqueueTask({
  userId,
  title: "T",
  prompt: "P",
  riskLevel: "low",
  origin: "routine",
  runtime: "cloud",
  modelId: "gemini-4-hydrogen",
});
assert.equal(t.status, "queued");
assert.equal(t.origin, "routine");
assert.equal(t.attempts, 0);
const now = new Date();
const [a, b] = await Promise.all([
  store.acquireLease({ id: t.id, owner: "A", leaseMs: 60_000, now }),
  store.acquireLease({ id: t.id, owner: "B", leaseMs: 60_000, now }),
]);
assert.equal([a, b].filter(Boolean).length, 1, "one lease winner");
const owner = String((a ?? b)?.leaseOwner);
assert.equal((a ?? b)?.attempts, 1);
const saved = await store.saveProgress({
  id: t.id,
  owner,
  checkpoint: { version: 1, messages: [{ role: "user", content: "hi" }] },
  stepMessage: "Model step 1",
  leaseMs: 60_000,
});
assert.ok(saved);
assert.equal(saved?.steps.at(-1)?.message, "Model step 1");
assert.equal(saved?.steps.at(-1)?.step, saved?.steps.length);
assert.equal(
  await store.saveProgress({
    id: t.id,
    owner: "Z",
    checkpoint: {},
    leaseMs: 1,
  }),
  null,
  "non-holder cannot write"
);
assert.equal(
  (await store.listRunnable({ now })).length,
  0,
  "leased task not runnable"
);
const rel = await store.releaseLease({
  id: t.id,
  owner,
  stepMessage: "continue",
  retryAt: new Date(now.getTime() + 30_000),
});
assert.equal(rel?.leaseOwner, "backoff");
assert.equal((await store.listRunnable({ now })).length, 0);
assert.equal(
  (await store.listRunnable({ now: new Date(now.getTime() + 31_000) })).length,
  1
);
const l2 = await store.acquireLease({
  id: t.id,
  owner: "C",
  leaseMs: 60_000,
  now: new Date(now.getTime() + 31_000),
});
assert.equal(l2?.attempts, 2);
const paused = await store.finishLeased({
  id: t.id,
  owner: "C",
  status: "awaiting_approval",
  stepMessage: "approve?",
});
assert.equal(paused?.status, "awaiting_approval");
assert.equal(paused?.finishedAt, null);
const resumed = await store.resumeAfterApproval({
  userId,
  id: t.id,
  checkpoint: { version: 1, messages: [] },
  stepMessage: "approved",
});
assert.equal(resumed?.status, "queued");
const _l3 = await store.acquireLease({ id: t.id, owner: "D", leaseMs: 60_000 });
const fin = await store.finishLeased({
  id: t.id,
  owner: "D",
  status: "succeeded",
  output: "real",
  stepMessage: "done",
});
assert.equal(fin?.status, "succeeded");
assert.ok(fin?.finishedAt);
assert.equal(fin?.leaseOwner, null);
assert.equal(
  (await store.cancelTask({ userId, id: t.id }))?.status,
  "succeeded",
  "terminal stays"
);

const c = await store.enqueueTask({
  userId,
  title: "child",
  prompt: "p",
  parentTaskId: t.id,
});
assert.equal(
  (await store.listChildren({ userId, parentTaskId: t.id })).length,
  1
);
const tr = await store.transitionTask({
  userId,
  id: c.id,
  status: "running",
  stepMessage: "go",
});
assert.ok(tr?.startedAt);
const can = await store.cancelTask({ userId, id: c.id });
assert.equal(can?.status, "cancelled");
assert.equal(can?.steps.at(-1)?.message, "Cancelled by owner");
assert.equal((await store.listTasks({ userId })).length, 2);
console.log("task store ok");

// Claim: due routine -> one task; second claim same minute -> none.
const cronId = randomUUID();
await sql`INSERT INTO "CronJob" ("id","userId","cronExpression","timezone","prompt","enabled","nextRunAt") VALUES (${cronId}, ${userId}, '*/5 * * * *', 'Europe/London', 'Tell me the time in Istanbul and London.', true, ${new Date(Date.now() - 1000).toISOString()})`;
const { getSharedPostgresClient } = await import(`${R}/lib/db/shared-pool.ts`);
const appSql = getSharedPostgresClient(process.env.POSTGRES_URL);
const [c1, c2] = await Promise.all([
  claimDueRoutinesAndEnqueue({ sql: appSql, now: new Date(), maxBatch: 5 }),
  claimDueRoutinesAndEnqueue({ sql: appSql, now: new Date(), maxBatch: 5 }),
]);
assert.equal(
  c1.length + c2.length,
  1,
  "claimed exactly once across concurrent ticks"
);
const [job] = await sql`SELECT * FROM "CronJob" WHERE "id" = ${cronId}`;
assert.equal(String(job.lastRunTaskId), (c1[0] ?? c2[0]).taskId);
assert.ok(new Date(job.nextRunAt).getTime() > Date.now());
const [task] =
  await sql`SELECT * FROM "BackgroundTask" WHERE "id" = ${(c1[0] ?? c2[0]).taskId}`;
assert.equal(task.origin, "routine");
assert.equal(task.status, "queued");
await recordRoutineOutcome({
  sql: appSql,
  checkInStore: createPostgresCheckInStateStore(),
  scheduleId: cronId,
  status: "succeeded",
  output: "Istanbul 10:00, London 07:00",
  error: null,
});
const [job2] =
  await sql`SELECT "lastOutput" FROM "CronJob" WHERE "id" = ${cronId}`;
assert.match(job2.lastOutput, /Istanbul/);
console.log("claim + outcome ok");
await sql.end();
process.exit(0);
