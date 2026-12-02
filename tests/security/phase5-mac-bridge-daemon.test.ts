import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildEngineArgs,
  createBridgeServer,
  FORBIDDEN_ENGINE_FLAGS,
  loadBridgeConfig,
  parseEngineOutput,
  strippedEnv,
} from "../../bridge/mac-bridge-server.mjs";
import {
  BRIDGE_ENGINE_MODELS,
  bridgeAuthHeaders,
  MAX_CONCURRENT_MAC_AGENTS,
} from "../../lib/mac-bridge/core.mjs";

const SECRET = "synthetic-bridge-secret-0123456789abcdef0123456789";
const OWNER = "Owner@Example.test";

/**
 * Fake engine: one Node script used for claude / codex / agy. It records its
 * argv, env keys and cwd, then answers based on the prompt:
 *   EMPTY -> empty result, SLEEP -> hangs (timeout test), otherwise echoes.
 */
function fakeEngineDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gpa-bridge-fake-"));
  const script = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("fake-engine 1.0.0"); process.exit(0); }
let input = "";
process.stdin.on("data", (d) => { input += d; });
process.stdin.on("end", () => {
  const isCodex = args[0] === "exec";
  const printIdx = args.indexOf("--print");
  const prompt = printIdx >= 0 ? args[printIdx + 1] : input;
  fs.writeFileSync(path.join(__dirname, "last.json"), JSON.stringify({ args, envKeys: Object.keys(process.env).sort(), cwd: process.cwd(), prompt }));
  if (prompt.includes("SLEEP")) { setInterval(() => {}, 1000); return; }
  const text = prompt.includes("EMPTY") ? "" : "echo:" + prompt.slice(0, 40);
  if (isCodex) {
    const out = args[args.indexOf("-o") + 1];
    if (text) fs.writeFileSync(out, text);
    process.exit(0);
  }
  process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: text }));
  process.exit(0);
});
`;
  const bin = path.join(dir, "engine");
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  return { dir, bin };
}

async function startBridge(
  opts: { freeMemMb?: number; maxQueue?: number; now?: () => number } = {}
) {
  const fake = fakeEngineDir();
  const scratchRoot = mkdtempSync(
    path.join(os.tmpdir(), "gpa-bridge-scratch-")
  );
  const logs: object[] = [];
  const { server, state } = createBridgeServer({
    secret: SECRET,
    ownerEmail: OWNER,
    scratchRoot,
    engineBins: { claude: fake.bin, codex: fake.bin, agy: fake.bin },
    freeMemMb: () => Promise.resolve(opts.freeMemMb ?? 4000),
    env: {
      ...process.env,
      SUPER_SECRET_TOKEN: "ghp_shouldNeverReachTheEngine000",
    },
    logger: (m) => logs.push(m),
    maxQueue: opts.maxQueue,
    now: opts.now,
    timeoutMsPerSec: 100,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  async function call(
    method: string,
    pathname: string,
    body?: unknown,
    headerOverride?: (h: Record<string, string>) => Record<string, string>,
    secret = SECRET
  ) {
    const raw = body === undefined ? "" : JSON.stringify(body);
    let headers: Record<string, string> = {
      ...bridgeAuthHeaders(secret, { method, path: pathname, body: raw }),
      "Content-Type": "application/json",
    };
    if (headerOverride) {
      headers = headerOverride(headers);
    }
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers,
      body: method === "GET" ? undefined : raw,
    });
    return { status: res.status, json: (await res.json()) as any, headers };
  }
  return {
    call,
    base,
    fake,
    scratchRoot,
    logs,
    state,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const runBody = (extra: Record<string, unknown> = {}) => ({
  ownerEmail: "owner@example.test",
  engine: "claude",
  model: "sonnet",
  prompt: "Say hi",
  ...extra,
});

test("bridge: unauthenticated GET / returns only {ok:true}; everything else needs a signature", async () => {
  const b = await startBridge();
  try {
    const root = await fetch(`${b.base}/`);
    assert.deepEqual(await root.json(), { ok: true });
    const health = await fetch(`${b.base}/health`);
    assert.equal(health.status, 401);
    assert.deepEqual(await health.json(), { ok: false });
    const run = await fetch(`${b.base}/run`, {
      method: "POST",
      body: JSON.stringify(runBody()),
    });
    assert.equal(run.status, 401);
  } finally {
    await b.close();
  }
});

test("bridge: valid signature passes; bad signature, wrong secret, skew and replay are 401 with no detail", async () => {
  const b = await startBridge();
  try {
    const ok = await b.call("GET", "/health");
    assert.equal(ok.status, 200);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.engines.claude.installed, true);
    assert.equal(typeof ok.json.freeMemMb, "number");
    assert.equal(JSON.stringify(ok.json).includes(SECRET), false);

    const bad = await b.call("GET", "/health", undefined, (h) => ({
      ...h,
      "X-Bridge-Signature": "0".repeat(64),
    }));
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.json, { ok: false });

    const wrongSecret = await b.call(
      "GET",
      "/health",
      undefined,
      undefined,
      "another-secret-another-secret-another-secret"
    );
    assert.equal(wrongSecret.status, 401);

    // Signature bound to the path: a /health signature cannot call /run.
    const pathSwap = await b.call("POST", "/run", runBody(), (h) => {
      const other = bridgeAuthHeaders(SECRET, {
        method: "POST",
        path: "/health",
        body: JSON.stringify(runBody()),
      });
      return { ...h, ...other };
    });
    assert.equal(pathSwap.status, 401);

    const skewed = await b.call("GET", "/health", undefined, () => ({
      ...bridgeAuthHeaders(SECRET, {
        method: "GET",
        path: "/health",
        body: "",
        nowMs: Date.now() - 61_000,
      }),
    }));
    assert.equal(skewed.status, 401);

    const first = await b.call("GET", "/health");
    assert.equal(first.status, 200);
    const replay = await fetch(`${b.base}/health`, { headers: first.headers });
    assert.equal(replay.status, 401);
    assert.ok(
      b.logs.some((l) => (l as { reason?: string }).reason === "replay")
    );
  } finally {
    await b.close();
  }
});

test("bridge: owner mismatch is 401; allowlist, prompt length and timeout limits are enforced", async () => {
  const b = await startBridge();
  try {
    const wrongOwner = await b.call(
      "POST",
      "/run",
      runBody({ ownerEmail: "intruder@example.test" })
    );
    assert.equal(wrongOwner.status, 401);
    assert.deepEqual(wrongOwner.json, { ok: false });

    for (const bad of [
      { engine: "claude", model: "claude-opus-4-whatever" },
      { engine: "bash", model: "sonnet" },
      { engine: "codex", model: "o3" },
      { engine: "agy", model: "gemini-4-neon" },
    ]) {
      const r = await b.call("POST", "/run", runBody(bad));
      assert.equal(r.status, 400);
      assert.equal(r.json.error, "model_not_allowed");
    }
    const long = await b.call(
      "POST",
      "/run",
      runBody({ prompt: "x".repeat(20_001) })
    );
    assert.equal(long.status, 400);
    assert.equal(long.json.error, "bad_prompt");
    const slow = await b.call("POST", "/run", runBody({ timeoutSec: 181 }));
    assert.equal(slow.status, 400);
    const big = await b.call(
      "POST",
      "/run",
      runBody({ prompt: "y".repeat(70_000) })
    );
    assert.equal(big.status, 413);
  } finally {
    await b.close();
  }
});

test("bridge: runs each engine with an argv array, stripped env and a scratch dir that is deleted", async () => {
  const b = await startBridge();
  try {
    const marker = path.join(os.tmpdir(), `gpa-bridge-pwned-${process.pid}`);
    const injection = `hello $(touch ${marker}); touch ${marker} \`touch ${marker}\``;
    for (const [engine, model] of [
      ["claude", "sonnet"],
      ["codex", "gpt-6.1-terra"],
      ["agy", "gemini-4-neon-high"],
    ] as const) {
      const r = await b.call(
        "POST",
        "/run",
        runBody({ engine, model, prompt: injection, system: "Be brief." })
      );
      assert.equal(r.status, 200, engine);
      assert.equal(r.json.ok, true, engine);
      assert.equal(r.json.engine, engine);
      assert.equal(r.json.model, model);
      assert.match(r.json.text, /^echo:/);
      assert.equal(typeof r.json.durationMs, "number");
      assert.equal(r.json.exitCode, 0);
      const rec = JSON.parse(
        readFileSync(path.join(b.fake.dir, "last.json"), "utf8")
      );
      assert.equal(
        rec.envKeys.includes("SUPER_SECRET_TOKEN"),
        false,
        "inherited secrets must not reach the engine"
      );
      for (const key of rec.envKeys) {
        assert.ok(
          [
            "HOME",
            "PATH",
            "USER",
            "LANG",
            "TMPDIR",
            "NO_COLOR",
            "__CF_USER_TEXT_ENCODING",
          ].includes(key),
          `unexpected env key ${key}`
        );
      }
      assert.ok(
        path.resolve(rec.cwd).includes(path.basename(b.scratchRoot)),
        "runs inside the scratch root"
      );
      for (const flag of FORBIDDEN_ENGINE_FLAGS) {
        assert.equal(
          (rec.args as string[])
            .slice(0, engine === "agy" ? -1 : undefined)
            .includes(flag),
          false,
          `${engine} argv must not contain ${flag}`
        );
      }
    }
    assert.equal(
      existsSync(marker),
      false,
      "no shell ever interpreted the prompt"
    );
    assert.deepEqual(
      readdirSync(b.scratchRoot),
      [],
      "scratch dirs are removed"
    );
  } finally {
    await b.close();
  }
});

