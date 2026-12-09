import { spawn } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const route = "/studio/run";
const jobs = new Map([
  [
    "html",
    {
      input: "input.html",
      flag: "--html",
      limit: 2_000_000,
      files: ["390x844.png", "1440x900.png"],
    },
  ],
  [
    "blender-scene",
    {
      input: "scene.json",
      flag: "--scene",
      limit: 64 * 1024,
      files: ["scene.blend", "preview.png"],
    },
  ],
  [
    "blender-animation",
    {
      input: "scene.json",
      flag: "--scene",
      limit: 64 * 1024,
      files: ["scene.blend", "preview.png", "motion.mp4"],
    },
  ],
]);
const maxEvidenceBytes = 12 * 1024 * 1024;
// JSON can escape each ASCII control byte into six bytes on the wire.
const maxRequestBytes = 6 * jobs.get("html").limit + 1024;
const maxClockSkewMs = 60_000;
const bodyTimeoutMs = 10_000;
const runTimeoutMs = 125_000;
const maxConnections = 8;
const maxRecentSignatures = 4096;
const launcher = fileURLToPath(new URL("./run_isolated.py", import.meta.url));
const secret = process.env.STUDIO_WORKER_SECRET;
const host = process.env.STUDIO_WORKER_HOST || "127.0.0.1";
const port = Number(process.env.STUDIO_WORKER_PORT || "8788");

if (
  !secret ||
  secret.length < 32 ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65_535
) {
  throw new Error(
    "Set STUDIO_WORKER_SECRET to at least 32 characters and use a valid STUDIO_WORKER_PORT"
  );
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function respond(response, status, body) {
  if (response.destroyed) {
    return;
  }
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "close",
  });
  response.end(JSON.stringify(body));
}

function readBody(request) {
  if (Number(request.headers["content-length"]) > maxRequestBytes) {
    throw new RequestError(413, "Request is too large");
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(
      () => fail(new RequestError(408, "Body timed out")),
      bodyTimeoutMs
    );
    function cleanup() {
      clearTimeout(timer);
      request.off("data", collect);
      request.off("end", finish);
      request.off("close", disconnect);
    }
    function disconnect() {
      fail(new RequestError(400, "Incomplete Studio request"));
    }
    function fail(error) {
      cleanup();
      request.resume();
      reject(error);
    }
    function collect(chunk) {
      size += chunk.length;
      if (size > maxRequestBytes) {
        fail(new RequestError(413, "Request is too large"));
        return;
      }
      chunks.push(chunk);
    }
    function finish() {
      cleanup();
      resolve(Buffer.concat(chunks, size));
    }
    request.on("data", collect);
    request.once("end", finish);
    request.once("error", fail);
    request.once("close", disconnect);
  });
}

function signatureHeaders(request) {
  const timestamp = request.headers["x-sandbox-timestamp"];
  const signature = request.headers["x-sandbox-signature"];
  if (
    typeof timestamp !== "string" ||
    !/^\d{13}$/.test(timestamp) ||
    Math.abs(Date.now() - Number(timestamp)) > maxClockSkewMs ||
    typeof signature !== "string" ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    throw new RequestError(401, "Invalid Studio signature");
  }
  return { timestamp, signature };
}

