import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import test from "node:test";
import {
  acquireChatLock,
  closeChatLockPoolsForTests,
} from "../../lib/db/chat-lock";

/**
 * Regression (Phase 5): during the 1 Dec acceptance pass the local dev log
 * flooded with `TypeError: Cannot read properties of undefined (reading
 * 'replace')` and chat turns failed in 0-2 s. Root cause: `acquireChatLock`
 * used postgres@3.4.5 `pool.reserve()`. When the reserved connection cannot
 * connect, postgres.js calls `true.origin.replace(...)` in `queryError`,
 * throws an uncaughtException, never clears its `initial` flag and reconnects
 * in a tight loop while the reserve promise never settles.
 */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 1;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

test("acquireChatLock rejects cleanly (no 'replace' TypeError, no hang) when the database is unreachable", async () => {
  const port = await closedPort();
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => {
    uncaught.push(error);
  };
  process.on("uncaughtException", onUncaught);
  try {
    const outcome = await Promise.race([
      acquireChatLock(
        "regression-chat",
        `postgres://user:synthetic@127.0.0.1:${port}/db`
      ).then(
        () => "resolved" as const,
        (error: { code?: string }) => `rejected:${error?.code ?? "unknown"}`
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 5000)),
    ]);
    assert.equal(outcome, "rejected:ECONNREFUSED");
    // Give any stray reconnect loop a moment to surface.
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(
      uncaught.filter((e) => String(e).includes("reading 'replace'")).length,
      0
    );
    assert.equal(uncaught.length, 0);
  } finally {
    process.off("uncaughtException", onUncaught);
    await closeChatLockPoolsForTests();
  }
});

test("chat lock never uses postgres.js reserve() (its failed-connect path throws the 'replace' TypeError)", () => {
  const code = readFileSync("lib/db/chat-lock.ts", "utf8")
    .split("\n")
    .filter(
      (line) => !line.trim().startsWith("*") && !line.trim().startsWith("//")
    )
    .join("\n");
  assert.doesNotMatch(code, /\.reserve\(/);
  assert.match(code, /max: 1/);
});
