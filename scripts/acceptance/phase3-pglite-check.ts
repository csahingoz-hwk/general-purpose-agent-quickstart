// biome-ignore-all lint/suspicious/noMisplacedAssertion: standalone check script, not a test file
/**
 * Phase 3: run every migration (0000 → 0010) against a THROWAWAY in-memory
 * Postgres (PGlite over a local socket — same setup as
 * phase2-pglite-check.ts; no project database is touched), then prove:
 * - "Chat"."modelId" / "effort" / "botSlug" exist and round-trip through
 *   the Drizzle schema (two chats keep different models and efforts);
 * - 0010 is idempotent and its guarded branches work once the run-time
 *   tables exist (BotProfile default → 'auto', retired names rewritten,
 *   ChatBotBinding copied onto the chat, ModelUsage.reservedUsd default 0).
 *
 *   node /tmp/pglite-check/server.mjs &   # see phase2-pglite-check.ts
 *   pnpm exec tsx scripts/acceptance/phase3-pglite-check.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const R = process.cwd();
const { drizzle } = await import(
  `${R}/node_modules/drizzle-orm/postgres-js/index.js`
);
const { migrate } = await import(
  `${R}/node_modules/drizzle-orm/postgres-js/migrator.js`
);
const { eq } = await import(`${R}/node_modules/drizzle-orm/index.js`);
const postgres = (await import(`${R}/node_modules/postgres/src/index.js`))
  .default;
process.env.POSTGRES_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { chat, user } = await import(`${R}/lib/db/schema.ts`);
const { ensureParitySchema } = await import(
  `${R}/lib/db/ensure-parity-schema.ts`
);

const sql = postgres(process.env.POSTGRES_URL, { max: 1, prepare: false });
const db = drizzle(sql);
await migrate(db, { migrationsFolder: `${R}/lib/db/migrations` });
console.log("migrations 0000-0010 ok on a fresh database");

const userId = randomUUID();
await db.insert(user).values({ id: userId, email: "owner@example.test" });
const chatA = randomUUID();
const chatB = randomUUID();
await db.insert(chat).values([
  {
    id: chatA,
    createdAt: new Date(),
    title: "A",
    userId,
    modelId: "gemini-4-neon",
    effort: "high",
  },
  {
    id: chatB,
    createdAt: new Date(),
    title: "B",
    userId,
    modelId: "gemini-4-hydrogen",
    effort: "low",
  },
]);
await db
  .update(chat)
  .set({ effort: "xhigh", botSlug: "finance-controller" })
  .where(eq(chat.id, chatA));
const [a] = await db.select().from(chat).where(eq(chat.id, chatA));
const [b] = await db.select().from(chat).where(eq(chat.id, chatB));
assert.equal(a.modelId, "gemini-4-neon");
assert.equal(a.effort, "xhigh");
assert.equal(a.botSlug, "finance-controller");
assert.equal(b.modelId, "gemini-4-hydrogen");
assert.equal(b.effort, "low");
console.log("Chat.modelId/effort/botSlug round-trip ok (two chats differ)");

// Run-time tables, then re-apply 0010 by hand: idempotent + guarded branches.
await ensureParitySchema(sql);
const legacyBot = randomUUID();
await sql`INSERT INTO "BotProfile" ("id","userId","slug","name","soul","defaultModel") VALUES (${legacyBot}, ${userId}, 'old-bot', 'Old', 'x', 'gpt-6-luna')`;
await sql`INSERT INTO "ChatBotBinding" ("chatId","userId","botSlug") VALUES (${chatB}, ${userId}, 'vibecoder')`;
const m10 = readFileSync(
  `${R}/lib/db/migrations/0010_phase3_chat_model.sql`,
  "utf8"
);
for (let pass = 0; pass < 2; pass += 1) {
  for (const stmt of m10.split("--> statement-breakpoint")) {
    await sql.unsafe(stmt);
  }
}
const [bot] =
  await sql`SELECT "defaultModel" FROM "BotProfile" WHERE "id" = ${legacyBot}`;
assert.equal(bot.defaultModel, "auto");
const [def] = await sql`
  SELECT column_default FROM information_schema.columns
  WHERE table_name = 'BotProfile' AND column_name = 'defaultModel'`;
assert.match(String(def.column_default), /'auto'/);
const [bound] = await sql`SELECT "botSlug" FROM "Chat" WHERE "id" = ${chatB}`;
assert.equal(bound.botSlug, "vibecoder");
const [usageDefault] = await sql`
  SELECT column_default FROM information_schema.columns
  WHERE table_name = 'ModelUsage' AND column_name = 'reservedUsd'`;
assert.match(String(usageDefault.column_default), /^0/);
// D8: a usage row can be written without any reservation amount.
await sql`INSERT INTO "ModelUsage" ("id","userId","requestId","model","estimatedUsd") VALUES (${randomUUID()}, ${userId}, ${randomUUID()}, 'gemini-nano-banana-2.1', null)`;
console.log(
  "0010 re-applied twice ok; BotProfile default 'auto', binding copied, reservedUsd default 0"
);
await sql.end();
console.log("phase3 pglite check: PASS");