function authenticate(body, timestamp, signature) {
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.POST.${route}.`)
    .update(body)
    .digest();
  if (
    Math.abs(Date.now() - Number(timestamp)) > maxClockSkewMs ||
    !timingSafeEqual(expected, Buffer.from(signature, "hex"))
  ) {
    throw new RequestError(401, "Invalid Studio signature");
  }
}

function parseJob(body) {
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new RequestError(400, "Expected a UTF-8 JSON job");
  }
  const job = jobs.get(data?.kind);
  if (!job || typeof data.source !== "string" || data.source.length === 0) {
    throw new RequestError(
      400,
      "Expected a supported Studio job kind and source text"
    );
  }
  if (Buffer.byteLength(data.source) > job.limit) {
    throw new RequestError(413, "Studio source is too large");
  }
  return { job, kind: data.kind, source: data.source };
}

function runGate(args, scratch, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/python3", [launcher, ...args], {
      cwd: scratch,
      detached: true,
      stdio: "ignore",
      env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", TMPDIR: scratch },
    });
    let timedOut = false;
    function stop() {
      try {
        // The isolated launcher and its namespace wrapper share this process group.
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") {
          console.error("Could not stop Studio launcher", error.code);
        }
      }
    }
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, runTimeoutMs);
    signal.addEventListener("abort", stop, { once: true });
    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
    child.once("error", (error) => {
      cleanup();
      reject(error);
    });
    child.once("close", (code) => {
      cleanup();
      if (signal.aborted) {
        reject(signal.reason);
      } else if (timedOut) {
        reject(new RequestError(504, "Studio execution timed out"));
      } else if (code === 0 || code === 1) {
        resolve(code);
      } else {
        reject(new RequestError(502, "Studio execution failed"));
      }
    });
  });
}

async function collectEvidence(path, job, exitCode) {
  const names =
    exitCode === 0 ? ["report.json", ...job.files] : ["report.json"];
  let size = 0;
  for (const name of names) {
    const entry = await lstat(join(path, name));
    size += entry.size;
    if (!entry.isFile() || entry.size === 0 || size > maxEvidenceBytes) {
      throw new RequestError(502, "Invalid Studio evidence");
    }
  }
  const report = JSON.parse(await readFile(join(path, "report.json"), "utf8"));
  if (
    !report ||
    typeof report !== "object" ||
    Array.isArray(report) ||
    report.passed !== (exitCode === 0)
  ) {
    throw new RequestError(502, "Invalid Studio report");
  }
  const files = [];
  for (const filename of names.slice(1)) {
    const base64 = await readFile(join(path, filename), "base64");
    files.push({ filename, base64 });
  }
  return {
    status: exitCode === 0 ? "verified" : "failed_checks",
    report,
    files,
  };
}

async function runJob({ job, kind, source }, signal) {
  signal.throwIfAborted();
  const scratch = await mkdtemp(join(tmpdir(), "studio-worker-"));
  try {
    const sourcePath = join(scratch, job.input);
    const evidencePath = join(scratch, "evidence");
    await writeFile(sourcePath, source, { mode: 0o600, flag: "wx" });
    const args = [kind, evidencePath, job.flag, sourcePath];
    if (kind === "html" && process.env.STUDIO_PYTHON_PACKAGES) {
      args.push(
        "--python-packages",
        resolve(process.env.STUDIO_PYTHON_PACKAGES)
      );
    }
    if (kind === "html" && process.env.STUDIO_CHROMIUM_DIR) {
      args.push("--chromium-dir", resolve(process.env.STUDIO_CHROMIUM_DIR));
    }
    const exitCode = await runGate(args, scratch, signal);
    signal.throwIfAborted();
    return await collectEvidence(evidencePath, job, exitCode);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const recentSignatures = new Map();

function requireFreshSignature(timestamp, signature) {
  const now = Date.now();
  for (const [key, expires] of recentSignatures) {
    if (expires < now) {
      recentSignatures.delete(key);
    }
  }
  if (recentSignatures.has(signature)) {
    throw new RequestError(401, "Studio signature was already used");
  }
  if (recentSignatures.size >= maxRecentSignatures) {
    throw new RequestError(503, "Studio worker is busy");
  }
  if (busy) {
    throw new RequestError(503, "Studio worker is busy");
  }
  recentSignatures.set(signature, Number(timestamp) + maxClockSkewMs);
}

let busy = false;
const server = createServer(
  { headersTimeout: 10_000, connectionsCheckingInterval: 1000 },
  async (request, response) => {
    let acquired = false;
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    try {
      if (request.url !== route || request.method !== "POST") {
        throw new RequestError(404, "Unknown Studio route");
      }
      const { timestamp, signature } = signatureHeaders(request);
      const body = await readBody(request);
      authenticate(body, timestamp, signature);
      const job = parseJob(body);
      requireFreshSignature(timestamp, signature);
      busy = acquired = true;
      respond(response, 200, await runJob(job, controller.signal));
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      if (error instanceof RequestError) {
        respond(response, error.status, { error: error.message });
      } else {
        console.error(
          "Studio worker encountered an internal error",
          error.code || error.name
        );
        respond(response, 502, { error: "Studio execution failed" });
      }
    } finally {
      if (acquired) {
        busy = false;
      }
    }
  }
);
server.maxConnections = maxConnections;
server.maxRequestsPerSocket = 1;
server.listen(port, host, () =>
  console.log(`Studio worker listening on ${host}:${port}`)
);
