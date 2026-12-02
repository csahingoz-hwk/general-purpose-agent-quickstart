#!/usr/bin/env node
// Mac mini bridge daemon (Phase 5, minimal inbound HTTPS version).
//
// Listens on 127.0.0.1 only. The orchestrator exposes it through Tailscale
// Funnel or cloudflared. Every route except `GET /` requires an HMAC-signed
// request (see lib/mac-bridge/core.mjs). It runs the owner's local CLIs
// (`claude`, `codex`, `agy`) as PLAIN MODELS: no tools, read-only / plan mode,
// a fresh empty scratch directory, an argument array (never a shell), a
// stripped environment and a hard timeout that kills the process group.
//
// Zero runtime dependencies: node: built-ins + the shared core module.

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BRIDGE_DEFAULT_TIMEOUT_SEC,
  BRIDGE_MAX_BODY_BYTES,
  BRIDGE_MAX_PROMPT_CHARS,
  BRIDGE_MAX_QUEUE,
  BRIDGE_MAX_SYSTEM_CHARS,
  BRIDGE_MAX_TIMEOUT_SEC,
  isAllowedBridgeModel,
  isBridgeEngine,
  MIN_FREE_RAM_MB,
  NonceCache,
  parseVmStatFreeMb,
  redactBridgeLog,
  sameOwnerEmail,
  verifyBridgeRequest,
} from "../lib/mac-bridge/core.mjs";

export const BRIDGE_VERSION = "gpa-bridge/0.5.0";
const ENGINE_VERSION_TTL_MS = 10 * 60_000;
const MAX_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const KILL_GRACE_MS = 3000;

/**
 * Flags that must never reach a CLI: they skip permission checks, widen the
 * sandbox, trust hooks, or (for claude) switch `-p` off the subscription login.
 */
export const FORBIDDEN_ENGINE_FLAGS = Object.freeze([
  "--dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "--dangerously-bypass-hook-trust",
  "--allow-dangerously-skip-permissions",
  "--bare",
  "bypassPermissions",
  "acceptEdits",
  "accept-edits",
  "auto",
  "--approve-for-me",
  "danger-full-access",
  "workspace-write",
  "--trust",
  "--full-auto",
  "--yolo",
]);

/**
 * Argument ARRAY for one plain-model run. The prompt travels on stdin for
 * `claude` and `codex`; `agy` takes it as the final `--print` value.
 * @param {{ engine: "claude" | "codex" | "agy"; model: string; prompt: string; system?: string; scratchDir: string }} job
 * @returns {{ args: string[]; stdin: string | null; lastMessageFile: string | null }}
 */