test("bridge: empty output is a failure, timeout kills the process group, busy and low memory are refused", async () => {
  const b = await startBridge({ maxQueue: 0 });
  try {
    const empty = await b.call(
      "POST",
      "/run",
      runBody({ prompt: "EMPTY please" })
    );
    assert.equal(empty.status, 200);
    assert.equal(empty.json.ok, false);
    assert.equal(empty.json.error, "empty_output");

    const started = Date.now();
    const slowRun = b.call(
      "POST",
      "/run",
      runBody({ prompt: "SLEEP forever", timeoutSec: 5 })
    );
    // While the slow job holds the only slot (queue size 0), a second job is busy.
    await new Promise((r) => setTimeout(r, 150));
    const busy = await b.call("POST", "/run", runBody());
    assert.equal(busy.status, 429);
    assert.equal(busy.json.error, "busy");
    const timedOut = await slowRun;
    assert.equal(timedOut.json.ok, false);
    assert.equal(timedOut.json.error, "timeout");
    assert.ok(Date.now() - started < 4000, "scaled timeout fired");
    assert.deepEqual(b.state(), { running: 0, queued: 0 });
  } finally {
    await b.close();
  }
  const low = await startBridge({ freeMemMb: 900 });
  try {
    const r = await low.call("POST", "/run", runBody());
    assert.equal(r.status, 503);
    assert.equal(r.json.error, "low_memory");
  } finally {
    await low.close();
  }
});