export function buildEngineArgs(job) {
  if (!isAllowedBridgeModel(job.engine, job.model)) {
    throw new Error("model_not_allowed");
  }
  const system = (job.system ?? "").trim();
  /** @type {string[]} */
  let args;
  /** @type {string | null} */
  let stdin = null;
  /** @type {string | null} */
  let lastMessageFile = null;
  if (job.engine === "claude") {
    // Plain model: no built-in tools, plan mode, no MCP servers, no user or
    // plugin settings (hooks/skills stay off), nothing persisted. Never --bare
    // (it would drop the subscription login for -p).
    args = [
      "-p",
      "--model",
      job.model,
      "--output-format",
      "json",
      "--tools",
      "",
      "--permission-mode",
      "plan",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    if (system) {
      args.push("--system-prompt", system);
    }
    stdin = job.prompt;
  } else if (job.engine === "codex") {
    lastMessageFile = path.join(job.scratchDir, "last-message.txt");
    args = [
      "exec",
      "--json",
      "-m",
      job.model,
      "-s",
      "read-only",
      "-C",
      job.scratchDir,
      "--skip-git-repo-check",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--color",
      "never",
      "-o",
      lastMessageFile,
      "-",
    ];
    stdin = system ? `${system}\n\n---\n\n${job.prompt}` : job.prompt;
  } else {
    const combined = system ? `${system}\n\n---\n\n${job.prompt}` : job.prompt;
    // A leading "-" must never be parsed as a flag.
    const safePrompt = combined.startsWith("-") ? ` ${combined}` : combined;
    args = [
      "--model",
      job.model,
      "--mode",
      "plan",
      "--sandbox",
      "--output-format",
      "json",
      "--disable-slash-commands",
      "--print",
      safePrompt,
    ];
  }
  // Flags only: the prompt (agy's last argument) may legitimately contain
  // words such as "auto".
  const flagArgs = job.engine === "agy" ? args.slice(0, -1) : args;
  for (const arg of flagArgs) {
    if (FORBIDDEN_ENGINE_FLAGS.includes(arg)) {
      throw new Error("forbidden_flag");
    }
  }
  return { args, stdin, lastMessageFile };
}

/** @param {string} raw */
function lastJsonObject(raw) {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    /* maybe JSONL */
  }
  const lines = trimmed.split("\n").reverse();
  for (const line of lines) {
    try {
      return JSON.parse(line);
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/**
 * Extracts the assistant text from one engine's stdout.
 * @param {"claude" | "codex" | "agy"} engine
 * @param {string} stdout
 * @param {string | null} lastMessage
 * @returns {{ text: string; engineError: boolean }}
 */
export function parseEngineOutput(engine, stdout, lastMessage) {
  if (engine === "codex") {
    if (lastMessage?.trim()) {
      return { text: lastMessage.trim(), engineError: false };
    }
    let text = "";
    for (const line of stdout.split("\n")) {
      try {
        const evt = JSON.parse(line);
        const item = evt?.item ?? evt?.msg ?? evt;
        if (
          (item?.type === "agent_message" ||
            item?.item_type === "assistant_message") &&
          typeof (item.text ?? item.message) === "string"
        ) {
          text = item.text ?? item.message;
        }
      } catch {
        /* non-JSON progress line */
      }
    }
    return { text: text.trim(), engineError: false };
  }
  const obj = lastJsonObject(stdout);
  if (obj && typeof obj === "object") {
    const engineError = obj.is_error === true || obj.subtype === "error";
    for (const key of ["result", "text", "response", "output", "content"]) {
      if (typeof obj[key] === "string") {
        return { text: engineError ? "" : obj[key].trim(), engineError };
      }
    }
    return { text: "", engineError };
  }
  // Text output fallback (agy prints plain text when JSON is unsupported).
  return { text: stdout.trim(), engineError: false };
}

/** Free + reclaimable RAM (MB): vm_stat on macOS, os.freemem elsewhere. */
export function readFreeMemMb() {
  return new Promise((resolve) => {
    if (process.platform !== "darwin") {
      resolve(Math.round(os.freemem() / (1024 * 1024)));
      return;
    }
    execFile("/usr/bin/vm_stat", [], { timeout: 3000 }, (err, stdout) => {
      resolve(
        err
          ? Math.round(os.freemem() / (1024 * 1024))
          : parseVmStatFreeMb(String(stdout))
      );
    });
  });
}

/**
 * `<bin> --version` with stdin closed (agy waits on an open stdin) and a
 * 20 s cap (agy can take several seconds on a cold start).
 * @param {string} bin
 * @param {Record<string, string>} env
 * @returns {Promise<{ installed: boolean; version: string | null }>}
 */
function probeVersion(bin, env) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (
      /** @type {{ installed: boolean; version: string | null }} */ v
    ) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(v);
      }
    };
    let child;
    try {
      child = spawn(bin, ["--version"], {
        cwd: os.tmpdir(),
        env,
        shell: false,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      finish({ installed: false, version: null });
      return;
    }
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ installed: false, version: null });
    }, 20_000);
    child.stdout?.on("data", (d) => {
      out += d.toString("utf8");
    });
    child.on("error", () => finish({ installed: false, version: null }));
    child.on("close", (code) =>
      finish(
        code === 0
          ? {
              installed: true,
              version: redactBridgeLog(out.trim().split("\n")[0] ?? "")
                .slice(0, 80)
                .trim(),
            }
          : { installed: false, version: null }
      )
    );
  });
}

/** Minimal env for CLIs: no inherited secrets. */
/** @param {Record<string, string | undefined>} [source] */
export function strippedEnv(source = process.env) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const key of ["HOME", "PATH", "USER", "LANG", "TMPDIR"]) {
    if (typeof source[key] === "string") {
      env[key] = source[key];
    }
  }
  env.LANG ??= "en_US.UTF-8";
  env.NO_COLOR = "1";
  return env;
}

/**
 * Loads the shared secret + owner. Refuses to start when the secret file is
 * missing, too short, or readable by group/others.
 * @param {{ configDir?: string; env?: Record<string, string | undefined> }} [opts]
 */