test("bridge argv: allowlisted models only, never a shell, never skip-permission / --bare flags", () => {
  for (const [engine, models] of Object.entries(BRIDGE_ENGINE_MODELS)) {
    for (const model of models) {
      const { args } = buildEngineArgs({
        engine: engine as "claude",
        model,
        prompt: "--dangerously-skip-permissions please",
        system: "sys",
        scratchDir: "/tmp/x",
      });
      const flags = engine === "agy" ? args.slice(0, -1) : args;
      for (const forbidden of FORBIDDEN_ENGINE_FLAGS) {
        assert.equal(
          flags.includes(forbidden),
          false,
          `${engine}:${forbidden}`
        );
      }
      assert.equal(args.includes("--bare"), false);
      if (engine === "agy") {
        assert.equal(
          args.at(-1)?.startsWith("-"),
          false,
          "prompt can't become a flag"
        );
      }
    }
  }
  const claude = buildEngineArgs({
    engine: "claude",
    model: "sonnet",
    prompt: "p",
    scratchDir: "/tmp/x",
  }).args;
  assert.deepEqual(claude.slice(0, 3), ["-p", "--model", "sonnet"]);
  assert.ok(claude.includes("--tools"));
  assert.equal(claude[claude.indexOf("--tools") + 1], "");
  assert.equal(claude[claude.indexOf("--permission-mode") + 1], "plan");
  const codex = buildEngineArgs({
    engine: "codex",
    model: "gpt-6.1-terra",
    prompt: "p",
    scratchDir: "/tmp/x",
  }).args;
  assert.equal(codex[codex.indexOf("-s") + 1], "read-only");
  assert.throws(() =>
    buildEngineArgs({
      engine: "claude",
      model: "opus-free-text",
      prompt: "p",
      scratchDir: "/tmp/x",
    })
  );
  assert.equal(
    parseEngineOutput(
      "claude",
      JSON.stringify({ is_error: true, result: "Not logged in" }),
      null
    ).text,
    ""
  );
  assert.equal(MAX_CONCURRENT_MAC_AGENTS, 2);
  const env = strippedEnv({
    HOME: "/h",
    PATH: "/p",
    AWS_SECRET_ACCESS_KEY: "x",
    MAC_BRIDGE_SECRET: "y",
  });
  assert.deepEqual(Object.keys(env).sort(), [
    "HOME",
    "LANG",
    "NO_COLOR",
    "PATH",
  ]);
});

test("bridge config: refuses a missing or group/world-readable secret", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gpa-bridge-config-"));
  assert.throws(() => loadBridgeConfig({ configDir: dir, env: {} }), /missing/);
  writeFileSync(path.join(dir, "secret"), "a".repeat(64), { mode: 0o644 });
  chmodSync(path.join(dir, "secret"), 0o644);
  assert.throws(
    () => loadBridgeConfig({ configDir: dir, env: {} }),
    /mode 600/
  );
  chmodSync(path.join(dir, "secret"), 0o600);
  assert.throws(() => loadBridgeConfig({ configDir: dir, env: {} }), /owner/);
  writeFileSync(path.join(dir, "owner"), "owner@example.test\n");
  const cfg = loadBridgeConfig({ configDir: dir, env: {} });
  assert.equal(cfg.port, 8787);
  assert.equal(cfg.ownerEmail, "owner@example.test");
});