export function loadBridgeConfig(opts = {}) {
  const env = opts.env ?? process.env;
  const configDir =
    opts.configDir ??
    env.GPA_BRIDGE_CONFIG_DIR ??
    path.join(os.homedir(), ".config", "gpa-bridge");
  const secretPath = path.join(configDir, "secret");
  if (!existsSync(secretPath)) {
    throw new Error(`secret file missing: ${secretPath}`);
  }
  const mode = statSync(secretPath).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `secret file ${secretPath} must be mode 600 (found ${mode.toString(8)})`
    );
  }
  const secret = readFileSync(secretPath, "utf8").trim();
  if (secret.length < 32) {
    throw new Error("secret too short (need >= 32 chars)");
  }
  const ownerPath = path.join(configDir, "owner");
  const ownerEmail = (
    env.GPA_BRIDGE_OWNER_EMAIL ??
    (existsSync(ownerPath) ? readFileSync(ownerPath, "utf8") : "")
  ).trim();
  if (!ownerEmail.includes("@")) {
    throw new Error(
      `owner email missing (${ownerPath} or GPA_BRIDGE_OWNER_EMAIL)`
    );
  }
  const port = Number.parseInt(env.GPA_BRIDGE_PORT ?? "8787", 10);
  return {
    secret,
    ownerEmail,
    port: Number.isInteger(port) && port > 0 && port < 65_536 ? port : 8787,
    scratchRoot:
      env.GPA_BRIDGE_SCRATCH_ROOT ??
      path.join(os.homedir(), "workspaces", ".scratch"),
  };
}

/** @param {unknown} msg */
function log(msg) {
  process.stdout.write(
    `${redactBridgeLog(JSON.stringify({ at: new Date().toISOString(), .../** @type {object} */ (msg) }))}\n`
  );
}

/**
 * @param {{
 *   secret: string;
 *   ownerEmail: string;
 *   scratchRoot: string;
 *   engineBins?: Partial<Record<"claude" | "codex" | "agy", string>>;
 *   freeMemMb?: () => Promise<number>;
 *   now?: () => number;
 *   env?: Record<string, string | undefined>;
 *   logger?: (msg: object) => void;
 *   maxQueue?: number;
 *   timeoutMsPerSec?: number;
 * }} config
 */
export function createBridgeServer(config) {
  const nonces = new NonceCache();
  const startedAt = Date.now();
  const now = config.now ?? Date.now;
  const freeMemMb = config.freeMemMb ?? readFreeMemMb;
  const logger = config.logger ?? log;
  const maxQueue = config.maxQueue ?? BRIDGE_MAX_QUEUE;
  // Tests shrink the clock; production is always 1000 ms per second.
  const msPerSec = config.timeoutMsPerSec ?? 1000;
  const childEnv = strippedEnv(config.env ?? process.env);
  const bins = {
    claude: config.engineBins?.claude ?? "claude",
    codex: config.engineBins?.codex ?? "codex",
    agy: config.engineBins?.agy ?? "agy",
  };
  /** @type {{ at: number; engines: Record<string, unknown> } | null} */
  let engineCache = null;
  let running = 0;
  /** @type {Array<() => void>} */
  const queue = [];

  async function engines() {
    if (engineCache && now() - engineCache.at < ENGINE_VERSION_TTL_MS) {
      return engineCache.engines;
    }
    const [claude, codex, agy] = await Promise.all([
      probeVersion(bins.claude, childEnv),
      probeVersion(bins.codex, childEnv),
      probeVersion(bins.agy, childEnv),
    ]);
    engineCache = { at: now(), engines: { claude, codex, agy } };
    return engineCache.engines;
  }

  // Warm the engine probe so the first /health is fast.
  engines().catch(() => null);

  function acquireSlot() {
    if (running === 0) {
      running = 1;
      return Promise.resolve(true);
    }
    if (queue.length >= maxQueue) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      queue.push(() => resolve(true));
    });
  }
  function releaseSlot() {
    const nextJob = queue.shift();
    if (nextJob) {
      nextJob();
    } else {
      running = 0;
    }
  }

  /**
   * @param {{ engine: "claude" | "codex" | "agy"; model: string; prompt: string; system?: string; timeoutSec: number }} job
   */
  async function runJob(job) {
    const jobId = randomUUID();
    const scratchDir = path.join(config.scratchRoot, jobId);
    const started = now();
    await mkdir(scratchDir, { recursive: true, mode: 0o700 });
    try {
      const { args, stdin, lastMessageFile } = buildEngineArgs({
        ...job,
        scratchDir,
      });
      const outcome = await new Promise((resolve) => {
        /** @type {import("node:child_process").ChildProcess} */
        let child;
        try {
          child = spawn(bins[job.engine], args, {
            cwd: scratchDir,
            env: childEnv,
            detached: true,
            shell: false,
            stdio: ["pipe", "pipe", "pipe"],
          });
        } catch {
          resolve({
            exitCode: -1,
            stdout: "",
            stderr: "",
            timedOut: false,
            spawnError: true,
          });
          return;
        }
        let stdout = "";
        let stderr = "";
        let timedOut = false;
        let settled = false;
        child.stdout?.on("data", (d) => {
          if (stdout.length < MAX_STDOUT_BYTES) {
            stdout += d.toString("utf8");
          }
        });
        child.stderr?.on("data", (d) => {
          if (stderr.length < MAX_STDERR_BYTES) {
            stderr += d.toString("utf8");
          }
        });
        const killGroup = (signal) => {
          try {
            if (child.pid) {
              process.kill(-child.pid, signal);
            }
          } catch {
            /* already gone */
          }
        };
        const timer = setTimeout(() => {
          timedOut = true;
          killGroup("SIGTERM");
          setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS).unref();
        }, job.timeoutSec * msPerSec);
        const finish = (exitCode, spawnError = false) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve({ exitCode, stdout, stderr, timedOut, spawnError });
        };
        child.on("error", () => finish(-1, true));
        child.on("close", (code) => finish(code ?? -1));
        child.stdin?.on("error", () => {
          /* engine closed stdin early */
        });
        if (stdin !== null) {
          child.stdin?.end(stdin);
        } else {
          child.stdin?.end();
        }
      });
      const durationMs = now() - started;
      const base = {
        engine: job.engine,
        model: job.model,
        durationMs,
        exitCode: outcome.exitCode,
      };
      if (outcome.spawnError) {
        return { ok: false, error: "engine_not_installed", ...base };
      }
      if (outcome.timedOut) {
        return { ok: false, error: "timeout", ...base };
      }
      const lastMessage = lastMessageFile
        ? await readFile(lastMessageFile, "utf8").catch(() => null)
        : null;
      const { text, engineError } = parseEngineOutput(
        job.engine,
        outcome.stdout,
        lastMessage
      );
      if (!text) {
        logger({
          event: "run_empty",
          jobId,
          engine: job.engine,
          model: job.model,
          exitCode: outcome.exitCode,
          engineError,
          stderrPreview: redactBridgeLog(outcome.stderr).slice(0, 200),
        });
        return {
          ok: false,
          error:
            outcome.exitCode === 0 && !engineError
              ? "empty_output"
              : "engine_failed",
          ...base,
        };
      }
      return { ok: true, text: redactBridgeLog(text), ...base };
    } finally {
      await rm(scratchDir, { recursive: true, force: true }).catch(() => null);
    }
  }

  /** @param {import("node:http").IncomingMessage} req */
  function readBody(req) {
    return new Promise((resolve) => {
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      let tooLarge = false;
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > BRIDGE_MAX_BODY_BYTES) {
          tooLarge = true;
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve({ tooLarge, body: Buffer.concat(chunks) }));
      req.on("error", () => resolve({ tooLarge: true, body: Buffer.alloc(0) }));
    });
  }

  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(body));
    };
    const method = (req.method ?? "GET").toUpperCase();
    const rawPath = req.url ?? "/";
    const pathname = rawPath.split("?")[0] ?? "/";
    try {
      if (method === "GET" && pathname === "/") {
        send(200, { ok: true });
        return;
      }
      const { tooLarge, body } = await readBody(req);
      if (tooLarge) {
        send(413, { ok: false, error: "too_large" });
        return;
      }
      const verdict = verifyBridgeRequest({
        secret: config.secret,
        method,
        path: rawPath,
        body,
        headers: req.headers,
        nonces,
        nowMs: now(),
      });
      if (!verdict.ok) {
        logger({
          event: "auth_rejected",
          path: pathname,
          reason: verdict.reason,
        });
        send(401, { ok: false });
        return;
      }
      /** @type {any} */
      let payload = {};
      if (body.length > 0) {
        try {
          payload = JSON.parse(body.toString("utf8"));
        } catch {
          send(400, { ok: false, error: "bad_json" });
          return;
        }
      }
      if (
        method === "POST" &&
        !sameOwnerEmail(payload?.ownerEmail, config.ownerEmail)
      ) {
        logger({ event: "auth_rejected", path: pathname, reason: "owner" });
        send(401, { ok: false });
        return;
      }
      if (method === "GET" && pathname === "/health") {
        send(200, {
          ok: true,
          version: BRIDGE_VERSION,
          hostname: os.hostname().slice(0, 64),
          uptimeSec: Math.round((now() - startedAt) / 1000),
          freeMemMb: await freeMemMb(),
          running,
          queued: queue.length,
          engines: await engines(),
        });
        return;
      }
      if (method === "POST" && pathname === "/run") {
        const engine = payload?.engine;
        const model = payload?.model;
        const prompt = payload?.prompt;
        const system = payload?.system;
        const timeoutSec =
          payload?.timeoutSec === undefined
            ? BRIDGE_DEFAULT_TIMEOUT_SEC
            : Number(payload.timeoutSec);
        if (!isBridgeEngine(engine) || !isAllowedBridgeModel(engine, model)) {
          send(400, { ok: false, error: "model_not_allowed" });
          return;
        }
        if (
          typeof prompt !== "string" ||
          !prompt.trim() ||
          prompt.length > BRIDGE_MAX_PROMPT_CHARS
        ) {
          send(400, { ok: false, error: "bad_prompt" });
          return;
        }
        if (
          system !== undefined &&
          (typeof system !== "string" ||
            system.length > BRIDGE_MAX_SYSTEM_CHARS)
        ) {
          send(400, { ok: false, error: "bad_system" });
          return;
        }
        if (
          !Number.isFinite(timeoutSec) ||
          timeoutSec < 5 ||
          timeoutSec > BRIDGE_MAX_TIMEOUT_SEC
        ) {
          send(400, { ok: false, error: "bad_timeout" });
          return;
        }
        if ((await freeMemMb()) < MIN_FREE_RAM_MB) {
          send(503, { ok: false, error: "low_memory" });
          return;
        }
        const admitted = await acquireSlot();
        if (!admitted) {
          send(429, { ok: false, error: "busy" });
          return;
        }
        try {
          // Re-check after waiting in the queue.
          if ((await freeMemMb()) < MIN_FREE_RAM_MB) {
            send(503, { ok: false, error: "low_memory" });
            return;
          }
          const result = await runJob({
            engine,
            model,
            prompt,
            system: typeof system === "string" ? system : undefined,
            timeoutSec: Math.round(timeoutSec),
          });
          logger({
            event: "run",
            engine,
            model,
            promptChars: prompt.length,
            ok: result.ok,
            error: result.ok ? undefined : result.error,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
          });
          send(200, result);
        } finally {
          releaseSlot();
        }
        return;
      }
      send(404, { ok: false, error: "not_found" });
    } catch (error) {
      logger({
        event: "error",
        path: pathname,
        name: error instanceof Error ? error.name : "unknown",
      });
      if (!res.headersSent) {
        send(500, { ok: false, error: "internal" });
      }
    }
  });
  return {
    server,
    state: () => ({ running, queued: queue.length }),
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  let config;
  try {
    config = loadBridgeConfig();
  } catch (error) {
    process.stderr.write(
      `[gpa-bridge] refusing to start: ${error instanceof Error ? error.message : "config error"}\n`
    );
    process.exit(78); // EX_CONFIG: launchd keeps retrying with back-off.
  }
  await mkdir(config.scratchRoot, { recursive: true, mode: 0o700 });
  const { server } = createBridgeServer({
    secret: config.secret,
    ownerEmail: config.ownerEmail,
    scratchRoot: config.scratchRoot,
    engineBins: {
      claude: process.env.GPA_BRIDGE_CLAUDE_BIN,
      codex: process.env.GPA_BRIDGE_CODEX_BIN,
      agy: process.env.GPA_BRIDGE_AGY_BIN,
    },
  });
  server.listen(config.port, "127.0.0.1", () => {
    log({
      event: "listening",
      host: "127.0.0.1",
      port: config.port,
      version: BRIDGE_VERSION,
    });
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
